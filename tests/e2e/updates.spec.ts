import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { clickMenu, forceClose, launch, pageAt } from './helpers'

const version = (require('../../package.json') as { version: string }).version

let app: ElectronApplication

test.beforeAll(async () => {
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
  ;({ app } = await launch('updates', undefined, { ZAK_RELEASES_API: pathToFileURL(file).toString() }))
})

test.afterAll(async () => {
  if (app) await forceClose(app)
})

test('Aide → « Nouveautés de Zak » shows the notes of the installed version', async () => {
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
})
