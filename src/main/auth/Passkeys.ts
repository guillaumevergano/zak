import { randomBytes } from 'node:crypto'
import { BrowserWindow, dialog, type WebContents, type WebFrameMain } from 'electron'
import { t } from '@shared/i18n'
import type { WindowManager } from '../windows/WindowManager'
import { PASSKEY_PREFIX, passkeyScript, type PasskeyTold } from './passkeyScript'

const NOTICE_WIDTH = 380
const NOTICE_HEIGHT = 170

interface Notice {
  id: number
  wc: WebContents
  frame: WebFrameMain
  /** The request's number in its frame. */
  request: number
  host: string
  nonce: string
  /** A USB security key can still answer: the notice cancels. Otherwise the request was refused. */
  waiting: boolean
  /** The sheet of a sign-in popup, which has no overlay. */
  sheet: AbortController | null
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

/**
 * Passkeys are not available in Zak on macOS (Electron has no interface for them, and Apple grants
 * iCloud Keychain's to browsers one by one: docs/PASSKEYS.md). Without this, a site asking for one
 * waited for ever. The page's script (passkeyScript.ts) refuses what nothing here can answer; a
 * notice under the omnibox says why and, when a USB security key could answer, cancels.
 */
export class Passkeys {
  private readonly notices = new Map<number, Notice>()
  private readonly attached = new WeakSet<WebContents>()
  private nextId = 1

  constructor(private readonly windows: WindowManager) {
    // A notice waits for its tab, and comes back after the panel that took its place.
    windows.on('tab-selected', () => this.showAll())
    windows.on('overlay-hidden', () => this.showAll())
  }

  /** Windows answers passkeys itself (Windows Hello). */
  static needed(): boolean {
    return process.platform !== 'win32'
  }

  /** A tab or a sign-in popup whose debugger is attached (TabManager), before its page loads. */
  async attach(wc: WebContents): Promise<void> {
    if (!Passkeys.needed() || wc.isDestroyed() || this.attached.has(wc)) return
    this.attached.add(wc)
    const nonce = randomBytes(12).toString('hex')
    const prefix = `${PASSKEY_PREFIX}${nonce}:`
    wc.on('console-message', (event) => {
      if (!event.message.startsWith(prefix) || !event.frame) return
      try {
        this.onTold(wc, event.frame, nonce, JSON.parse(event.message.slice(prefix.length)) as PasskeyTold)
      } catch {
        /* malformed */
      }
    })
    wc.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) this.drop((n) => n.wc === wc)
    })
    wc.once('destroyed', () => this.drop((n) => n.wc === wc))
    try {
      await wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: passkeyScript(nonce) })
    } catch (err) {
      console.warn('[passkeys] could not install the page script', err)
    }
  }

  /** The notice's button: understood, or the waiting request cancelled. */
  answer(id: number): void {
    const notice = this.notices.get(id)
    if (!notice) return
    if (notice.waiting && !notice.frame.isDestroyed()) {
      const event = JSON.stringify(`zak-passkey-${notice.nonce}`)
      void notice.frame.executeJavaScript(`void document.dispatchEvent(new Event(${event}))`).catch(() => {})
    }
    this.drop((n) => n === notice)
  }

  private onTold(wc: WebContents, frame: WebFrameMain, nonce: string, told: PasskeyTold): void {
    if (told.state === 'done') {
      this.drop((n) => n.wc === wc && n.waiting && n.request === told.id && n.frame === frame)
      return
    }
    // One notice per page: the last request's.
    this.drop((n) => n.wc === wc)
    const notice: Notice = {
      id: this.nextId++,
      wc,
      frame,
      request: told.id,
      host: hostOf(frame.url) || hostOf(wc.getURL()),
      nonce,
      waiting: told.state === 'waiting',
      sheet: null
    }
    this.notices.set(notice.id, notice)
    if (this.windows.fromTab(wc)) this.showAll()
    else void this.showSheet(notice)
  }

  private drop(which: (notice: Notice) => boolean): void {
    for (const notice of [...this.notices.values()].filter(which)) {
      this.notices.delete(notice.id)
      notice.sheet?.abort()
      for (const { window, overlay } of this.windows.all()) {
        const showing = window.isDestroyed() ? null : overlay.showing()
        if (showing?.kind === 'passkey' && showing.requestId === notice.id) overlay.hide()
      }
    }
  }

  private showAll(): void {
    for (const notice of this.notices.values()) {
      const handle = notice.wc.isDestroyed() ? undefined : this.windows.fromTab(notice.wc)
      if (!handle || handle.window.isDestroyed() || handle.overlay.showing() || handle.tabs.getActiveId() !== notice.wc.id) continue
      const { top, left } = handle.tabs.getInsets()
      void handle.overlay.open({
        kind: 'passkey',
        requestId: notice.id,
        host: notice.host,
        waiting: notice.waiting,
        frame: { x: left + 12, y: top + 4, width: NOTICE_WIDTH, height: NOTICE_HEIGHT }
      })
    }
  }

  private async showSheet(notice: Notice): Promise<void> {
    const popup = BrowserWindow.fromWebContents(notice.wc)
    if (!popup) return
    notice.sheet = new AbortController()
    await dialog.showMessageBox(popup, {
      type: 'info',
      message: notice.waiting ? t('Clé d’accès demandée') : t('Clé d’accès indisponible'),
      detail: (notice.waiting
        ? t('{host} attend une clé d’accès. Zak n’accepte pas encore Touch ID ni le téléphone. Si tu as une clé de sécurité USB, branche-la et touche-la. Sinon, annule pour choisir une autre méthode.')
        : t('{host} demande une clé d’accès (Touch ID ou téléphone), que Zak n’accepte pas encore. Choisis une autre méthode sur la page, comme un mot de passe ou un code.')
      ).replace('{host}', () => notice.host),
      buttons: [notice.waiting ? t('Annuler la demande') : t('Compris')],
      signal: notice.sheet.signal
    })
    this.answer(notice.id)
  }
}
