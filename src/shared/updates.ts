/**
 * zak://updates (CLAUDE.md §6.7, Mise à jour): what an update brings, read from the notes of its
 * GitHub release (written in the repo, `release-notes/<version>.md`, before the tag: docs/RELEASE.md).
 */

/** One published release, its notes in Markdown as written on GitHub. */
export interface ReleaseNote {
  version: string
  /** ISO date of publication. */
  date: string | null
  body: string
  url: string
}

export type UpdateStatus =
  /** `npm run dev`, or a build not published on GitHub Releases. */
  | { state: 'unavailable' }
  | { state: 'idle' }
  | { state: 'downloading'; version: string; percent: number | null }
  | { state: 'ready'; version: string }

export interface UpdatesState {
  current: string
  status: UpdateStatus
  /** Newer than `current` (newest first), or the notes of `current` itself when nothing is newer; null: no notes at all. */
  releases: ReleaseNote[] | null
  /** Every known release strictly older than the oldest shown release (or than `current`), newest first. */
  previousReleases: ReleaseNote[]
  /** Every release, on GitHub. */
  allUrl: string
}

/** A release note bundled from release-notes/<version>.md (virtual:release-notes). */
export interface BundledReleaseNote {
  version: string
  body: string
}

/** -1, 0 or 1, for versions like 0.3.1 (a « v » before and a pre-release after are ignored). */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] => v.replace(/^v/, '').split('-')[0]!.split('.').map((n) => Number(n) || 0)
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0)
    if (d !== 0) return d > 0 ? 1 : -1
  }
  return 0
}

/**
 * Remote GitHub releases and the notes bundled in the app, deduplicated by version (a remote
 * release wins: it has its publication date and GitHub URL), newest first. Remote null (offline)
 * still returns the bundled notes when there are any.
 */
export function mergeReleases(remote: ReleaseNote[] | null, bundled: BundledReleaseNote[], repoUrl: string): ReleaseNote[] {
  const base = repoUrl.replace(/\/$/, '')
  const byVersion = new Map<string, ReleaseNote>()
  for (const note of bundled) {
    const version = note.version.replace(/^v/, '')
    byVersion.set(version, { version, date: null, body: note.body, url: `${base}/releases/tag/v${version}` })
  }
  for (const note of remote ?? []) {
    const version = note.version.replace(/^v/, '')
    byVersion.set(version, { ...note, version })
  }
  return [...byVersion.values()].sort((a, b) => compareVersions(b.version, a.version))
}

/**
 * The bundled notes of versions out already (up to the installed one): notes written in the repo
 * before a tag must not announce an update that GitHub doesn't have.
 */
export function bundledNotesUpTo(bundled: BundledReleaseNote[], current: string): BundledReleaseNote[] {
  return bundled.filter((note) => compareVersions(note.version, current) <= 0)
}

/**
 * After an update, the notes open once: only when the previously seen version is older. Versions
 * before 0.4.0 didn't record it: a profile already used without one comes from them.
 */
export function shouldShowPostUpdateNotes(currentVersion: string, lastSeenVersion: string | null, usedBefore: boolean): boolean {
  if (lastSeenVersion === null) return usedBefore
  return compareVersions(currentVersion, lastSeenVersion) > 0
}

export type NoteSection = 'features' | 'fixes' | 'breaking' | 'other'

/** What a release note's heading is about, for its pill/indicator in zak://updates. */
export function classifyNoteSection(headingText: string): NoteSection {
  const text = headingText.toLowerCase()
  // Words, not pieces of words: « prefix » isn't a fix, « news » isn't new (prefixes such as
  // « improv » still match « improvements »).
  if (/\b(breaking|deprecat|incompatible|migration)/.test(text)) return 'breaking'
  if (/\b(fix|bug|securit|sécurité|correctif)/.test(text)) return 'fixes'
  if (/\b(new\b|feature|improv|added\b|enhanc|nouveau|amélioration)/.test(text)) return 'features'
  return 'other'
}

/** Bold, code and links inside a line. */
export type Inline = { kind: 'text' | 'bold' | 'code'; text: string } | { kind: 'link'; text: string; href: string }

export type NoteBlock =
  | { kind: 'heading'; text: Inline[] }
  | { kind: 'paragraph'; text: Inline[] }
  | { kind: 'list'; items: Inline[][] }
  | { kind: 'rule' }

/**
 * The Markdown of release notes, as blocks the page draws itself (never as HTML): headings,
 * paragraphs, lists, rules, **bold**, `code` and [links](https://…). Anything else stays plain text.
 */
export function parseNotes(markdown: string): NoteBlock[] {
  const blocks: NoteBlock[] = []
  let paragraph: string[] = []
  let list: string[] | null = null
  const flush = (): void => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', text: parseInline(paragraph.join(' ')) })
    if (list) blocks.push({ kind: 'list', items: list.map(parseInline) })
    paragraph = []
    list = null
  }
  for (const raw of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim()
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    const item = /^[-*+]\s+(.*)$/.exec(line)
    if (!line) flush()
    else if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      flush()
      blocks.push({ kind: 'rule' })
    } else if (heading) {
      flush()
      blocks.push({ kind: 'heading', text: parseInline(heading[1]!) })
    } else if (item) {
      if (paragraph.length) flush()
      list ??= []
      list.push(item[1]!)
    } else if (list && /^\s/.test(raw)) list[list.length - 1] += ` ${line}`
    else {
      if (list) flush()
      paragraph.push(line)
    }
  }
  flush()
  return blocks
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  const pattern = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g
  let last = 0
  for (const m of text.matchAll(pattern)) {
    if (m.index > last) out.push({ kind: 'text', text: text.slice(last, m.index) })
    if (m[1] !== undefined) out.push({ kind: 'bold', text: m[1] })
    else if (m[2] !== undefined) out.push({ kind: 'code', text: m[2] })
    else out.push({ kind: 'link', text: m[3]!, href: m[4]! })
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) })
  return out
}
