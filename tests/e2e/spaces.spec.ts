import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test } from '@playwright/test'
import { launch } from './helpers'

test('the space badge sits on the line of the traffic lights and lists the spaces to switch', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'zak-e2e-spaces-'))
  mkdirSync(join(dir, 'Zak Profiles', 'pro'), { recursive: true })
  writeFileSync(
    join(dir, 'Zak Profiles', 'profiles.json'),
    JSON.stringify([{ id: 'default', name: 'Perso', emoji: '🏠' }, { id: 'pro', name: 'Pro', emoji: '💼' }])
  )
  const { app, chrome } = await launch('spaces', dir)
  try {
    const badge = chrome.getByTestId('profile-badge')
    await expect(badge).toHaveText(/Perso/)
    // Centered on the same line as the « + » (and the traffic lights, y 11 + 7).
    const middle = async (testId: string): Promise<number> => {
      const box = (await chrome.getByTestId(testId).boundingBox())!
      return box.y + box.height / 2
    }
    expect(Math.abs((await middle('profile-badge')) - (await middle('new-tab')))).toBeLessThan(1.5)

    await badge.click()
    const overlay = app.windows().find((p) => p.url().includes('#overlay'))!
    const spaces = overlay.getByTestId('space')
    await expect(spaces).toHaveText(['🏠Perso', '💼Pro'])
    await expect(spaces.first()).toHaveAttribute('aria-checked', 'true')
    // Another space opens in its own Zak (recorded instead in tests).
    await spaces.nth(1).click()
    await expect.poll(() => app.evaluate(() => (globalThis as { zakOpenedProfiles?: string[] }).zakOpenedProfiles)).toEqual(['pro'])
  } finally {
    await app.close()
  }
})
