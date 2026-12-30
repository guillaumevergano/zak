import { desktopCapturer, webContents as allWebContents, type Session, type Streams, type WebContents, type WebFrameMain } from 'electron'
import type { ShareSource, ShareSources } from '@shared/types'
import type { RecordTool } from '../tools/RecordTool'
import { TabManager } from '../tabs/TabManager'
import type { BrowserWindowHandle, WindowManager } from '../windows/WindowManager'

interface Pending {
  id: number
  handle: BrowserWindowHandle
  /** The tab that asked (the frame may be one of its iframes). */
  wc: WebContents
  frame: WebFrameMain
  origin: string
  audio: boolean
  callback: (streams: Streams | null) => void
}

const TAB_PREFIX = 'tab:'

/**
 * Screen sharing from a page (`getDisplayMedia`: Teams, Meet, Tella…). Electron refuses it unless
 * the app answers: Zak shows its own picker over the page (Overlay `screen-share`), like Chrome's:
 * a screen, a window or one of the window's tabs, and the sound when the page asks for it.
 */
export class ScreenShare {
  private readonly pending = new Map<number, Pending>()
  private nextId = 1

  constructor(
    private readonly windows: WindowManager,
    private readonly recordTool: RecordTool
  ) {
    windows.on('tab-selected', (wc) => {
      const handle = this.windows.fromTab(wc)
      if (handle) this.show(handle)
    })
    // A picker hidden by a tab switch (or another panel) stays pending and comes back with its tab;
    // the picker itself answers Esc, « Annuler » and a click around it.
    windows.on('overlay-hidden', (handle) => this.show(handle))
  }

  attach(ses: Session): void {
    ses.setDisplayMediaRequestHandler((request, callback) => {
      const frame = request.frame
      const wc = frame ? allWebContents.fromFrame(frame) : undefined
      const handle = wc ? this.windows.fromTab(wc) : undefined
      if (!frame || !wc || !handle || handle.window.isDestroyed() || !request.videoRequested) return callback(null)
      // A page asking again while its picker is open: the first request is dropped.
      for (const p of this.pending.values()) if (p.wc === wc) this.settle(p.id, null)
      const pending: Pending = { id: this.nextId++, handle, wc, frame, origin: request.securityOrigin, audio: request.audioRequested, callback }
      this.pending.set(pending.id, pending)
      wc.once('destroyed', () => this.settle(pending.id, null))
      this.show(handle)
    })
  }

  /** The picker's list: screens and windows (desktopCapturer), then the window's tabs. */
  async sources(requestId: number): Promise<ShareSources> {
    const pending = this.pending.get(requestId)
    if (!pending) return { screen: 'granted', sources: [] }
    const [access, desktop] = await Promise.all([this.recordTool.access(false), this.recordTool.sources().catch(() => [])])
    const tabs: ShareSource[] = pending.handle.tabs
      .getState()
      .tabs.filter((tab) => !tab.asleep)
      .map((tab) => ({ id: `${TAB_PREFIX}${tab.id}`, name: tab.title || tab.url, kind: 'tab', thumbnail: '', appIcon: tab.favicon }))
    return { screen: access.screen, sources: [...desktop, ...tabs] }
  }

  answer(requestId: number, choice: { sourceId: string; audio: boolean } | null): void {
    const pending = this.pending.get(requestId)
    if (!pending) return
    if (!choice) return this.settle(requestId, null)
    void this.streams(pending, choice)
      .catch(() => null)
      .then((streams) => this.settle(requestId, streams))
  }

  private async streams(pending: Pending, choice: { sourceId: string; audio: boolean }): Promise<Streams | null> {
    const audio = pending.audio && choice.audio
    if (choice.sourceId.startsWith(TAB_PREFIX)) {
      const tab = pending.handle.tabs.get(Number(choice.sourceId.slice(TAB_PREFIX.length)))
      if (!tab || tab.isDestroyed()) return null
      TabManager.sharedPages.add(tab)
      // The tab's sound stays audible while shared, as in Chrome.
      return { video: tab.mainFrame, ...(audio ? { audio: tab.mainFrame, enableLocalEcho: true } : {}) }
    }
    const all = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
    const source = all.find((s) => s.id === choice.sourceId)
    if (!source) return null
    // The computer's sound: Windows' loopback, ScreenCaptureKit's on macOS (switch in index.ts).
    return { video: source, ...(audio && process.platform !== 'linux' ? { audio: 'loopback' as const } : {}) }
  }

  private settle(id: number, streams: Streams | null): void {
    const pending = this.pending.get(id)
    if (!pending) return
    this.pending.delete(id)
    const { handle } = pending
    const showing = handle.window.isDestroyed() ? null : handle.overlay.showing()
    if (showing?.kind === 'screen-share' && showing.requestId === id) handle.overlay.close()
    try {
      // Throws when the asking frame is gone.
      pending.callback(streams && !pending.frame.isDestroyed() ? streams : null)
    } catch {
      /* the page left */
    }
    if (!handle.window.isDestroyed()) this.show(handle)
  }

  private show(handle: BrowserWindowHandle): void {
    if (handle.window.isDestroyed() || handle.overlay.showing()) return
    const next = [...this.pending.values()].find((p) => p.handle === handle && !p.wc.isDestroyed() && p.wc.id === handle.tabs.getActiveId())
    if (!next) return
    const frame = handle.tabs.pageBounds(handle.tabs.getActiveId()!)
    if (!frame) return
    void handle.overlay.open({ kind: 'screen-share', frame, requestId: next.id, origin: next.origin, audio: next.audio })
  }
}
