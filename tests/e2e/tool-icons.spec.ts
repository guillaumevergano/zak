import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launch, pageAt, serve, visit } from './helpers'

const overlayOf = (app: ElectronApplication): Page => app.windows().find((p) => p.url().includes('#overlay'))!

test("Zak's tools have an icon in the sidebar, which can be hidden while the tool keeps working", async () => {
  const { server, origin } = await serve((_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end('<title>Page</title><p>Bonjour</p>')
  })
  const { app, chrome, profile } = await launch('tool-icons')
  try {
    await visit(chrome, `${origin}/page`)
    const screenshot = chrome.getByTestId('tool-action-screenshot')
    const translate = chrome.getByTestId('tool-action-translate')
    await expect(screenshot).toBeVisible()
    await expect(translate).toBeVisible()

    // The camera opens the screenshot picker over the page.
    await screenshot.click()
    await expect.poll(() => overlayOf(app)?.getByTestId('screenshot-picker').isVisible() ?? false).toBe(true)
    await overlayOf(app).keyboard.press('Escape')
    await expect(overlayOf(app).getByTestId('screenshot-picker')).toHaveCount(0)

    // The translation icon opens the page through Google Traduction, in a new tab beside it.
    await expect(chrome.getByTestId('tab')).toHaveCount(1)
    await translate.click()
    await expect(chrome.getByTestId('tab')).toHaveCount(2)

    // zak://extensions: the icon unticked, the tool still on.
    await visit(chrome, 'zak://extensions')
    const extensions = await pageAt(app, 'zak://extensions')
    const card = extensions.locator('[data-tool-id="translate"]')
    // A tool's settings are behind its gear.
    await card.getByRole('button', { name: 'Réglages de Traduction' }).click()
    await card.getByRole('checkbox', { name: 'Icône de Traduction dans la barre latérale' }).uncheck()
    await expect(translate).toHaveCount(0)
    await expect(screenshot).toBeVisible()
    await expect(card.getByRole('switch', { name: 'Désactiver Traduction' })).toBeVisible()
    const config = (): { extensionBar: { hidden: string[] }; tools: { translate: { enabled?: boolean } } } =>
      JSON.parse(readFileSync(join(profile, 'config.json'), 'utf8'))
    expect(config().extensionBar.hidden).toContain('zak:translate')
    expect(config().tools?.translate?.enabled ?? true).toBe(true)

    // The tool switched off: no icon either, whatever was chosen; switched back on, the camera returns.
    await extensions.locator('[data-tool-id="screenshot"]').getByRole('button', { name: 'Réglages de Capture d’écran' }).click()
    await expect(extensions.locator('[data-tool-id="screenshot"]').getByRole('checkbox')).toHaveCount(1)
    await extensions.locator('[data-tool-id="screenshot"]').getByRole('switch', { name: 'Désactiver Capture d’écran' }).click()
    await expect(screenshot).toHaveCount(0)
    await expect(extensions.locator('[data-tool-id="screenshot"]').getByRole('checkbox')).toHaveCount(0)
    await extensions.locator('[data-tool-id="screenshot"]').getByRole('switch', { name: 'Activer Capture d’écran' }).click()
    await expect(screenshot).toBeVisible()

    // zak://settings shows the bar at the head of the extensions, in its order (the shown icons only).
    await visit(chrome, 'zak://settings')
    const settings = await pageAt(app, 'zak://settings')
    const items = settings.getByTestId('extension-bar-item')
    await expect(items).toHaveCount(5)
    await expect(items.nth(0)).toHaveAttribute('data-extension-id', 'zak:screenshot')
    await expect(items.nth(1)).toHaveAttribute('data-extension-id', 'zak:record')
    await expect(items.nth(2)).toHaveAttribute('data-extension-id', 'zak:colors')
    await expect(items.nth(3)).toHaveAttribute('data-extension-id', 'zak:brand')
    await expect(items.nth(4)).toHaveAttribute('data-extension-id', 'zak:resources')
    // Dragged one place to the right (with the keyboard), then Traduction shown again from its gear.
    const moved = items.filter({ has: settings.getByRole('button', { name: 'Déplacer Capture d’écran' }) })
    await moved.getByRole('button').focus()
    await settings.keyboard.press('Space')
    await expect(moved).toHaveClass(/z-10/)
    // dnd-kit listens to the arrows only once the pick-up has settled, later on a slow machine:
    // press again while the icon hasn't moved yet.
    await expect(async () => {
      if (!/translate3d\([1-9]/.test((await moved.getAttribute('style')) ?? '')) await settings.keyboard.press('ArrowRight')
      await expect(moved).toHaveAttribute('style', /translate3d\([1-9]/, { timeout: 1500 })
    }).toPass({ timeout: 15_000 })
    // …and finds the icon under it on the next frame.
    await settings.waitForTimeout(100)
    await settings.keyboard.press('Space')
    await expect(items.nth(0)).toHaveAttribute('data-extension-id', 'zak:record')
    const translateCard = settings.getByTestId('extensions-panel').locator('[data-tool-id="translate"]')
    await translateCard.getByRole('button', { name: 'Réglages de Traduction' }).click()
    await translateCard.getByRole('checkbox', { name: 'Icône de Traduction dans la barre latérale' }).check()
    await expect(chrome.getByTestId('extension-actions').locator('button')).toHaveCount(6)
    const order = await chrome.getByTestId('extension-actions').locator('button').evaluateAll((bs) => bs.map((b) => b.getAttribute('data-testid')))
    expect(order).toEqual(['tool-action-record', 'tool-action-screenshot', 'tool-action-translate', 'tool-action-colors', 'tool-action-brand', 'tool-action-resources'])
  } finally {
    await app.close()
    server.close()
  }
})

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

test('an extension icon can be an emoji or an image of one’s own, as for favorites', async () => {
  const { app, chrome, profile } = await launch('tool-icons-custom')
  try {
    const record = chrome.getByTestId('tool-action-record')
    const screenshot = chrome.getByTestId('tool-action-screenshot')
    // By default, Zak's own drawings (the same as in the settings), colored by the theme.
    await expect(record.locator('svg.zak-icon')).toHaveAttribute('data-tool-icon', 'record')
    await expect(screenshot.locator('svg.zak-icon')).toHaveAttribute('data-tool-icon', 'screenshot')
    const fill = (role: string): Promise<string> => screenshot.locator(`.zi-${role}`).first().evaluate((el) => getComputedStyle(el).fill)
    const token = (name: string): Promise<string> =>
      chrome.evaluate((n) => {
        const probe = document.createElement('i')
        probe.style.color = `var(--color-${n})`
        document.body.append(probe)
        const color = getComputedStyle(probe).color
        probe.remove()
        return color
      }, name)
    expect(await fill('primary')).toBe(await token('cream-ink'))
    expect(await fill('secondary')).toBe(await token('iris-ring'))

    await visit(chrome, 'zak://extensions')
    const extensions = await pageAt(app, 'zak://extensions')
    const card = extensions.locator('[data-tool-id="screenshot"]')
    const picker = card.getByTestId('extension-icon-picker')
    await card.getByRole('button', { name: 'Réglages de Capture d’écran' }).click()
    await extensions.locator('[data-tool-id="record"]').getByRole('button', { name: 'Réglages de Enregistrement de l’écran' }).click()

    // An emoji in place of the camera.
    await picker.getByRole('button', { name: 'Emoji', exact: true }).click()
    await card.locator('.epr-emoji-category-content button').first().click()
    const config = (): { extensionBar: { icons: Record<string, string> } } => JSON.parse(readFileSync(join(profile, 'config.json'), 'utf8'))
    const emoji = config().extensionBar.icons['zak:screenshot']
    expect(emoji).toBeTruthy()
    expect(emoji).not.toBe('📸')
    await expect(screenshot.locator('.emoji')).toHaveText(emoji!)

    // An image of one's own for the recorder.
    const file = join(profile, 'mine.png')
    writeFileSync(file, PNG)
    await extensions.locator('[data-tool-id="record"]').getByTestId('extension-icon-image-input').setInputFiles(file)
    await expect(record.locator('img')).toHaveAttribute('src', /^data:image\/png;base64,/)
    await expect(extensions.locator('[data-tool-id="record"]').getByTestId('extension-icon-preview').locator('img')).toHaveCount(1)

    // Not an image: refused, with a word why.
    const text = join(profile, 'notes.txt')
    writeFileSync(text, 'hello')
    await card.getByTestId('extension-icon-image-input').setInputFiles(text)
    await expect(card.getByRole('status')).toHaveText('Ce fichier n’est pas une image.')

    // Back to its own icon.
    await picker.getByRole('button', { name: 'Icône d’origine' }).click()
    await expect(screenshot.locator('svg.zak-icon')).toHaveCount(1)
    expect(config().extensionBar.icons['zak:screenshot']).toBeUndefined()
    expect(config().extensionBar.icons['zak:record']).toMatch(/^data:image\/png;base64,/)

    // Also from zak://settings: the same settings, the preview of the bar follows.
    await visit(chrome, 'zak://settings')
    const settings = await pageAt(app, 'zak://settings')
    const row = settings.getByTestId('extensions-panel').locator('[data-tool-id="translate"]')
    await row.getByRole('button', { name: 'Réglages de Traduction' }).click()
    await row.getByRole('button', { name: 'Emoji', exact: true }).click()
    await row.locator('.epr-emoji-category-content button').first().click()
    const translate = chrome.getByTestId('tool-action-translate')
    await expect.poll(() => config().extensionBar.icons['zak:translate']).toBeTruthy()
    const chosen = config().extensionBar.icons['zak:translate']!
    await expect(translate.locator('.emoji')).toHaveText(chosen)
    await expect(settings.locator('[data-testid="extension-bar-item"][data-extension-id="zak:translate"] .emoji')).toHaveText(chosen)
    // Showing or hiding an icon keeps the chosen ones.
    const recordCard = settings.getByTestId('extensions-panel').locator('[data-tool-id="record"]')
    await recordCard.getByRole('button', { name: 'Réglages de Enregistrement de l’écran' }).click()
    await recordCard.getByTestId('extension-icon-shown').click()
    await expect(record).toHaveCount(0)
    expect(config().extensionBar.icons['zak:translate']).toBeTruthy()
  } finally {
    await app.close()
  }
})

test('Réglages → Extensions holds everything about extensions', async () => {
  const { app, chrome } = await launch('tool-icons-settings')
  try {
    await visit(chrome, 'zak://settings#extensions')
    const settings = await pageAt(app, 'zak://settings')
    const panel = settings.getByTestId('extensions-panel')
    // Zak's tools (Cookies too, which has no icon), each with its own drawing.
    await expect(panel.locator('[data-tool-id]')).toHaveCount(6)
    await expect(panel.locator('[data-tool-id="cookies"] svg.zak-icon')).toHaveAttribute('data-tool-icon', 'cookies')
    await expect(panel.getByTestId('made-to-measure')).toBeVisible()

    // Switching a tool off there: its icon leaves the preview of the bar and the toolbar, at once.
    const item = settings.locator('[data-testid="extension-bar-item"][data-extension-id="zak:translate"]')
    await expect(item).toHaveCount(1)
    await panel.getByRole('switch', { name: 'Désactiver Traduction' }).click()
    await expect(item).toHaveCount(0)
    await expect(chrome.getByTestId('tool-action-translate')).toHaveCount(0)
    await panel.getByRole('switch', { name: 'Activer Traduction' }).click()
    await expect(item).toHaveCount(1)

    // The icon hidden in a tool's settings leaves the preview too.
    await panel.getByRole('button', { name: 'Réglages de Capture d’écran' }).click()
    await panel.locator('[data-tool-id="screenshot"]').getByTestId('extension-icon-shown').click()
    await expect(chrome.getByTestId('tool-action-screenshot')).toHaveCount(0)
    await expect(settings.locator('[data-testid="extension-bar-item"][data-extension-id="zak:screenshot"]')).toHaveCount(0)

    // Only the settings page may call the extensions' routes from outside their own page.
    await visit(chrome, 'zak://history')
    const history = await pageAt(app, 'zak://history')
    const status = await history.evaluate(() => fetch('/api/~extensions/list', { method: 'POST', headers: { 'X-Zak-Internal': '1' } }).then((r) => r.status))
    expect(status).toBe(403)
  } finally {
    await app.close()
  }
})
