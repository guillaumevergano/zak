import type { PostBody, WebContents } from 'electron'
import { isInternalUrl } from '../internal/InternalProtocol'

/**
 * What a page may open with window.open / target=_blank. Like chrome:// in Chrome, internal pages
 * are opened by internal pages only. Anything else that could reach local files, run script in a
 * new context or load an extension page (file:, javascript:, data:, chrome-extension:…) is denied,
 * except an extension opening one of its own pages (`openerUrl` of the same extension: its options,
 * its onboarding).
 */
export function isAllowedWindowOpenUrl(url: string, fromInternal: boolean, openerUrl = ''): boolean {
  // window.open() without an address: the page fills the window itself (OAuth popups do).
  if (url === '' || url === 'about:blank' || /^about:blank[?#]/.test(url)) return true
  if (isInternalUrl(url)) return fromInternal
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return true
  if (parsed.protocol === 'chrome-extension:') return isSameExtension(parsed, openerUrl)
  // A document the page made itself (a PDF, an export): only from a web origin.
  if (parsed.protocol === 'blob:') return /^blob:https?:\/\//i.test(url)
  // Handed to the system's mail / phone app, as from a link in the page.
  return parsed.protocol === 'mailto:' || parsed.protocol === 'tel:'
}

/** `target` is a page of the extension whose page `openerUrl` is (web pages and other extensions: no). */
function isSameExtension(target: URL, openerUrl: string): boolean {
  let opener: URL
  try {
    opener = new URL(openerUrl)
  } catch {
    return false
  }
  // chrome-extension: URLs have an opaque `origin` ("null") in Node: the extension id is the host.
  return opener.protocol === 'chrome-extension:' && target.host !== '' && target.host.toLowerCase() === opener.host.toLowerCase()
}

/** What a page asks to open: an address, and the form it sends there (`<form target="_blank" method="post">`). */
export interface PageOpenRequest {
  url: string
  postBody?: PostBody
}

/** The Content-Type of a form sent by a page. */
export const postHeaders = ({ contentType, boundary }: PostBody): string =>
  boundary && !/boundary=/i.test(contentType) ? `${contentType}; boundary=${boundary}` : contentType

/** Pages whose next window.open is taken by Zak instead of making a tab (the assistant's downloads). */
export const pageOpenInterceptors = new WeakMap<WebContents, (request: PageOpenRequest) => void>()

/**
 * Guards of a page (a tab, or an OAuth popup): it can't navigate to internal pages, frame them,
 * redirect to them or open them, and window.open never makes a stray window. `onNewTab` opens
 * what a link or window.open asks for in a tab; without it, that is denied. OAuth-style popups
 * (explicit size or `popup` feature) get a real, sandboxed window in the same session.
 */
export function installNavigationGuards(wc: WebContents, onNewTab?: (url: string, active: boolean, postBody?: PostBody) => void): void {
  const fromInternal = (): boolean => isInternalUrl(wc.getURL())
  wc.on('will-frame-navigate', (details) => {
    if (isInternalUrl(details.url) && !(details.isMainFrame && fromInternal())) details.preventDefault()
  })
  // A server never sends anyone to an internal page.
  wc.on('will-redirect', (details) => {
    if (isInternalUrl(details.url)) details.preventDefault()
  })
  wc.setWindowOpenHandler(({ url, disposition, features, postBody }) => {
    if (!isAllowedWindowOpenUrl(url, fromInternal(), wc.getURL())) return { action: 'deny' }
    const intercept = pageOpenInterceptors.get(wc)
    if (intercept) {
      intercept({ url, ...(postBody ? { postBody } : {}) })
      return { action: 'deny' }
    }
    if (disposition === 'new-window' || /(^|,)\s*(popup|width|height)\b/.test(features)) {
      // The popup's contents are created by Chromium in the opener's session (cookies kept for
      // the sign-in); these preferences only make sure it never gets more than a tab has.
      return {
        action: 'allow',
        overrideBrowserWindowOptions: { webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } }
      }
    }
    onNewTab?.(url, disposition !== 'background-tab', postBody)
    return { action: 'deny' }
  })
}
