import { randomUUID } from 'node:crypto'
import type { FavoriteInfo, FavoriteInput, FolderInfo, FolderInput } from '@shared/types'
import type { ImportedBookmarks, ImportedLink } from '../sidebar/bookmarksHtml'
import type { Db } from './db'

interface FavoriteRow {
  id: string
  title: string
  url: string
  emoji: string | null
  favicon: string | null
  image: string | null
  folder_id: string | null
  position: number
  row: number
}

interface FolderRow {
  id: string
  name: string
  emoji: string | null
  position: number
  collapsed: number
}

type FavoriteSuggestion = Pick<FavoriteInfo, 'id' | 'title' | 'url' | 'emoji' | 'favicon'>

const toFolder = (r: FolderRow): FolderInfo => ({
  id: r.id, name: r.name, emoji: r.emoji, position: r.position, collapsed: r.collapsed === 1
})

const toFavorite = (r: FavoriteRow): FavoriteInfo => ({
  id: r.id,
  title: r.title,
  url: r.url,
  emoji: r.emoji,
  favicon: r.favicon,
  image: r.image,
  folderId: r.folder_id,
  position: r.position,
  row: r.folder_id === null ? r.row : 0
})

/**
 * Sidebar favorites and folders (CLAUDE.md §6.2), persisted immediately. Positions are dense
 * (0..n-1) within each container: the root, or a folder. One folder level only. The root is also
 * cut in rows (`row`, dense from 0, never empty): positions follow the rows, then the order in a row.
 */
export class FavoritesStore {
  private readonly stmt

  constructor(private readonly db: Db) {
    this.stmt = {
      folders: db.prepare<[], FolderRow>('SELECT * FROM folders ORDER BY position'),
      favorites: db.prepare<[], FavoriteRow>('SELECT * FROM favorites ORDER BY folder_id IS NOT NULL, folder_id, row, position'),
      suggest: db.prepare<[], FavoriteSuggestion>(
        'SELECT id, title, url, emoji, favicon FROM favorites ORDER BY folder_id IS NOT NULL, folder_id, row, position'
      ),
      favorite: db.prepare<[string], FavoriteRow>('SELECT * FROM favorites WHERE id = ?'),
      folder: db.prepare<[string], FolderRow>('SELECT * FROM folders WHERE id = ?'),
      hasFolder: db.prepare('SELECT 1 FROM folders WHERE id = ?'),
      urls: db.prepare<[], string>('SELECT url FROM favorites').pluck(),
      rootEnd: db.prepare<[], { row: number; position: number }>(
        'SELECT COALESCE(MAX(row), 0) AS row, COUNT(*) AS position FROM favorites WHERE folder_id IS NULL'
      ),
      addFavorite: db.prepare(
        `INSERT INTO favorites (id, title, url, emoji, favicon, image, folder_id, position, row, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ),
      editFavorite: db.prepare('UPDATE favorites SET title = ?, url = ?, emoji = ?, image = ?, favicon = COALESCE(?, favicon) WHERE id = ?'),
      deleteFavorite: db.prepare('DELETE FROM favorites WHERE id = ?'),
      favicon: db.prepare(
        `UPDATE favorites SET favicon = ?
         WHERE (url = ? OR url LIKE ? || '/%') AND (favicon IS NULL OR (favicon != ? AND favicon NOT LIKE 'data:%'))`
      ),
      favoriteCount: db.prepare<[string | null], number>('SELECT COUNT(*) FROM favorites WHERE folder_id IS ?').pluck(),
      folderCount: db.prepare<[], number>('SELECT COUNT(*) FROM folders').pluck(),
      addFolder: db.prepare('INSERT INTO folders (id, name, emoji, position, collapsed, created_at) VALUES (?, ?, ?, ?, 0, ?)'),
      editFolder: db.prepare('UPDATE folders SET name = ?, emoji = ? WHERE id = ?'),
      collapseFolder: db.prepare('UPDATE folders SET collapsed = ? WHERE id = ?'),
      deleteFolder: db.prepare('DELETE FROM folders WHERE id = ?'),
      moveToRoot: db.prepare('UPDATE favorites SET folder_id = NULL WHERE id = ?'),
      appendToRoot: db.prepare('UPDATE favorites SET folder_id = NULL, position = ?, row = ? WHERE id = ?'),
      moveToFolder: db.prepare('UPDATE favorites SET folder_id = ?, row = 0 WHERE id = ?'),
      setRootPosition: db.prepare('UPDATE favorites SET row = ?, position = ? WHERE id = ?'),
      setFavoritePosition: db.prepare('UPDATE favorites SET position = ? WHERE id = ?'),
      setFolderPosition: db.prepare('UPDATE folders SET position = ? WHERE id = ?'),
      rootRows: db.prepare<[], { id: string; row: number }>('SELECT id, row FROM favorites WHERE folder_id IS NULL ORDER BY row, position'),
      folderIds: db.prepare<[], string>('SELECT id FROM folders ORDER BY position').pluck(),
      folderFavoriteIds: db.prepare<[string], string>('SELECT id FROM favorites WHERE folder_id = ? ORDER BY position').pluck()
    }
  }

  folders(): FolderInfo[] {
    return this.stmt.folders.all().map(toFolder)
  }

  favorites(): FavoriteInfo[] {
    return this.stmt.favorites.all().map(toFavorite)
  }

  favoritesForSuggest(): FavoriteSuggestion[] {
    return this.stmt.suggest.all()
  }

  /** Appends unique URLs in import order, continuing the root's last row. */
  importBookmarks(parsed: ImportedBookmarks): { favorites: number; folders: number } {
    return this.db.transaction(() => {
      const known = new Set(this.stmt.urls.all())
      const root = this.stmt.rootEnd.get()!
      let folderPosition = this.stmt.folderCount.get()!
      let favorites = 0
      let folders = 0
      const now = Date.now()
      const take = (link: ImportedLink): boolean => {
        if (known.has(link.url)) return false
        known.add(link.url)
        return true
      }
      const add = (link: ImportedLink, folderId: string | null, position: number, row: number): void => {
        this.stmt.addFavorite.run(randomUUID(), link.title, link.url, null, iconUrl(link.icon), null, folderId, position, row, now)
        favorites++
      }
      for (const link of parsed.root) {
        if (take(link)) add(link, null, root.position++, root.row)
      }
      for (const folder of parsed.folders) {
        const links = folder.links.filter(take)
        if (links.length === 0) continue
        const id = randomUUID()
        this.stmt.addFolder.run(id, folder.name, '📁', folderPosition++, now)
        folders++
        links.forEach((link, position) => add(link, id, position, 0))
      }
      return { favorites, folders }
    })()
  }

  /** Appends to the container (the root's last row), or inserts at `index` (in `row`, for the root). */
  addFavorite(input: FavoriteInput, index?: number, row?: number): string {
    const id = randomUUID()
    this.db.transaction(() => {
      const folderId = this.existingFolder(input.folderId)
      this.stmt.addFavorite.run(
        id, input.title, input.url, input.emoji, iconUrl(input.favicon), imageUrl(input.image),
        folderId, this.stmt.favoriteCount.get(folderId)!, 0, Date.now()
      )
      this.placeFavorite(id, folderId, index ?? Number.MAX_SAFE_INTEGER, row)
    })()
    return id
  }

  /**
   * Edits title, URL, icon (emoji, own image, and the site's icon when one is given) and folder
   * (moving to another folder appends there).
   */
  updateFavorite(id: string, input: FavoriteInput): void {
    this.db.transaction(() => {
      const row = this.favoriteRow(id)
      if (!row) return
      this.stmt.editFavorite.run(input.title, input.url, input.emoji, imageUrl(input.image), iconUrl(input.favicon), id)
      const folderId = this.existingFolder(input.folderId)
      if (folderId !== row.folder_id) this.placeFavorite(id, folderId, Number.MAX_SAFE_INTEGER)
    })()
  }

  removeFavorite(id: string): void {
    this.db.transaction(() => {
      const row = this.favoriteRow(id)
      if (!row) return
      this.stmt.deleteFavorite.run(id)
      this.renumberFavorites(row.folder_id)
    })()
  }

  /**
   * Drag & drop: to `folderId` (null = root) at `index`. In the root, `index` is within `row`; a row
   * past the last one starts a new line. Without a row: the last one.
   */
  moveFavorite(id: string, folderId: string | null, index: number, row?: number): void {
    this.db.transaction(() => this.placeFavorite(id, this.existingFolder(folderId), index, row))()
  }

  /**
   * Remembers the favicon of pages whose URL starts with a favorite's origin. An icon kept as a
   * data: URL (fetched sharp from the editor, or imported) isn't replaced by the page's small one.
   */
  updateFavicon(pageUrl: string, favicon: string): boolean {
    let origin: string
    try {
      origin = new URL(pageUrl).origin
    } catch {
      return false
    }
    if (!/^https?:/.test(origin)) return false
    const result = this.stmt.favicon.run(favicon, origin, origin, favicon)
    return result.changes > 0
  }

  favorite(id: string): FavoriteInfo | undefined {
    const row = this.favoriteRow(id)
    return row ? toFavorite(row) : undefined
  }

  folder(id: string): FolderInfo | undefined {
    const row = this.stmt.folder.get(id)
    return row ? toFolder(row) : undefined
  }

  addFolder(input: FolderInput): string {
    const id = randomUUID()
    this.stmt.addFolder.run(id, input.name, input.emoji, this.stmt.folderCount.get()!, Date.now())
    return id
  }

  updateFolder(id: string, input: FolderInput): void {
    this.stmt.editFolder.run(input.name, input.emoji, id)
  }

  setFolderCollapsed(id: string, collapsed: boolean): void {
    this.stmt.collapseFolder.run(collapsed ? 1 : 0, id)
  }

  /** Deleting a folder keeps its favorites: they go to the end of the root (§5: ON DELETE SET NULL). */
  removeFolder(id: string): void {
    this.db.transaction(() => {
      const root = this.stmt.rootEnd.get()!
      for (const favoriteId of this.stmt.folderFavoriteIds.all(id)) {
        this.stmt.appendToRoot.run(root.position++, root.row, favoriteId)
      }
      this.stmt.deleteFolder.run(id)
      this.writeFolderOrder(this.stmt.folderIds.all())
    })()
  }

  moveFolder(id: string, index: number): void {
    this.db.transaction(() => {
      const ids = this.stmt.folderIds.all()
      const from = ids.indexOf(id)
      if (from < 0) return
      ids.splice(from, 1)
      ids.splice(clamp(index, 0, ids.length), 0, id)
      this.writeFolderOrder(ids)
    })()
  }

  private placeFavorite(id: string, folderId: string | null, index: number, rowIndex?: number): void {
    const row = this.favoriteRow(id)
    if (!row) return
    if (folderId === null) {
      const rows = this.rootRows().map((ids) => ids.filter((other) => other !== id))
      const target = Math.max(0, Math.min(rowIndex ?? rows.length - 1, rows.length))
      if (target === rows.length) rows.push([])
      rows[target]!.splice(clamp(index, 0, rows[target]!.length), 0, id)
      this.stmt.moveToRoot.run(id)
      this.writeRoot(rows)
      if (row.folder_id !== null) this.renumberFavorites(row.folder_id)
      return
    }
    const ids = this.stmt.folderFavoriteIds.all(folderId).filter((other) => other !== id)
    ids.splice(clamp(index, 0, ids.length), 0, id)
    this.stmt.moveToFolder.run(folderId, id)
    ids.forEach((favoriteId, i) => this.stmt.setFavoritePosition.run(i, favoriteId))
    if (row.folder_id !== folderId) this.renumberFavorites(row.folder_id)
  }

  /** The root favorites' ids, row by row. */
  private rootRows(): string[][] {
    const rows = this.stmt.rootRows.all()
    const out: string[][] = []
    let last: number | null = null
    for (const r of rows) {
      if (r.row !== last) out.push([])
      last = r.row
      out[out.length - 1]!.push(r.id)
    }
    return out
  }

  /** Saves the root's rows: empty rows go, rows and positions are renumbered. */
  private writeRoot(rows: string[][]): void {
    let position = 0
    rows.filter((ids) => ids.length > 0).forEach((ids, r) => ids.forEach((id) => this.stmt.setRootPosition.run(r, position++, id)))
  }

  private renumberFavorites(folderId: string | null): void {
    if (folderId === null) return this.writeRoot(this.rootRows())
    this.stmt.folderFavoriteIds.all(folderId).forEach((id, i) => this.stmt.setFavoritePosition.run(i, id))
  }

  private writeFolderOrder(ids: string[]): void {
    ids.forEach((id, i) => this.stmt.setFolderPosition.run(i, id))
  }

  private favoriteRow(id: string): FavoriteRow | undefined {
    return this.stmt.favorite.get(id)
  }

  /** A folder id that no longer exists (deleted in another window) falls back to the root. */
  private existingFolder(folderId: string | null): string | null {
    if (folderId === null) return null
    return this.stmt.hasFolder.get(folderId) ? folderId : null
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/** Largest own image kept (a data: URL of a 128 px PNG is far smaller). */
const MAX_IMAGE_LENGTH = 400_000

/** An own image: a data: URL of a raster image only (no SVG: it could carry script). */
export function imageUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value.length > MAX_IMAGE_LENGTH) return null
  return /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : null
}

/** A site icon: an http(s) URL, or a data: URL of an image. */
function iconUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || value.length > MAX_IMAGE_LENGTH) return null
  return /^https?:\/\//.test(value) || /^data:image\/[a-z+.-]+;base64,[A-Za-z0-9+/=]+$/.test(value) ? value : null
}
