import { randomUUID } from 'node:crypto'
import type { Db } from './db'

export interface RecordingRow {
  id: string
  path: string
  name: string
  createdAt: number
  duration: number
  thumbnail: string | null
  /** Its id on hellozak.com/v/, once shared. */
  shareId: string | null
  shareLink: string | null
  shareViews: number
}

interface Row {
  id: string
  path: string
  name: string
  created_at: number
  duration: number
  thumbnail: string | null
  share_id: string | null
  share_link: string | null
  share_views: number
}

const COLUMNS = 'id, path, name, created_at, duration, thumbnail, share_id, share_link, share_views'

const toRecording = (row: Row): RecordingRow => ({
  id: row.id,
  path: row.path,
  name: row.name,
  createdAt: row.created_at,
  duration: row.duration,
  thumbnail: row.thumbnail,
  shareId: row.share_id,
  shareLink: row.share_link,
  shareViews: row.share_views
})

/** Screen recordings made with Zak (CLAUDE.md §6.8), and their link once shared. */
export class RecordingsStore {
  constructor(private readonly db: Db) {}

  list(): RecordingRow[] {
    return (this.db.prepare(`SELECT ${COLUMNS} FROM recordings ORDER BY created_at DESC`).all() as Row[]).map(toRecording)
  }

  get(id: string): RecordingRow | null {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM recordings WHERE id = ?`).get(id) as Row | undefined
    return row ? toRecording(row) : null
  }

  add(path: string, name: string, duration: number, thumbnail: string | null): RecordingRow {
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO recordings (id, path, name, created_at, duration, thumbnail) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, path, name, Date.now(), Math.max(0, Math.round(duration)), thumbnail)
    return this.get(id)!
  }

  /** Shared (its id and link), or no longer (nulls). */
  setShared(id: string, shareId: string | null, link: string | null): void {
    this.db.prepare('UPDATE recordings SET share_id = ?, share_link = ?, share_views = 0 WHERE id = ?').run(shareId, link, id)
  }

  setViews(id: string, views: number): void {
    this.db.prepare('UPDATE recordings SET share_views = ? WHERE id = ?').run(views, id)
  }

  /** Off the list (the file itself stays where it is). */
  remove(id: string): void {
    this.db.prepare('DELETE FROM recordings WHERE id = ?').run(id)
  }
}
