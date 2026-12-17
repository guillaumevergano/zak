import type { WebContents } from 'electron'
import type { MediaAction, MediaState } from '@shared/media'
import type { BrowserWindowHandle, WindowManager } from '../windows/WindowManager'
import { actionScript, STATE_SCRIPT, volumeScript } from './pageScripts'

/** How often the playing tab is read again (title, play/pause), while there is one. */
const POLL_MS = 1500

interface PageMedia {
  media: boolean
  playing: boolean
  title: string
  artist: string
  artwork: string
  volume: number | null
  actions: string[]
}

/** Shown in the chrome UI: an address of its own, or a picture. Anything else (blob:, javascript:…) is dropped. */
const safeImage = (url: string | null): string | null => (url && /^(https:|data:image\/)/i.test(url) ? url : null)

/**
 * Media controls at the bottom of the sidebar (CLAUDE.md §6.2): the tab of the window that plays
 * (the last one that started making sound), its title, cover art and ⏮ ⏯ ⏭ and volume. A paused
 * player stays there until its page has no media left, the tab closes, or the user closes the card.
 */
export class MediaController {
  /** Per window: the tab shown, and what was last sent (to send only changes). */
  private readonly shown = new Map<BrowserWindowHandle, { state: MediaState; sent: string }>()
  /** When each tab started making sound (the last one wins). */
  private readonly audibleSince = new Map<number, number>()
  /** Tabs whose card was closed and whose sound hasn't stopped yet: hidden until they play anew. */
  private readonly dismissed = new Set<number>()
  private readonly closing = new WeakSet<BrowserWindowHandle>()
  private readonly polls = new WeakMap<BrowserWindowHandle, {
    result: Promise<MediaState | null>
    refresh?: Promise<MediaState | null>
  }>()
  private timer: NodeJS.Timeout | null = null

  constructor(private readonly windows: WindowManager) {
    // This includes tab creation, removal, navigation and Electron's audio-state-changed.
    windows.on('tabs-changed', (handle) => {
      this.pruneAudible()
      void this.poll(handle)
    })
    windows.on('window-closing', (handle) => {
      this.closing.add(handle)
      this.shown.delete(handle)
      this.pruneAudible()
      this.updateTimer()
    })
  }

  state(handle: BrowserWindowHandle): Promise<MediaState | null> {
    return this.poll(handle)
  }

  async act(handle: BrowserWindowHandle, action: MediaAction): Promise<void> {
    const tabId = this.shown.get(handle)?.state.tabId
    const wc = tabId !== undefined ? handle.tabs.get(tabId) : undefined
    if (!wc || wc.isDestroyed() || tabId === undefined) return
    if (action === 'dismiss') return this.dismiss(handle, wc)
    if (action === 'show') handle.tabs.activate(tabId)
    else if (action === 'mute' || action === 'unmute') wc.setAudioMuted(action === 'mute')
    // A user gesture: play() is allowed, and the site's handler runs as if a media key was pressed.
    else await wc.executeJavaScript(actionScript(action), true).catch(() => false)
    await this.poll(handle)
  }

  /** « Fermer le lecteur »: pauses, and hides the card until this tab plays again. */
  private async dismiss(handle: BrowserWindowHandle, wc: WebContents): Promise<void> {
    const playing = this.shown.get(handle)?.state.playing === true
    this.dismissed.add(wc.id)
    this.shown.delete(handle)
    this.windows.send(handle, 'media:state', null)
    if (playing) await wc.executeJavaScript(actionScript('pause'), true).catch(() => false)
    await this.poll(handle)
  }

  async setVolume(handle: BrowserWindowHandle, volume: number): Promise<void> {
    const tabId = this.shown.get(handle)?.state.tabId
    const wc = tabId !== undefined ? handle.tabs.get(tabId) : undefined
    if (!wc || wc.isDestroyed() || !Number.isFinite(volume)) return
    await wc.executeJavaScript(volumeScript(volume)).catch(() => false)
    if (volume > 0 && !wc.isDestroyed() && wc.isAudioMuted()) wc.setAudioMuted(false)
    await this.poll(handle)
  }

  private isLive(handle: BrowserWindowHandle): boolean {
    return !this.closing.has(handle) && !handle.window.isDestroyed()
  }

  private pruneAudible(): void {
    if (this.audibleSince.size === 0) return
    const handles = this.windows.all().filter((handle) => this.isLive(handle))
    for (const id of this.audibleSince.keys()) {
      if (!handles.some((handle) => handle.tabs.get(id)?.isDestroyed() === false)) {
        this.audibleSince.delete(id)
        this.dismissed.delete(id)
      }
    }
  }

  private updateTimer(): void {
    if (this.shown.size > 0 || this.audibleSince.size > 0) {
      this.timer ??= setInterval(() => {
        this.pruneAudible()
        for (const handle of this.shown.keys()) {
          if (!this.isLive(handle)) this.shown.delete(handle)
        }
        for (const handle of this.windows.all()) void this.poll(handle, false)
        this.updateTimer()
      }, POLL_MS).unref()
    } else if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  private poll(handle: BrowserWindowHandle, refresh = true): Promise<MediaState | null> {
    if (!this.isLive(handle)) return Promise.resolve(null)
    const pending = this.polls.get(handle)
    if (pending) {
      // Slow pages should have one read in flight. A tab or user action can request one follow-up.
      if (!refresh) return pending.result
      return (pending.refresh ??= pending.result.then(() => this.poll(handle)))
    }
    const result = this.readWindow(handle).finally(() => this.polls.delete(handle))
    this.polls.set(handle, { result })
    return result
  }

  /** Picks the window's playing tab, reads it, and tells the sidebar when something changed. */
  private async readWindow(handle: BrowserWindowHandle): Promise<MediaState | null> {
    const pages = handle.tabs.webContentsList()
    const now = Date.now()
    for (const wc of pages) {
      if (wc.isCurrentlyAudible()) {
        if (!this.audibleSince.has(wc.id)) this.audibleSince.set(wc.id, now)
      } else {
        this.audibleSince.delete(wc.id)
        this.dismissed.delete(wc.id)
      }
    }
    const audible = pages.filter((wc) => this.audibleSince.has(wc.id) && !this.dismissed.has(wc.id)).sort((a, b) => this.audibleSince.get(b.id)! - this.audibleSince.get(a.id)!)
    const previous = this.shown.get(handle)
    const candidates = [...audible, ...pages.filter((wc) => wc.id === previous?.state.tabId && !this.audibleSince.has(wc.id))]
    this.updateTimer()

    let state: MediaState | null = null
    for (const wc of candidates) {
      state = await this.read(handle, wc)
      // Closed while it was being read.
      if (this.dismissed.has(wc.id)) state = null
      if (state) break
    }
    if (!this.isLive(handle)) return null
    if (state) {
      const sent = JSON.stringify(state)
      if (sent !== previous?.sent) this.windows.send(handle, 'media:state', state)
      this.shown.set(handle, { state, sent })
    } else if (previous) {
      this.windows.send(handle, 'media:state', null)
      this.shown.delete(handle)
    }
    this.updateTimer()
    return state
  }

  private async read(handle: BrowserWindowHandle, wc: WebContents): Promise<MediaState | null> {
    if (wc.isDestroyed()) return null
    const page = (await wc.executeJavaScript(STATE_SCRIPT).catch(() => null)) as PageMedia | null
    if (wc.isDestroyed()) return null
    const audible = wc.isCurrentlyAudible()
    // Nothing to control any more: no player in the page, and no sound (a sound of its own, a call…).
    if (!audible && !page?.media) return null
    const tab = handle.tabs.snapshot(wc.id)
    if (!tab) return null
    const title = typeof page?.title === 'string' ? page.title.trim() : ''
    const artist = typeof page?.artist === 'string' ? page.artist.trim() : ''
    let site = ''
    try {
      site = new URL(tab.url).hostname.replace(/^www\./, '')
    } catch {
      /* not an address with a host */
    }
    const actions = Array.isArray(page?.actions) ? page.actions : []
    return {
      tabId: wc.id,
      title: title || tab.title || site,
      subtitle: artist || site,
      artwork: safeImage(typeof page?.artwork === 'string' ? page.artwork : null) ?? safeImage(tab.favicon),
      // The page knows best (the sound stops a moment after a pause); a sound without a player, only the sound.
      playing: page?.media ? page.playing === true : audible,
      canPrevious: actions.includes('previoustrack'),
      canNext: actions.includes('nexttrack'),
      volume: typeof page?.volume === 'number' && Number.isFinite(page.volume) ? page.volume : null,
      muted: wc.isAudioMuted()
    }
  }
}
