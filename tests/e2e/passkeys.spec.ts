import { expect, test, type Page } from '@playwright/test'
import { launch, pageAt, serve, visit } from './helpers'

test.skip(process.platform === 'win32', 'Windows Hello answers passkeys')

/** Asks for a passkey, without waiting: the outcome goes to `window.outcome`. */
const ask = (page: Page, transports: string[] | null): Promise<void> =>
  page.evaluate((transports) => {
    const w = window as unknown as { outcome: string; controller: AbortController }
    w.outcome = 'pending'
    w.controller = new AbortController()
    const allowed = { type: 'public-key', id: new Uint8Array(32), ...(transports ? { transports } : {}) } as PublicKeyCredentialDescriptor
    void navigator.credentials
      .get({ signal: w.controller.signal, publicKey: { challenge: new Uint8Array(32), allowCredentials: [allowed] } })
      .then(() => (w.outcome = 'ok'), (e: Error) => (w.outcome = e.name))
  }, transports)
const outcome = (page: Page): Promise<string> => page.evaluate(() => (window as unknown as { outcome: string }).outcome)

test('a passkey request never leaves the page waiting for ever', async () => {
  const { server, origin } = await serve((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end('<title>Connexion</title><button>Continuer</button>')
  })
  // Passkeys need a domain name: localhost, not 127.0.0.1.
  const site = origin.replace('127.0.0.1', 'localhost')
  const { app, chrome } = await launch('passkeys')
  try {
    const notice = () => app.windows().find((p) => p.url().includes('#overlay'))!.getByTestId('passkey-notice')
    await visit(chrome, site)
    const page = await pageAt(app, site)
    await page.getByRole('button').click()

    // Touch ID or a phone only: refused at once, and said.
    await ask(page, ['internal', 'hybrid'])
    await expect.poll(() => outcome(page)).toBe('NotAllowedError')
    await expect(notice()).toContainText('localhost')
    await expect(notice()).toContainText('Clé d’accès indisponible')
    if (process.env['ZAK_SHOT']) await notice().screenshot({ path: `${process.env['ZAK_SHOT']}-refused.png` })
    await notice().getByRole('button').click()
    await expect(notice()).toHaveCount(0)

    // A USB security key could answer: it waits, and the notice cancels.
    await ask(page, null)
    await expect(notice()).toContainText('Clé d’accès demandée')
    expect(await outcome(page)).toBe('pending')
    if (process.env['ZAK_SHOT']) await notice().screenshot({ path: `${process.env['ZAK_SHOT']}-waiting.png` })
    await notice().getByRole('button').click()
    await expect.poll(() => outcome(page)).toBe('NotAllowedError')
    await expect(notice()).toHaveCount(0)

    // Cancelled by the site itself: its own error, and the notice goes.
    await ask(page, ['usb'])
    await expect(notice()).toBeVisible()
    await page.evaluate(() => (window as unknown as { controller: AbortController }).controller.abort())
    await expect.poll(() => outcome(page)).toBe('AbortError')
    await expect(notice()).toHaveCount(0)

    // Leaving the page takes the notice with it.
    await ask(page, null)
    await expect(notice()).toBeVisible()
    await visit(chrome, `${site}/autre`)
    await expect(notice()).toHaveCount(0)

    // The page sees the browser's own functions.
    expect(await page.evaluate(() => String(navigator.credentials.get))).toBe('function get() { [native code] }')
  } finally {
    await app.close()
    server.close()
  }
})

test('in a sign-in popup, which has no overlay, a sheet says it and cancels', async () => {
  const { server, origin } = await serve((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(req.url === '/popup' ? '<title>Popup</title><button>Continuer</button>' : `<title>Site</title><button onclick="open('/popup', '', 'popup,width=500,height=500')">Connexion</button>`)
  })
  const site = origin.replace('127.0.0.1', 'localhost')
  const { app, chrome } = await launch('passkeys-popup')
  try {
    // The sheet is the system's: answered here when the test says so.
    await app.evaluate(({ dialog }) => {
      const g = globalThis as unknown as { sheets: string[]; press: () => void }
      g.sheets = []
      dialog.showMessageBox = ((_window: unknown, options: Electron.MessageBoxOptions) => {
        g.sheets.push(options.message)
        return new Promise((resolve) => (g.press = () => resolve({ response: 0, checkboxChecked: false })))
      }) as typeof dialog.showMessageBox
    })
    await visit(chrome, site)
    await (await pageAt(app, site)).getByRole('button').click()
    const popup = await pageAt(app, `${site}/popup`)
    // The page's script goes in with Chrome's identity, just after the popup opens.
    await popup.waitForTimeout(500)
    await popup.reload()
    await popup.getByRole('button').click()
    await ask(popup, null)
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { sheets: string[] }).sheets)).toEqual(['Clé d’accès demandée'])
    expect(await outcome(popup)).toBe('pending')
    await app.evaluate(() => (globalThis as unknown as { press: () => void }).press())
    await expect.poll(() => outcome(popup)).toBe('NotAllowedError')
  } finally {
    await app.close()
    server.close()
  }
})
