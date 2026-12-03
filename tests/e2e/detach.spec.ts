import { expect, test } from '@playwright/test'
import { launch, pageAt, serve, visit } from './helpers'

test('a tab dragged out of the strip opens in a window of its own, without reloading', async () => {
  const { server, origin } = await serve((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end('<title>Brouillon</title><textarea id="t"></textarea>')
  })
  const { app, chrome } = await launch('detach')
  try {
    await visit(chrome, `${origin}/brouillon`)
    const page = await pageAt(app, origin)
    // State that a reload would lose.
    await page.locator('#t').fill('pas encore enregistré')
    await page.evaluate(() => ((window as unknown as { mark: number }).mark = 42))
    // A second tab, so the window keeps one.
    await chrome.evaluate(() => window.zak.invoke('tabs:create', 'about:blank'))
    await expect(chrome.getByTestId('tab')).toHaveCount(2)
    const windows = (): Promise<number> => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.getTitle().startsWith('') && !w.isDestroyed() && w.webContents.getURL().includes('renderer')).length)
    const before = await windows()

    // Drag the tab down over the page, and let go.
    const tab = chrome.getByTestId('tab').filter({ hasText: 'Brouillon' })
    const box = (await tab.boundingBox())!
    await chrome.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await chrome.mouse.down()
    await chrome.mouse.move(box.x + box.width / 2, box.y + 60, { steps: 4 })
    await chrome.mouse.move(box.x + box.width / 2 + 40, box.y + 320, { steps: 8 })
    await expect(chrome.getByText('Nouvelle fenêtre')).toBeVisible()
    await chrome.mouse.up()

    await expect.poll(windows).toBe(before + 1)
    await expect(chrome.getByTestId('tab')).toHaveCount(1)
    // The same page, alive: what was typed and the script's state are still there.
    expect(await page.evaluate(() => (window as unknown as { mark: number }).mark)).toBe(42)
    await expect(page.locator('#t')).toHaveValue('pas encore enregistré')
    // …in the new window, as its active tab.
    const shownIn = (): Promise<{ visible: boolean; tabs: number } | null> =>
      app.evaluate(({ BrowserWindow, webContents }, url) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(url))!
        const win = BrowserWindow.getAllWindows().find((w) => w.contentView.children.some((v) => (v as Electron.WebContentsView).webContents === wc))
        const view = win?.contentView.children.find((v) => (v as Electron.WebContentsView).webContents === wc)
        return win && view ? { visible: view.getVisible(), tabs: win.contentView.children.length } : null
      }, origin)
    await expect.poll(async () => (await shownIn())?.visible).toBe(true)

    // The new window has Zak's whole interface around the page: its strip shows the moved tab.
    const second = await expect
      .poll(() => app.windows().filter((p) => /renderer\/index\.html(\?|$)/.test(p.url()) || p.url().startsWith('http://localhost')).length)
      .toBe(2)
      .then(() => app.windows().filter((p) => /renderer\/index\.html(\?|$)/.test(p.url())).find((p) => p !== chrome)!)
    const errors: string[] = []
    second.on('pageerror', (e) => errors.push(String(e)))
    await expect(second.getByTestId('tab')).toHaveCount(1)
    await expect(second.getByTestId('tab')).toHaveAttribute('title', 'Brouillon')
    await expect(second.getByTestId('omnibox')).toBeVisible()
    expect(errors).toEqual([])

    // The last tab of a window stays: nothing happens.
    const last = chrome.getByTestId('tab').first()
    const lastBox = (await last.boundingBox())!
    await chrome.mouse.move(lastBox.x + lastBox.width / 2, lastBox.y + lastBox.height / 2)
    await chrome.mouse.down()
    await chrome.mouse.move(lastBox.x + lastBox.width / 2, lastBox.y + 320, { steps: 8 })
    await chrome.mouse.up()
    await chrome.waitForTimeout(500)
    expect(await windows()).toBe(before + 1)
    await expect(chrome.getByTestId('tab')).toHaveCount(1)
  } finally {
    await app.close()
    server.close()
  }
})
