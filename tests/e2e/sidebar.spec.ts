import { join } from 'node:path'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import type { Server } from 'node:http'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { appEnv, firstChrome, forceClose, serve } from './helpers'

const root = join(__dirname, '../..')
const electronPath = require('electron') as unknown as string

let app: ElectronApplication
let chrome: Page
/** The page saved as a favorite: served here, so that the test needs neither the network nor a site the threat lists may block. */
let site: { server: Server; origin: string }

test.beforeAll(async () => {
  site = await serve((_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end('<!doctype html><title>Example Domain</title><h1>Example Domain</h1>')
  })
  // Fresh profile: an empty favorites database.
  const profile = mkdtempSync(join(tmpdir(), 'zak-e2e-sidebar-'))
  app = await electron.launch({
    executablePath: electronPath,
    args: [root],
    env: { ...appEnv(), ZAK_USER_DATA: profile, ZAK_LANG: 'fr', ZAK_E2E: '1' }
  })
  chrome = await firstChrome(app)
  await expect(chrome.getByTestId('tab')).toHaveCount(1)
})

test.afterAll(async () => {
  if (app) await forceClose(app)
  site?.server.close()
})

/** The transparent view that hosts popovers above the page. */
async function overlay(): Promise<Page> {
  await expect.poll(() => app.windows().some((p) => p.url().endsWith('#overlay'))).toBe(true)
  return app.windows().find((p) => p.url().endsWith('#overlay'))!
}

test('add a favorite with the star, create a folder, move the favorite into it', async () => {
  const sidebar = chrome.getByTestId('sidebar')
  const before = 0
  await expect(sidebar.getByTestId('favorite')).toHaveCount(0)

  // Open a page and save it with ★.
  const omnibox = chrome.getByTestId('omnibox')
  await chrome.getByTestId('new-tab').click()
  await omnibox.fill(`${site.origin}/`)
  await omnibox.press('Enter')
  await expect(chrome.getByTestId('tab').last()).toHaveAttribute('title', 'Example Domain')
  await chrome.getByTestId('favorite-star').click()

  const pop = await overlay()
  const editor = pop.getByTestId('favorite-editor')
  await expect(editor).toBeVisible()
  await expect(pop.getByTestId('favorite-title')).toHaveValue('Example Domain')
  await editor.getByRole('button', { name: 'Ajouter' }).click()
  await expect(sidebar.getByTestId('favorite')).toHaveCount(before + 1)
  // Its tile is the highlighted one, and the star is now filled (edit mode).
  const tile = sidebar.getByRole('button', { name: 'Example Domain' })
  await expect(tile).toBeVisible()
  await expect(chrome.getByTestId('favorite-star')).toHaveAttribute('title', 'Modifier le favori')

  // New folder.
  const folderName = `Dossier ${Date.now()}`
  await chrome.getByTestId('new-folder').click()
  await pop.getByTestId('folder-name').fill(folderName)
  await pop.getByTestId('folder-editor').getByRole('button', { name: 'Créer' }).click()
  const folder = sidebar.getByTestId('folder').filter({ hasText: folderName })
  await expect(folder).toBeVisible()

  // Edit the favorite through ★ and move it into the folder.
  await chrome.getByTestId('favorite-star').click()
  await pop.getByTestId('favorite-editor').getByRole('combobox').selectOption({ label: `📁 ${folderName}` })
  await pop.getByTestId('favorite-editor').getByRole('button', { name: 'Enregistrer' }).click()
  await expect(folder.getByRole('button', { name: 'Example Domain' })).toBeVisible()

  // Delete it from the editor.
  await chrome.getByTestId('favorite-star').click()
  await pop.getByTestId('favorite-editor').getByRole('button', { name: 'Supprimer' }).click()
  await expect(sidebar.getByTestId('favorite')).toHaveCount(before)
  await expect(chrome.getByTestId('favorite-star')).toHaveAttribute('title', 'Ajouter aux favoris de la barre latérale')
})

/** Drags with the mouse in small steps, like a person (dnd-kit needs a 6 px move to start). */
async function drag(from: ReturnType<Page['locator']>, to: ReturnType<Page['locator']>): Promise<void> {
  const a = (await from.boundingBox())!
  const b = (await to.boundingBox())!
  await chrome.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await chrome.mouse.down()
  await chrome.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 4 })
  await chrome.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
  await chrome.mouse.up()
  // dnd-kit swallows clicks for 50 ms after a drop (the release isn't a click): a person is slower.
  await chrome.waitForTimeout(100)
}

test('drag favorites into an empty folder and onto a folder title', async () => {
  const sidebar = chrome.getByTestId('sidebar')
  await chrome.evaluate(async () => {
    const api = window.zak
    await api.invoke('favorites:add', { title: 'Un', url: 'https://un.test/', emoji: '1️⃣', folderId: null })
    await api.invoke('favorites:add', { title: 'Deux', url: 'https://deux.test/', emoji: '2️⃣', folderId: null })
    await api.invoke('folders:add', { name: 'Cible', emoji: '🎯' })
  })
  const folder = sidebar.getByTestId('folder').filter({ hasText: 'Cible' })
  await expect(folder).toContainText('Glisse un favori ou un onglet ici')

  // Onto the empty folder's drop zone.
  await drag(sidebar.getByRole('button', { name: 'Un', exact: true }), folder.getByTestId('mosaic'))
  await expect(folder.getByRole('button', { name: 'Un', exact: true })).toBeVisible()

  // Onto the folder's title.
  // (once the tiles have slid into place after the first drop, as a person would)
  await chrome.waitForTimeout(500)
  await drag(sidebar.getByRole('button', { name: 'Deux', exact: true }), folder.getByRole('button', { name: /Cible/ }))
  await expect(folder.getByRole('button', { name: 'Deux', exact: true })).toBeVisible()
})

test('the button next to the gear folds the sidebar: favorites one below the other', async () => {
  const sidebar = chrome.getByTestId('sidebar')
  await chrome.evaluate(async () => {
    const api = window.zak
    await api.invoke('favorites:add', { title: 'Trois', url: 'https://trois.test/', emoji: '3️⃣', folderId: null })
    await api.invoke('favorites:add', { title: 'Quatre', url: 'https://quatre.test/', emoji: '4️⃣', folderId: null })
  })
  const three = sidebar.getByRole('button', { name: 'Trois', exact: true })
  const four = sidebar.getByRole('button', { name: 'Quatre', exact: true })
  const toggle = chrome.getByTestId('toggle-sidebar')
  // Unfolded: side by side in the mosaic.
  await expect.poll(async () => (await four.boundingBox())!.y - (await three.boundingBox())!.y).toBe(0)

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(64)
  await expect.poll(async () => (await four.boundingBox())!.x - (await three.boundingBox())!.x).toBe(0)
  expect((await four.boundingBox())!.y).toBeGreaterThan((await three.boundingBox())!.y)

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeGreaterThan(200)
})
