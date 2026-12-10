import { expect, test } from '@playwright/test'
import { activeTabTitle, clickMenu, launch, serve } from './helpers'

const overlayOf = (app: Awaited<ReturnType<typeof launch>>['app']) => app.windows().find((p) => p.url().includes('#overlay'))!

test('⌘T opens a bar to type a site or a search, à la Arc', async () => {
  const { server, origin } = await serve((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end('<title>Atelier</title><h1>Atelier</h1>')
  })
  const { app, chrome } = await launch('launcher')
  try {
    const tabs = chrome.getByTestId('tab')
    const before = await tabs.count()

    // The bar opens in the middle of the window; Esc closes it without leaving a tab.
    await clickMenu(app, 'Nouvel onglet')
    let overlay = overlayOf(app)
    await expect(overlay.getByTestId('launcher-input')).toBeFocused()
    await overlay.keyboard.press('Escape')
    await expect(overlay.getByTestId('launcher')).toHaveCount(0)
    await expect(tabs).toHaveCount(before)

    // An address: a new tab with it.
    await clickMenu(app, 'Nouvel onglet')
    overlay = overlayOf(app)
    await overlay.getByTestId('launcher-input').fill(`${origin}/atelier`)
    await overlay.getByTestId('launcher-input').press('Enter')
    await expect(tabs).toHaveCount(before + 1)
    await expect.poll(() => activeTabTitle(chrome)).toBe('Atelier')

    // Visited, it comes back as a suggestion: ↓ ↑ pick it, Enter opens it.
    await clickMenu(app, 'Nouvel onglet')
    overlay = overlayOf(app)
    await overlay.getByTestId('launcher-input').fill('Atel')
    const suggestion = overlay.getByTestId('launcher-suggestion').filter({ hasText: 'Atelier' })
    await expect(suggestion).toHaveCount(1)
    // ↓ to it writes its address in the field, ready to copy; ↑ back to the search, the typed text.
    const input = overlay.getByTestId('launcher-input')
    const index = await overlay.getByTestId('launcher-suggestion').evaluateAll((els) => els.findIndex((el) => el.textContent?.includes('Atelier')))
    for (let i = 0; i < index; i++) await input.press('ArrowDown')
    await expect(input).toHaveValue(`${origin}/atelier`)
    for (let i = 0; i < index; i++) await input.press('ArrowUp')
    await expect(input).toHaveValue('Atel')
    await suggestion.click()
    await expect(tabs).toHaveCount(before + 2)
    await expect.poll(() => activeTabTitle(chrome)).toBe('Atelier')

    // Nothing typed: the new tab page, as before.
    await clickMenu(app, 'Nouvel onglet')
    overlay = overlayOf(app)
    await overlay.getByTestId('launcher-input').press('Enter')
    await expect(tabs).toHaveCount(before + 3)
    await expect.poll(() => activeTabTitle(chrome)).toBe('Nouvel onglet')
  } finally {
    await app.close()
    server.close()
  }
})
