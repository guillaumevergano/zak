import { expect, test, type Page } from '@playwright/test'
import { clickMenu, launch } from './helpers'

const isChrome = (p: Page): boolean => /\/index\.html(\?|$)|^http:\/\/localhost:\d+\/$/.test(p.url()) && !p.url().includes('#overlay')
const folded = (chrome: Page): Promise<boolean> => chrome.getByTestId('sidebar').evaluate((el) => el.hasAttribute('data-collapsed'))

test('folding the sidebar in one window leaves the other window as it is; a new window starts as the last one', async () => {
  const { app, chrome } = await launch('sidebar-windows')
  try {
    await clickMenu(app, 'Nouvelle fenêtre')
    await expect.poll(() => app.windows().filter(isChrome).length).toBe(2)
    const other = app.windows().filter(isChrome).find((p) => p !== chrome)!
    await expect(other.getByTestId('sidebar')).toBeVisible()

    await chrome.getByTitle('Réduire la barre latérale (⌘B)').click()
    await expect.poll(() => folded(chrome)).toBe(true)
    // The other window keeps its sidebar, even after a change that refreshes every window.
    await other.waitForTimeout(300)
    expect(await folded(other)).toBe(false)

    // A new window starts folded, as the last window folded.
    await clickMenu(app, 'Nouvelle fenêtre')
    await expect.poll(() => app.windows().filter(isChrome).length).toBe(3)
    const third = app.windows().filter(isChrome).find((p) => p !== chrome && p !== other)!
    await expect.poll(() => folded(third)).toBe(true)
    expect(await folded(other)).toBe(false)

    // Unfolded again in the first window only.
    await chrome.getByTitle('Déplier la barre latérale (⌘B)').click()
    await expect.poll(() => folded(chrome)).toBe(false)
    expect(await folded(third)).toBe(true)
  } finally {
    await app.close()
  }
})
