import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openMemoryDatabase, type Db } from '../../src/main/store/db'
import { FavoritesStore } from '../../src/main/store/favorites'
import { HistoryStore } from '../../src/main/store/history'
import type { ImportedBookmarks } from '../../src/main/sidebar/bookmarksHtml'

let db: Db
beforeEach(() => {
  db = openMemoryDatabase()
})
afterEach(() => db.close())

const link = (title: string, url = `https://${title}.test/`, icon: string | null = null) => ({ title, url, icon })
const favorite = (title: string, folderId: string | null = null) => ({ ...link(title), emoji: null, folderId })

describe('history hot paths', () => {
  it('inherits and backfills favicons only for an exact origin', () => {
    const history = new HistoryStore(db)
    const root = 'https://a.com/'
    const port = 'https://a.com:8080/'
    const neighboringHost = 'https://a.com.evil.com/'
    const icon = 'https://a.com/icon.png'
    const portIcon = 'https://a.com:8080/icon.png'
    const neighboringIcon = 'https://a.com.evil.com/icon.png'
    const oldIcon = 'https://a.com/old.png'
    history.importVisits([root, root + 'older', port, port + 'blank', neighboringHost, neighboringHost + 'blank'].map((url, i) => ({
      url, title: null, visitedAt: i, visitCount: 1
    })))
    history.setFavicon(root + 'older', oldIcon)
    // Reset the root so setFavicon has to backfill it below.
    db.prepare('UPDATE history SET favicon = NULL WHERE url = ?').run(root)
    history.recordVisit(root + 'source', null, 10)
    history.setFavicon(root + 'source', icon)

    const getIcon = (url: string): string | null => db.prepare<[string], string | null>(
      'SELECT favicon FROM history WHERE url = ?'
    ).pluck().get(url)!
    expect(getIcon(root)).toBe(icon)
    expect(getIcon(root + 'older')).toBe(oldIcon)
    expect(getIcon(port + 'blank')).toBeNull()
    expect(getIcon(neighboringHost + 'blank')).toBeNull()

    history.setFavicon(port, portIcon)
    history.setFavicon(neighboringHost, neighboringIcon)
    history.recordVisit(port, null, 11)
    history.recordVisit(neighboringHost, null, 12)
    history.recordVisit(root + 'new', null, 13)
    history.recordVisit(port + 'new', null, 14)
    history.recordVisit(neighboringHost + 'new', null, 15)
    expect(getIcon(root + 'new')).toBe(icon)
    expect(getIcon(port + 'new')).toBe(portIcon)
    expect(getIcon(neighboringHost + 'new')).toBe(neighboringIcon)
    expect(getIcon(port + 'blank')).toBe(portIcon)
    expect(getIcon(neighboringHost + 'blank')).toBe(neighboringIcon)
  })

  it('skips malformed URLs in the recent sites list', () => {
    const history = new HistoryStore(db)
    history.recordVisit('https://b.test/', null, 1)
    history.recordVisit('https://a.test/old', null, 2)
    history.recordVisit('https://a.test/new', null, 3)
    history.recordVisit('https://[broken', null, 4)
    expect(history.recentByHost(2).map((entry) => entry.url)).toEqual(['https://a.test/new', 'https://b.test/'])
  })
})

describe('favorites hot paths', () => {
  it('looks up individual rows and excludes custom images from suggestions', () => {
    const store = new FavoritesStore(db)
    const folderId = store.addFolder({ name: 'Work', emoji: '📁' })
    store.setFolderCollapsed(folderId, true)
    store.addFavorite(favorite('other'))
    const image = 'data:image/png;base64,AAAA'
    const favicon = 'https://example.test/favicon.ico'
    const id = store.addFavorite({ ...favorite('example', folderId), image, favicon })

    expect(store.folder(folderId)).toEqual({ id: folderId, name: 'Work', emoji: '📁', position: 0, collapsed: true })
    expect(store.favorite(id)).toMatchObject({ id, folderId, title: 'example', image, favicon, position: 0, row: 0 })
    expect(store.folder('missing')).toBeUndefined()
    expect(store.favorite('missing')).toBeUndefined()
    expect(store.favoritesForSuggest().find((item) => item.id === id)).toEqual({
      id, title: 'example', url: 'https://example.test/', emoji: null, favicon
    })
  })

  it('appends a batch in order and skips duplicates across existing rows and imported folders', () => {
    const store = new FavoritesStore(db)
    const savedFolder = store.addFolder({ name: 'Existing', emoji: null })
    store.addFavorite(favorite('saved-in-folder', savedFolder))
    store.addFavorite(favorite('first'))
    store.addFavorite(favorite('second'), 0, 1)
    const icon = 'data:image/png;base64,AAAA'
    const parsed: ImportedBookmarks = {
      root: [link('first'), link('third', undefined, icon), link('duplicate', 'https://third.test/'), link('fourth')],
      folders: [
        { name: 'Work', links: [link('third'), link('docs'), link('docs'), link('mail')] },
        { name: 'Empty', links: [link('mail'), link('saved-in-folder')] },
        { name: 'Reading', links: [link('fourth'), link('books')] }
      ]
    }

    expect(store.importBookmarks(parsed)).toEqual({ favorites: 5, folders: 2 })
    const folders = store.folders()
    expect(folders.map(({ name, position }) => [name, position])).toEqual([['Existing', 0], ['Work', 1], ['Reading', 2]])
    const entries = store.favorites()
    const inFolder = (id: string | null) => entries.filter((f) => f.folderId === id)
      .map(({ title, row, position }) => [title, row, position])
    expect(inFolder(null)).toEqual([['first', 0, 0], ['second', 1, 1], ['third', 1, 2], ['fourth', 1, 3]])
    expect(inFolder(folders[1]!.id)).toEqual([['docs', 0, 0], ['mail', 0, 1]])
    expect(inFolder(folders[2]!.id)).toEqual([['books', 0, 0]])
    expect(entries.find((f) => f.title === 'third')?.favicon).toBe(icon)
    expect(store.importBookmarks(parsed)).toEqual({ favorites: 0, folders: 0 })
    expect(store.favorites()).toEqual(entries)
    expect(store.folders()).toEqual(folders)
  })

  it('rolls back both root favorites and folders if a later row fails to insert', () => {
    const store = new FavoritesStore(db)
    db.exec(`CREATE TRIGGER reject_test_favorite BEFORE INSERT ON favorites WHEN NEW.title = 'reject'
             BEGIN SELECT RAISE(ABORT, 'fixture rejected'); END;`)
    expect(() => store.importBookmarks({
      root: [link('root')],
      folders: [{ name: 'Folder', links: [link('child'), link('reject')] }]
    })).toThrow('fixture rejected')
    expect(store.favorites()).toEqual([])
    expect(store.folders()).toEqual([])
  })
})
