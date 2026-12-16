'use strict'

/**
 * Minimal Electron preload for Playwright E2E runs (`-r tests/e2e/e2eLoader.cjs`).
 *
 * Playwright skips its own `loader.js` whenever `executablePath` is passed (and its loader also
 * sets `--disable-extensions` and `--disable-component-update`, which break Zak's extension and
 * Widevine tests). Without gating `app.whenReady()` on `globalThis.__playwright_run`, Electron can
 * create `BrowserWindow` and load `index.html` while Playwright is still completing
 * `CRBrowser.connect()` / `Target.setAutoAttach`, intermittently missing the page's CDP execution
 * context on Windows so the first `expect(locator)` hangs until the 90 s hook timeout.
 */
const { app } = require('electron')

// Keep our `-r <loader>` pair out of `process.argv` for the app's own argument parsers.
const rIndex = process.argv.indexOf('-r')
if (rIndex !== -1 && process.argv[rIndex + 1] === __filename) {
  process.argv.splice(rIndex, 2)
}

const originalWhenReady = app.whenReady()
const originalEmit = app.emit.bind(app)
let readyEventArgs = null

app.emit = (event, ...args) => {
  if (event === 'ready') {
    readyEventArgs = args
    return app.listenerCount('ready') > 0
  }
  return originalEmit(event, ...args)
}

let ready = false
let releaseReady
const gatedWhenReady = new Promise((resolve) => {
  releaseReady = resolve
})

app.isReady = () => ready
app.whenReady = () => gatedWhenReady

globalThis.__playwright_run = async () => {
  const event = await originalWhenReady
  app.emit = originalEmit
  ready = true
  releaseReady(event)
  if (readyEventArgs !== null) originalEmit('ready', ...readyEventArgs)
}
