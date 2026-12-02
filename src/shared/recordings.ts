/**
 * Screen recordings (CLAUDE.md §6.8): the library on zak://recordings, and sharing one by a link
 * (hellozak.com/v/…, the video kept in Zak's Cloudflare R2 bucket, its views counted).
 */

/** Where a recording's sharing stands. */
export interface RecordingShare {
  state: 'none' | 'uploading' | 'done' | 'error'
  /** 0–1 while uploading. */
  progress: number
  /** hellozak.com/v/…, once shared. */
  link: string | null
  /** Views of the link (one per viewer and per day), as last read. */
  views: number
  error: string | null
}

export const NO_SHARE: RecordingShare = { state: 'none', progress: 0, link: null, views: 0, error: null }

/** The free plan: so many videos shared at once, each so long at most. */
export interface ShareQuota {
  used: number
  limit: number
  maxSeconds: number
  maxBytes: number
}

/** An upload's progress, sent to the window's thumbnail as it goes. */
export interface RecordingUpload {
  id: string
  share: RecordingShare
}

export interface RecordingInfo {
  id: string
  path: string
  /** File name (« Enregistrement 2026-11-28 10.32.04.mp4 »). */
  name: string
  createdAt: number
  /** Seconds. */
  duration: number
  /** Bytes (0 when the file is gone). */
  size: number
  /** The file is still where it was saved. */
  exists: boolean
  /** JPEG data: URL of its first picture. */
  thumbnail: string | null
  share: RecordingShare
}

/** What zak://recordings shows. */
export interface RecordingsPageState {
  recordings: RecordingInfo[]
  /** The sharing quota; null when the service can't be reached. */
  quota: ShareQuota | null
}

/** `1:05`, `1:02:09`. */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const two = (n: number): string => String(n).padStart(2, '0')
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`
}
