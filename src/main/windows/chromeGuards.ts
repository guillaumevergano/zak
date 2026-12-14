import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { WebContents } from 'electron'

/**
 * Is `url` Zak's own interface (the renderer build, or the Vite dev server in development)?
 * The window's interface and its overlay have the preload's API: they must never show anything else.
 */
export function isChromeUiUrl(url: string, chromeIndex: string, devUrl?: string): boolean {
  let target: URL
  try {
    target = new URL(url)
  } catch {
    return false
  }
  if (devUrl) {
    try {
      return target.origin === new URL(devUrl).origin
    } catch {
      return false
    }
  }
  return target.protocol === 'file:' && target.pathname === pathToFileURL(chromeIndex).pathname
}

/** Keeps a window's interface (or its overlay) on Zak's own page, and lets it open no window. */
export function guardChromeContents(wc: WebContents): void {
  const chromeIndex = join(__dirname, '../renderer/index.html')
  wc.on('will-navigate', (event) => {
    if (!isChromeUiUrl(event.url, chromeIndex, process.env['ELECTRON_RENDERER_URL'])) event.preventDefault()
  })
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
}
