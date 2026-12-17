import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { clickMenu, forceClose, launch, pageAt } from './helpers'

const version = (require('../../package.json') as { version: string }).version

let app: ElectronApplication | undefined
let releasesEnv: Record<string, string>

test.beforeAll(() => {
  // The releases as GitHub's API lists them: never github.com from the tests.
  const dir = mkdtempSync(join(tmpdir(), 'zak-e2e-releases-'))
  const file = join(dir, 'releases.json')
  writeFileSync(
    file,
    JSON.stringify([
      { tag_name: 'v99.0.0', body: 'A draft.', draft: true, prerelease: false, html_url: 'https://example.com/draft', published_at: null },
      {
        tag_name: `v${version}`,
        body: `Zak ${version} — the installed one.\n\n## Fixed\n- **Sites open again.** Like Chrome.\n\n---\nHow to update.`,
        draft: false,
        prerelease: false,
        html_url: 'https://example.com/current',
        published_at: '2026-12-12T19:24:36Z'
      },
      { tag_name: 'v0.0.1', body: 'Long ago.', draft: false, prerelease: false, html_url: 'https://example.com/old', published_at: '2026-01-01T00:00:00Z' }
    ])
  )
  releasesEnv = { ZAK_RELEASES_API: pathToFileURL(file).toString() }
})

test.afterEach(async () => {
  if (app) await forceClose(app)
  app = undefined
})

test('Aide → « Nouveautés de Zak » shows the notes of the installed version', async () => {
  ;({ app } = await launch('updates', undefined, releasesEnv))
  await clickMenu(app, 'Nouveautés de Zak')
  const page = await pageAt(app, 'zak://updates')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zak est à jour')
  const releases = page.getByTestId('updates-release')
  await expect(releases).toHaveCount(1)
  await expect(releases.getByRole('heading', { level: 2 })).toHaveText(`Zak ${version}`)
  await expect(releases.getByRole('listitem')).toHaveText('Sites open again. Like Chrome.')
  await expect(releases.locator('strong')).toHaveText('Sites open again.')
  // Below the rule: how to get the update, for GitHub only.
  await expect(releases).not.toContainText('How to update.')
  await expect(page.getByText('Les notes de version sont écrites en anglais.')).toBeVisible()
  // Not packaged: nothing to install.
  await expect(page.getByTestId('updates-install')).toHaveCount(0)

  // Previous versions are folded: expanding one reveals its notes.
  await expect(page.getByRole('heading', { level: 2, name: 'Versions précédentes' })).toBeVisible()
  const previous = page.getByTestId('updates-previous-release').filter({ hasText: 'Zak 0.0.1' })
  await expect(previous).toBeVisible()
  await expect(previous).not.toHaveAttribute('open')
  await previous.locator('summary').click()
  await expect(previous).toHaveAttribute('open', '')
  await expect(previous.getByText('Long ago.')).toBeVisible()
})

test('updating from a version that did not record itself opens the notes too', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'zak-e2e-update-notes-old-'))
  writeFileSync(join(profile, 'config.json'), JSON.stringify({ onboarded: true }))
  ;({ app } = await launch('update-notes-old', profile, releasesEnv))
  const page = await pageAt(app, 'zak://updates')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Bienvenue dans Zak ${version}`)
  await expect.poll(() => JSON.parse(readFileSync(join(profile, 'config.json'), 'utf8')).lastSeenVersion).toBe(version)
})

test('an update opens the release notes once, then not again', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'zak-e2e-update-notes-'))
  writeFileSync(join(profile, 'config.json'), JSON.stringify({ onboarded: true, lastSeenVersion: '0.3.1' }))

  ;({ app } = await launch('update-notes', profile, releasesEnv))
  const page = await pageAt(app, 'zak://updates')
  expect(page.url()).toContain('zak://updates/?updated=1')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Bienvenue dans Zak ${version}`)
  await expect(page.getByText('Mise à jour installée')).toBeVisible()
  const releases = page.getByTestId('updates-release')
  await expect(releases).toHaveCount(1)
  await expect(releases).toContainText('Sites open again. Like Chrome.')
  await expect.poll(() => JSON.parse(readFileSync(join(profile, 'config.json'), 'utf8')).lastSeenVersion).toBe(version)

  await forceClose(app)
  app = undefined

  // Same profile, same installed version: the notes do not open by themselves a second time.
  const second = await launch('update-notes', profile, releasesEnv)
  app = second.app
  await expect(second.chrome.getByTestId('tab')).toHaveCount(1)
  expect(app.windows().filter((p) => p.url().startsWith('zak://updates'))).toHaveLength(0)
})
