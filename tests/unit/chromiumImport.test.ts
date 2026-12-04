import { chmodSync, mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { chromiumTimeToMs, detectBrowsers, isProfileOf, listProfiles, parseChromiumBookmarks, readChromiumHistory } from '../../src/main/import/chromium'
import { openMemoryDatabase } from '../../src/main/store/db'
import { HistoryStore } from '../../src/main/store/history'
import { BOOKMARKS, fakeChromeHome } from '../fixtures/chromeProfile'

describe('Chromium import', () => {
  it('flattens bookmarks to one folder level, the bar at the root', () => {
    const parsed = parseChromiumBookmarks(BOOKMARKS)
    expect(parsed.root.map((l) => l.title)).toEqual(['Gmail'])
    expect(parsed.folders).toEqual([
      { name: 'Travail', links: [expect.objectContaining({ title: 'Notion' }), expect.objectContaining({ title: 'Figma' })] },
      { name: 'Autres favoris', links: [expect.objectContaining({ url: 'https://fr.wikipedia.org/' })] }
    ])
  })

  it('converts Chromium times', () => {
    expect(chromiumTimeToMs((1_700_000_000_000 + 11_644_473_600_000) * 1000)).toBe(1_700_000_000_000)
  })

  it('finds the installed browsers without reading their data, then their profiles on demand', () => {
    const home = fakeChromeHome()
    const apps = [join(home, 'Applications')]
    const [chrome, ...others] = detectBrowsers({ platform: 'darwin', home, appDirs: apps })
    expect(others).toEqual([])
    expect(chrome).toEqual({ id: 'chrome', name: 'Google Chrome', userData: expect.stringMatching(/Google[/\\]Chrome$/) })
    expect(listProfiles(chrome!.userData)).toEqual({ profiles: [{ path: expect.stringMatching(/Chrome[/\\]Default$/), name: 'Personne 1' }], blocked: false })

    // On macOS, the app alone counts: a profile folder without the app is not read.
    const noApp = fakeChromeHome()
    expect(detectBrowsers({ platform: 'darwin', home: noApp, appDirs: [join(noApp, 'Nowhere')] })).toEqual([])
    const winHome = fakeChromeHome('win32')
    expect(detectBrowsers({ platform: 'win32', home: '/nowhere', localAppData: winHome })[0]?.name).toBe('Google Chrome')
    const empty = mkdtempSync(join(tmpdir(), 'zak-empty-'))
    expect(detectBrowsers({ platform: 'darwin', home: empty, appDirs: [empty] })).toEqual([])
  })

  it('says when the system refuses to let Zak read a browser', () => {
    const userData = join(mkdtempSync(join(tmpdir(), 'zak-locked-')), 'Chrome')
    mkdirSync(join(userData, 'Local State'), { recursive: true })
    chmodSync(join(userData, 'Local State'), 0)
    try {
      expect(listProfiles(userData)).toEqual({ profiles: [], blocked: true })
    } finally {
      chmodSync(join(userData, 'Local State'), 0o755)
    }
  })

  it('accepts only a profile folder right inside the browser folder', () => {
    expect(isProfileOf('/u/Chrome/Default', '/u/Chrome')).toBe(true)
    expect(isProfileOf('/u/Chrome/Default/..', '/u/Chrome')).toBe(false)
    expect(isProfileOf('/u/Chrome/../Other/Default', '/u/Chrome')).toBe(false)
    expect(isProfileOf('/etc', '/u/Chrome')).toBe(false)
  })

  it('reads the visible web pages of the history, then imports them once', () => {
    const home = fakeChromeHome()
    const [browser] = detectBrowsers({ platform: 'darwin', home, appDirs: [join(home, 'Applications')] })
    const visits = readChromiumHistory(listProfiles(browser!.userData).profiles[0]!.path)
    expect(visits).toEqual([{ url: 'https://example.com/', title: 'Example', visitedAt: 1_700_000_000_000, visitCount: 3 }])

    const history = new HistoryStore(openMemoryDatabase())
    history.recordVisit('https://example.com/', 'Mine', 1_800_000_000_000)
    expect(history.importVisits(visits)).toBe(1)
    expect(history.importVisits(visits)).toBe(1)
    expect(history.search('')).toEqual([
      expect.objectContaining({ url: 'https://example.com/', title: 'Mine', visitedAt: 1_800_000_000_000, visitCount: 3 })
    ])
  })
})
