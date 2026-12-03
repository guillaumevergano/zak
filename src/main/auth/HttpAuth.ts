import { app, type WebContents } from 'electron'
import type { BrowserWindowHandle, WindowManager } from '../windows/WindowManager'

const PROMPT_WIDTH = 380
const PROMPT_HEIGHT = 258

interface Pending {
  id: number
  handle: BrowserWindowHandle
  wc: WebContents
  host: string
  realm: string
  proxy: boolean
  /** The password would travel in clear (http). */
  insecure: boolean
  /** The same tab asks again right after an answer: the name or the password was wrong. */
  retry: string | null
  callback: (username?: string, password?: string) => void
}

/**
 * Pages protected by an HTTP login (« Basic » or « Digest », or a proxy): Chrome asks for a user
 * name and a password in a dialog. Electron cancels unless the app answers `login`: the page then
 * showed the server's empty 401, a white page. Zak asks under the omnibox (Overlay, `http-auth`),
 * for the tab on screen; a cancel shows the server's refusal, as in Chrome.
 */
export class HttpAuth {
  private readonly pending = new Map<number, Pending>()
  private nextId = 1
  /** Last answer per tab and host: a new request right after it means a wrong name or password. */
  private readonly answered = new Map<string, { at: number; username: string }>()

  constructor(private readonly windows: WindowManager) {
    app.on('login', (event, webContents, details, authInfo, callback) => {
      const handle = webContents ? this.windows.fromTab(webContents) : undefined
      if (!webContents || !handle || handle.window.isDestroyed()) return // not a tab: cancelled
      event.preventDefault()
      const port = authInfo.port && ![80, 443].includes(authInfo.port) ? `:${authInfo.port}` : ''
      const last = this.answered.get(`${webContents.id} ${authInfo.host}${port}`)
      const retry = last && Date.now() - last.at < 15_000 ? last.username : null
      const request: Pending = {
        id: this.nextId++,
        handle,
        wc: webContents,
        host: authInfo.host + port,
        realm: authInfo.realm ?? '',
        proxy: authInfo.isProxy,
        insecure: !authInfo.isProxy && details.url.startsWith('http:'),
        retry,
        callback
      }
      this.pending.set(request.id, request)
      webContents.once('destroyed', () => this.settle(request.id, null))
      this.show(handle)
    })
    // A prompt waits for its tab: shown when the tab is.
    windows.on('tab-selected', (wc) => {
      const handle = this.windows.fromTab(wc)
      if (handle) this.show(handle)
    })
  }

  answer(id: number, credentials: { username: string; password: string } | null): void {
    this.settle(id, credentials)
  }

  private settle(id: number, credentials: { username: string; password: string } | null): void {
    const request = this.pending.get(id)
    if (!request) return
    this.pending.delete(id)
    const { handle } = request
    const showing = handle.window.isDestroyed() ? null : handle.overlay.showing()
    if (showing?.kind === 'http-auth' && showing.requestId === id) handle.overlay.close()
    if (credentials) this.answered.set(`${request.wc.id} ${request.host}`, { at: Date.now(), username: credentials.username })
    if (credentials) request.callback(credentials.username, credentials.password)
    else request.callback()
    if (!handle.window.isDestroyed()) this.show(handle)
  }

  private show(handle: BrowserWindowHandle): void {
    if (handle.window.isDestroyed() || handle.overlay.showing()) return
    const next = [...this.pending.values()].find((p) => p.handle === handle && !p.wc.isDestroyed() && p.wc.id === handle.tabs.getActiveId())
    if (!next) return
    const { top, left } = handle.tabs.getInsets()
    handle.overlay.open({
      kind: 'http-auth',
      requestId: next.id,
      host: next.host,
      realm: next.realm,
      proxy: next.proxy,
      insecure: next.insecure,
      retry: next.retry,
      frame: { x: left + 12, y: top + 4, width: PROMPT_WIDTH, height: PROMPT_HEIGHT }
    })
  }
}
