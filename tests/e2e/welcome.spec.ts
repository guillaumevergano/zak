import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { activeTabTitle, firstChrome, forceClose, launch, pageAt } from './helpers'
import { fakeChromeHome } from '../fixtures/chromeProfile'

const onboarding = { ZAK_ONBOARDING: '1', ZAK_IMPORT_HOME: fakeChromeHome(process.platform === 'win32' ? 'win32' : 'darwin') }
const saved = (profile: string): Record<string, any> => JSON.parse(readFileSync(join(profile, 'config.json'), 'utf8'))

test('the first launch opens the welcome page: import, tools, layout, colors, then a new tab', async () => {
  const { app, chrome, profile } = await launch('welcome', undefined, onboarding)
  try {
    const welcome = await pageAt(app, 'zak://welcome')
    const next = (): Promise<void> => welcome.getByRole('button', { name: 'Continuer' }).click()
    await expect(welcome.getByRole('heading', { name: 'Bienvenue dans Zak.' })).toBeVisible()
    await expect(welcome.getByRole('radio', { name: 'Français' })).toBeChecked()
    await next()

    // Nothing is asked of the other browser before « Importer », and the guide says how it goes.
    await welcome.getByRole('radio', { name: 'Google Chrome' }).click()
    await expect(welcome.getByTestId('import-guide')).toContainText('Choisis ce que tu veux récupérer.')
    await welcome.getByRole('button', { name: 'Importer' }).click()
    await expect(welcome.getByRole('status')).toContainText('4 favoris et 1 page d’historique importés.')
    await expect(welcome.getByTestId('passwords-guide')).toContainText('chrome://password-manager/settings')
    await next()

    // Tools: off here, gone from the preview and from the bar; the order is the bar's.
    const icons = welcome.getByTestId('extension-bar-item')
    await expect(icons).toHaveCount(5)
    await expect(welcome.getByRole('checkbox')).toHaveCount(0)
    await welcome.getByRole('switch', { name: 'Désactiver Traduction' }).click()
    await welcome.getByRole('switch', { name: 'Désactiver Ressources' }).click()
    await expect(icons).toHaveCount(4)
    const [from, to] = [(await icons.nth(0).boundingBox())!, (await icons.nth(1).boundingBox())!]
    await welcome.mouse.move(from.x + 17, from.y + 17)
    await welcome.mouse.down()
    await welcome.mouse.move(from.x + 27, from.y + 17, { steps: 3 })
    await welcome.mouse.move(to.x + 20, to.y + 17, { steps: 8 })
    await welcome.mouse.up()
    await expect(icons.first()).toHaveAttribute('data-extension-id', 'zak:record')
    await expect.poll(() => saved(profile).extensionBar?.order?.[0]).toBe('zak:record')
    // dnd-kit swallows the click that ends a drag, for 50 ms.
    await welcome.waitForTimeout(100)
    await next()

    await welcome.getByRole('radio', { name: 'À gauche' }).click()
    await welcome.getByRole('radiogroup', { name: 'Onglets' }).getByRole('radio', { name: 'Dans la barre latérale' }).click()
    await expect.poll(() => saved(profile).sidebar).toMatchObject({ side: 'left', tabs: 'sidebar' })
    await next()

    // A theme paints the window around the page at once.
    const frame = (): Promise<string> => chrome.evaluate(() => getComputedStyle(document.body).getPropertyValue('--color-frame').trim())
    await welcome.getByRole('radio', { name: 'Océan' }).click()
    await expect.poll(frame).toBe('#14263b')
    await welcome.getByRole('button', { name: 'Composer le mien' }).click()
    await welcome.getByLabel('Cadre').fill('#101010')
    await expect.poll(frame).toBe('#101010')
    await expect(welcome.getByRole('radio', { name: 'Océan' })).not.toBeChecked()
    await next()

    await welcome.getByRole('radio', { name: 'DuckDuckGo' }).click()
    await expect.poll(() => saved(profile).general.searchEngine).toBe('duckduckgo')
    await next()
    await welcome.getByRole('link', { name: 'Commencer' }).click()
    await expect.poll(() => activeTabTitle(chrome)).toBe('Nouvel onglet')
  } finally {
    await forceClose(app)
  }
})

test('the language picked applies at once, to the whole window', async () => {
  const { app, chrome } = await launch('welcome-lang', undefined, onboarding)
  try {
    // A new window takes the place of this one: both its interface and its page go.
    const old = await pageAt(app, 'zak://welcome')
    const closed = Promise.all([chrome.waitForEvent('close'), old.waitForEvent('close')])
    await old.getByRole('radio', { name: 'Deutsch' }).click()
    await closed
    const german = await pageAt(app, 'zak://welcome')
    await expect(german.getByRole('radio', { name: 'Deutsch' })).toBeChecked()
    await expect(german.locator('html')).toHaveAttribute('lang', 'de')
    expect(await (await firstChrome(app)).evaluate(() => document.documentElement.lang)).toBe('de')
    const menus = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((i) => i.label))
    expect(menus).toContain('Bearbeiten')
  } finally {
    await forceClose(app)
  }
})

test('the whole welcome can be skipped', async () => {
  const { app, chrome } = await launch('welcome-skip', undefined, onboarding)
  try {
    await (await pageAt(app, 'zak://welcome')).getByRole('link', { name: 'Passer l’accueil' }).click()
    await expect.poll(() => activeTabTitle(chrome)).toBe('Nouvel onglet')
  } finally {
    await forceClose(app)
  }
})

test('the interface speaks English when asked', async () => {
  const { app, chrome } = await launch('english', undefined, { ZAK_LANG: 'en' })
  await expect.poll(() => activeTabTitle(chrome)).toBe('New tab')
  const menus = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((i) => i.label))
  expect(menus).toEqual(expect.arrayContaining(['File', 'Edit', 'View', 'History', 'Tabs', 'Window', 'Help']))
  const newtab = await pageAt(app, 'zak://newtab')
  await expect(newtab.locator('html')).toHaveAttribute('lang', 'en')
  await app.close()
})

test('the interface speaks German too', async () => {
  const { app, chrome } = await launch('german', undefined, { ZAK_LANG: 'de' })
  await expect.poll(() => activeTabTitle(chrome)).toBe('Neuer Tab')
  const menus = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((i) => i.label))
  expect(menus).toEqual(expect.arrayContaining(['Datei', 'Bearbeiten', 'Verlauf', 'Tabs', 'Fenster', 'Hilfe']))
  const newtab = await pageAt(app, 'zak://newtab')
  await expect(newtab.locator('html')).toHaveAttribute('lang', 'de')
  await app.close()
})
