import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { forceClose, launch } from './helpers'

test('startup opens the browser without blocking on Widevine and only warns on error', async () => {
  // ZAK_WIDEVINE_HANG simulates a slow/hung component check: startup must still open immediately
  // without a splash window, stay quiet while loading, and never race our synthetic status pushes.
  // Only a profile that has the CDM: its first download is waited for.
  const profile = mkdtempSync(join(tmpdir(), 'zak-e2e-widevine-'))
  mkdirSync(join(profile, 'WidevineCdm', '4.10.0.0'), { recursive: true })
  const { app, chrome } = await launch('widevine', profile, { ZAK_WIDEVINE_HANG: '1' })
  try {
    expect(app.windows().some((w) => w.url().startsWith('data:'))).toBe(false)

    const status = await chrome.evaluate(() => window.zak.invoke('widevine:getStatus'))
    expect(status).toEqual({ state: 'loading', ready: false, detail: 'pending' })

    const badge = chrome.getByText('Lecteur vidéo DRM indisponible')
    await expect(badge).toHaveCount(0)

    // Pushing an error status reveals the toolbar warning; loading/ready hide it again.
    const pushStatus = (next: { state: 'loading' | 'ready' | 'error'; ready: boolean; detail: string }): Promise<void> =>
      app.evaluate(({ BrowserWindow }, payload) => {
        for (const win of BrowserWindow.getAllWindows()) win.webContents.send('widevine:status', payload)
      }, next)

    await pushStatus({ state: 'error', ready: false, detail: 'test failure' })
    await expect(badge).toBeVisible()
    await expect(badge).toHaveAttribute('title', 'test failure')

    await pushStatus({ state: 'loading', ready: false, detail: 'pending' })
    await expect(badge).toHaveCount(0)

    await pushStatus({ state: 'ready', ready: true, detail: '{}' })
    await expect(badge).toHaveCount(0)
  } finally {
    await forceClose(app)
  }
})
