import { randomUUID } from 'node:crypto'
import {
  CONTENT_MAX,
  excerptOf,
  hostOfResource,
  kindOf,
  matchesResource,
  normalizeTags,
  NOTE_MAX,
  type Resource,
  type ResourceFilter,
  type ResourceImage,
  type ResourceKind,
  type ResourceSummary,
  type ResourceTag
} from '@shared/resources'
import type { Db } from './db'

interface Row {
  id: string
  url: string
  title: string
  kind: ResourceKind
  author: string
  excerpt: string
  note: string
  tags: string
  captured: number
  share_id: string | null
  share_link: string | null
  created_at: number
  updated_at: number
}

export interface StoredImage extends ResourceImage {
  data: Buffer
}

export interface ResourceCopy {
  title: string
  author: string
  content: string
  images: StoredImage[]
}

/** Everything but the content, which can be long. */
const COLUMNS = "id, url, title, kind, author, excerpt, note, tags, content <> '' AS captured, share_id, share_link, created_at, updated_at"

const toSummary = (row: Row): ResourceSummary => ({
  id: row.id,
  url: row.url,
  title: row.title,
  kind: row.kind,
  host: hostOfResource(row.url),
  author: row.author,
  excerpt: row.excerpt,
  note: row.note,
  tags: JSON.parse(row.tags) as string[],
  captured: row.captured === 1,
  shareLink: row.share_link,
  createdAt: row.created_at,
  updatedAt: row.updated_at
})

const cleanTitle = (title: string): string => title.replace(/\s+/g, ' ').trim().slice(0, 300)

/** The resources kept (CLAUDE.md §6.8), their copy and its pictures. One per address. */
export class ResourcesStore {
  constructor(private readonly db: Db) {}

  list(filter: ResourceFilter = {}): ResourceSummary[] {
    const rows = this.db.prepare(`SELECT ${COLUMNS} FROM resources ORDER BY created_at DESC, rowid DESC`).all() as Row[]
    return rows.map(toSummary).filter((r) => matchesResource(r, filter))
  }

  tags(): ResourceTag[] {
    const counts = new Map<string, number>()
    for (const { tags } of this.db.prepare('SELECT tags FROM resources').all() as { tags: string }[]) {
      for (const tag of JSON.parse(tags) as string[]) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
    return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }

  get(id: string): Resource | null {
    const row = this.db.prepare(`SELECT ${COLUMNS}, content FROM resources WHERE id = ?`).get(id) as (Row & { content: string }) | undefined
    if (!row) return null
    const images = this.db.prepare('SELECT n, src, mime FROM resource_images WHERE resource_id = ? ORDER BY n').all(id) as ResourceImage[]
    return { ...toSummary(row), content: row.content, images }
  }

  byUrl(url: string): ResourceSummary | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM resources WHERE url = ?`).get(url) as Row | undefined
    return row ? toSummary(row) : null
  }

  /** `url`: as resourceUrl gives it, not kept yet. */
  add(input: { url: string; title: string; tags?: unknown; note?: string }): ResourceSummary {
    const id = randomUUID()
    const now = Date.now()
    this.db
      .prepare('INSERT INTO resources (id, url, title, kind, note, tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.url, cleanTitle(input.title) || input.url, kindOf(input.url), (input.note ?? '').slice(0, NOTE_MAX), JSON.stringify(normalizeTags(input.tags)), now, now)
    return this.byUrl(input.url)!
  }

  update(id: string, patch: { title?: string; note?: string; tags?: unknown }): ResourceSummary | null {
    const current = this.get(id)
    if (!current) return null
    this.db
      .prepare('UPDATE resources SET title = ?, note = ?, tags = ?, updated_at = ? WHERE id = ?')
      .run(
        (patch.title !== undefined && cleanTitle(patch.title)) || current.title,
        patch.note !== undefined ? patch.note.slice(0, NOTE_MAX) : current.note,
        JSON.stringify(patch.tags !== undefined ? normalizeTags(patch.tags) : current.tags),
        Date.now(),
        id
      )
    return this.byUrl(current.url)
  }

  /** The copy, in place of the one there was. */
  setCopy(id: string, copy: ResourceCopy): void {
    const content = copy.content.slice(0, CONTENT_MAX)
    this.db.transaction(() => {
      this.db
        .prepare('UPDATE resources SET title = ?, author = ?, content = ?, excerpt = ?, updated_at = ? WHERE id = ?')
        .run(cleanTitle(copy.title), copy.author.slice(0, 200), content, excerptOf(content), Date.now(), id)
      this.db.prepare('DELETE FROM resource_images WHERE resource_id = ?').run(id)
      const insert = this.db.prepare('INSERT INTO resource_images (resource_id, n, src, mime, data) VALUES (?, ?, ?, ?, ?)')
      for (const image of copy.images) insert.run(id, image.n, image.src, image.mime, image.data)
    })()
  }

  images(id: string): StoredImage[] {
    return this.db.prepare('SELECT n, src, mime, data FROM resource_images WHERE resource_id = ? ORDER BY n').all(id) as StoredImage[]
  }

  shareId(id: string): string | null {
    return (this.db.prepare('SELECT share_id FROM resources WHERE id = ?').get(id) as { share_id: string | null } | undefined)?.share_id ?? null
  }

  setShared(id: string, shareId: string | null, link: string | null): void {
    this.db.prepare('UPDATE resources SET share_id = ?, share_link = ? WHERE id = ?').run(shareId, link, id)
  }

  /** Its pictures go with it (foreign key). */
  remove(id: string): void {
    this.db.prepare('DELETE FROM resources WHERE id = ?').run(id)
  }
}
