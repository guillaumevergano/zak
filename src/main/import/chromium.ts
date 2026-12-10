import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import Database from 'better-sqlite3'
import type { ImportedBookmarks, ImportedLink } from '../sidebar/bookmarksHtml'

/**
 * Import from the other Chromium browsers installed (Chrome, Edge, Brave, Arc, Vivaldi…): they
 * share the same profile files. Read straight from their profile folder, no export needed:
 * `Bookmarks` (JSON) and `History` (SQLite, copied first: the browser may hold it open).
 * Passwords are encrypted per browser (and on Windows, bound to it): they come from a CSV export.
 *
 * Nothing of theirs is read before the user clicks « Importer »: macOS protects other apps' data
 * and shows « Data Access Blocked » to an app that reads it on its own (the welcome page did, at
 * the first launch). So on macOS a browser is found by its app alone, its profiles listed on demand.
 */
export interface BrowserProfile {
  /** Folder of the profile, e.g. …/Google/Chrome/Default. */
  path: string
  /** Name shown in that browser (« Personne 1 », « Travail »…). */
  name: string
}

export interface InstalledBrowser {
  id: string
  name: string
  /** Its User Data folder (not read yet). */
  userData: string
}

/** A browser's profiles that have something to import; `blocked` when the system refused to let Zak read them. */
export interface BrowserProfiles {
  profiles: BrowserProfile[]
  blocked: boolean
}

interface KnownBrowser {
  id: string
  name: string
  /** User Data folder per platform, relative to the home folder (macOS, Linux) or LOCALAPPDATA (Windows). */
  darwin?: string
  /** macOS: its app, looked for in the Applications folders. */
  app?: string
  win32?: string
  linux?: string
}

const KNOWN: KnownBrowser[] = [
  { id: 'chrome', name: 'Google Chrome', app: 'Google Chrome.app', darwin: 'Library/Application Support/Google/Chrome', win32: 'Google/Chrome/User Data', linux: '.config/google-chrome' },
  { id: 'arc', name: 'Arc', app: 'Arc.app', darwin: 'Library/Application Support/Arc/User Data' },
  { id: 'edge', name: 'Microsoft Edge', app: 'Microsoft Edge.app', darwin: 'Library/Application Support/Microsoft Edge', win32: 'Microsoft/Edge/User Data', linux: '.config/microsoft-edge' },
  { id: 'brave', name: 'Brave', app: 'Brave Browser.app', darwin: 'Library/Application Support/BraveSoftware/Brave-Browser', win32: 'BraveSoftware/Brave-Browser/User Data', linux: '.config/BraveSoftware/Brave-Browser' },
  { id: 'vivaldi', name: 'Vivaldi', app: 'Vivaldi.app', darwin: 'Library/Application Support/Vivaldi', win32: 'Vivaldi/User Data', linux: '.config/vivaldi' },
  { id: 'chromium', name: 'Chromium', app: 'Chromium.app', darwin: 'Library/Application Support/Chromium', win32: 'Chromium/User Data', linux: '.config/chromium' }
]

/**
 * The Chromium browsers installed on this computer, without reading their data: on macOS their
 * app in `appDirs` (/Applications, ~/Applications), elsewhere their User Data folder.
 */
export function detectBrowsers(env: { platform: NodeJS.Platform; home: string; localAppData?: string; appDirs?: string[] }): InstalledBrowser[] {
  const found: InstalledBrowser[] = []
  for (const browser of KNOWN) {
    const relative = browser[env.platform as 'darwin' | 'win32' | 'linux']
    if (!relative) continue
    const base = env.platform === 'win32' ? env.localAppData : env.home
    if (!base) continue
    const userData = join(base, ...relative.split('/'))
    const present =
      env.platform === 'darwin'
        ? (env.appDirs ?? ['/Applications', join(env.home, 'Applications')]).some((dir) => browser.app && existsSync(join(dir, browser.app)))
        : existsSync(userData)
    if (present) found.push({ id: browser.id, name: browser.name, userData })
  }
  return found
}

const isDenied = (err: unknown): boolean => ['EPERM', 'EACCES'].includes((err as NodeJS.ErrnoException).code ?? '')

/** The profiles of a browser that have something to import (reads its `Local State`: only on the user's click). */
export function listProfiles(userData: string): BrowserProfiles {
  let names: Record<string, { name?: string }> = {}
  try {
    const state = JSON.parse(readFileSync(join(userData, 'Local State'), 'utf8')) as {
      profile?: { info_cache?: Record<string, { name?: string }> }
    }
    names = state.profile?.info_cache ?? {}
  } catch (err) {
    if (isDenied(err)) return { profiles: [], blocked: true }
    /* no Local State: try the default profile alone */
  }
  const dirs = Object.keys(names).length > 0 ? Object.keys(names) : ['Default']
  const profiles = dirs
    .map((dir) => ({ path: join(userData, dir), name: names[dir]?.name || dir }))
    .filter((p) => !p.name.startsWith('__')) // Arc's internal profiles
    .filter((p) => existsSync(join(p.path, 'Bookmarks')) || existsSync(join(p.path, 'History')))
  return { profiles, blocked: false }
}

/** True when `profile` is a profile folder right inside `userData` (the page cannot make main read any folder). */
export function isProfileOf(profile: string, userData: string): boolean {
  const name = basename(profile)
  return name !== '' && name !== '.' && name !== '..' && resolve(dirname(profile)) === resolve(userData)
}

interface BookmarkNode {
  type?: 'url' | 'folder'
  name?: string
  url?: string
  children?: BookmarkNode[]
}

/**
 * Chromium's `Bookmarks` JSON → the sidebar's shape (one folder level, CLAUDE.md §6.2), like the
 * HTML import: the bookmarks bar is transparent (links at the root, its folders top level), « Other
 * bookmarks » and « Mobile bookmarks » become folders, deeper folders are flattened.
 */
export function parseChromiumBookmarks(json: string): ImportedBookmarks {
  const data = JSON.parse(json) as { roots?: Record<string, BookmarkNode> }
  const roots = data.roots ?? {}
  const result: ImportedBookmarks = { root: [], folders: [] }
  const links = (node: BookmarkNode): ImportedLink[] =>
    (node.children ?? []).flatMap((child) => {
      if (child.type === 'folder') return links(child)
      if (child.type === 'url' && child.url && /^https?:\/\//i.test(child.url)) {
        return [{ title: child.name?.trim() || child.url, url: child.url, icon: null }]
      }
      return []
    })
  const addFolder = (name: string, node: BookmarkNode): void => {
    const found = links(node)
    if (found.length > 0) result.folders.push({ name: name || 'Dossier', links: found })
  }

  for (const child of roots['bookmark_bar']?.children ?? []) {
    if (child.type === 'folder') addFolder(child.name ?? '', child)
    else result.root.push(...links({ children: [child] }))
  }
  if (roots['other']) addFolder(roots['other'].name || 'Autres favoris', roots['other'])
  if (roots['synced']) addFolder(roots['synced'].name || 'Favoris sur mobile', roots['synced'])
  return result
}

export interface ImportedVisit {
  url: string
  title: string | null
  /** Unix time, ms. */
  visitedAt: number
  visitCount: number
}

/** Chromium stores times as microseconds since 1601-01-01. */
export function chromiumTimeToMs(time: number): number {
  return Math.round(time / 1000 - 11_644_473_600_000)
}

/** The most recent pages of a profile's history (copied first: the browser may be running). */
export function readChromiumHistory(profilePath: string, limit = 20_000): ImportedVisit[] {
  const source = join(profilePath, 'History')
  if (!existsSync(source)) return []
  const dir = mkdtempSync(join(tmpdir(), 'zak-import-'))
  try {
    const copy = join(dir, 'History')
    copyFileSync(source, copy)
    const db = new Database(copy, { readonly: true, fileMustExist: true })
    try {
      const rows = db
        .prepare(
          `SELECT url, title, visit_count AS visitCount, last_visit_time AS time FROM urls
           WHERE hidden = 0 AND last_visit_time > 0 ORDER BY last_visit_time DESC LIMIT ?`
        )
        .all(limit) as { url: string; title: string; visitCount: number; time: number }[]
      return rows
        .filter((r) => /^https?:\/\//i.test(r.url))
        .map((r) => ({ url: r.url, title: r.title || null, visitedAt: chromiumTimeToMs(r.time), visitCount: Math.max(1, r.visitCount) }))
    } finally {
      db.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Reads a profile's bookmarks, or null when it has none. */
export function readChromiumBookmarks(profilePath: string): ImportedBookmarks | null {
  const file = join(profilePath, 'Bookmarks')
  if (!existsSync(file)) return null
  return parseChromiumBookmarks(readFileSync(file, 'utf8'))
}
