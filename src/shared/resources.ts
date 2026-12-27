/**
 * « Ressources » (CLAUDE.md §6.8): pages, posts and repositories kept with a copy of their content
 * (Markdown and pictures), tags and a note, on zak://resources. Agents read them through the MCP
 * server; one can be put online by a link (hellozak.com/r/…), only when asked.
 */

export type ResourceKind = 'tweet' | 'repo' | 'page'
export const RESOURCE_KINDS: readonly ResourceKind[] = ['tweet', 'repo', 'page']

export interface ResourceSummary {
  id: string
  url: string
  title: string
  kind: ResourceKind
  host: string
  author: string
  /** The first words of the copy. */
  excerpt: string
  /** The user's own words: never online. */
  note: string
  /** Lower case, sorted. Never online. */
  tags: string[]
  /** A copy of the content is kept (false: the address only). */
  captured: boolean
  /** Its link on hellozak.com, once online. */
  shareLink: string | null
  createdAt: number
  updatedAt: number
}

export interface Resource extends ResourceSummary {
  /** Markdown; the pictures kept are `zak-image:<n>`. */
  content: string
  images: ResourceImage[]
}

/** A picture of the copy. */
export interface ResourceImage {
  n: number
  /** Where it came from. */
  src: string
  mime: string
}

/** What is read from a page. */
export interface CapturedPage {
  title: string
  author: string
  content: string
  /** Pictures of the copy, in order: `zak-image:<index>` in the content. */
  images: string[]
  /** The site's own topics (a repository's): offered as tags. */
  topics: string[]
}

export interface ResourceTag {
  name: string
  count: number
}

/** What zak://resources shows. */
export interface ResourcesPageState {
  resources: ResourceSummary[]
  tags: ResourceTag[]
  /** Zak's MCP server is on: Claude can read them. */
  mcp: boolean
}

export interface ResourceFilter {
  query?: string
  /** All of them. */
  tags?: string[]
  kind?: ResourceKind
}

export type ResourceToast =
  | { mode: 'saving'; host: string }
  /** `existing`: it was already there, its copy untouched. `tags`: those used so far. */
  | { mode: 'saved'; resource: ResourceSummary; existing: boolean; tags: string[]; topics: string[] }
  | { mode: 'error'; message: string }

export const CONTENT_MAX = 200_000
export const IMAGES_MAX = 8
export const IMAGE_MAX_BYTES = 3 * 1024 * 1024
export const TAGS_MAX = 20
export const NOTE_MAX = 5_000
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const

const TRACKING = /^(utm_\w+|fbclid|gclid|mc_cid|mc_eid|igshid|ref_src|ref_url)$/i

/** The address a resource is known by: no tracking parameters nor text fragment; null when it isn't a site's. */
export function resourceUrl(raw: string): string | null {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return null
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null
  for (const name of [...url.searchParams.keys()]) if (TRACKING.test(name)) url.searchParams.delete(name)
  if (/^#?(:~:.*)?$/.test(url.hash)) url.hash = ''
  const tweet = tweetPath(url)
  if (tweet) return `https://x.com${tweet}`
  return url.href
}

const hostName = (url: URL): string => url.hostname.toLowerCase().replace(/^(www|mobile|m)\./, '')

function tweetPath(url: URL): string | null {
  if (!['x.com', 'twitter.com'].includes(hostName(url))) return null
  return /^\/\w+\/status\/\d+/.exec(url.pathname)?.[0] ?? null
}

/** github.com's own first path segments, which are not accounts. */
const NOT_OWNERS = new Set(['settings', 'orgs', 'topics', 'search', 'marketplace', 'sponsors', 'features', 'notifications', 'explore', 'trending', 'collections', 'login', 'about'])

export function kindOf(raw: string): ResourceKind {
  const url = new URL(raw)
  if (tweetPath(url)) return 'tweet'
  const [owner, name, ...rest] = url.pathname.split('/').filter(Boolean)
  if (hostName(url) === 'github.com' && owner && name && rest.length === 0 && !NOT_OWNERS.has(owner)) return 'repo'
  return 'page'
}

export const hostOfResource = (raw: string): string => hostName(new URL(raw))

/** Tags as kept: lower case, without « # » nor commas, once each, sorted. */
export function normalizeTags(raw: unknown): string[] {
  const items = typeof raw === 'string' ? raw.split(/[,\n]/) : Array.isArray(raw) ? raw : []
  const tags = new Set<string>()
  for (const item of items) {
    if (typeof item !== 'string') continue
    const tag = item.replace(/[,\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^#+\s*/, '').toLowerCase().slice(0, 40).trim()
    if (tag) tags.add(tag)
  }
  return [...tags].slice(0, TAGS_MAX).sort((a, b) => a.localeCompare(b))
}

const IMAGE = /!\[([^\]\n]*)\]\(zak-image:(\d+)\)/g

/** The content with the address of each picture (null: the picture goes, its description stays). */
export function withImages(content: string, addressOf: (n: number) => string | null): string {
  return content.replace(IMAGE, (_all, alt: string, n: string) => {
    const address = addressOf(Number(n))
    return address ? `![${alt}](${address})` : alt
  })
}

/** The first words, without Markdown. */
export function excerptOf(content: string): string {
  const text = content
    .slice(0, 4_000)
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, ' ')
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[`*_|\\]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > 240 ? `${text.slice(0, 239).trimEnd()}…` : text
}

/** The address of a resource in this Zak. */
export const localLink = (id: string): string => `zak://resources/#r=${id}`

/**
 * The resource as one Markdown file: what it is (YAML front matter), the user's note, the copy.
 * Its pictures are at the online copy's address when there is one, else at the site's.
 */
export function resourceMarkdown(r: Resource): string {
  const yaml = (value: string): string => JSON.stringify(value)
  const head = [
    '---',
    `title: ${yaml(r.title)}`,
    `type: ${r.kind}`,
    `source: ${yaml(r.url)}`,
    `zak: ${yaml(r.shareLink ?? localLink(r.id))}`,
    ...(r.author ? [`author: ${yaml(r.author)}`] : []),
    `tags: [${r.tags.map(yaml).join(', ')}]`,
    `saved: ${new Date(r.createdAt).toISOString().slice(0, 10)}`,
    '---'
  ].join('\n')
  const note = r.note.trim() ? `\n\n${r.note.trim().split('\n').map((line) => `> ${line}`.trimEnd()).join('\n')}` : ''
  const sources = new Map(r.images.map((image) => [image.n, image.src]))
  const content = withImages(r.content, (n) => (r.shareLink ? `${r.shareLink}/${n}` : (sources.get(n) ?? null)))
  return `${head}\n\n# ${r.title.replace(/\s+/g, ' ')}${note}${content ? `\n\n${content}` : ''}\n`
}

/** « Un titre / à moi » → `un-titre-a-moi.md`. */
export function resourceFileName(title: string): string {
  const name = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '')
  return `${name || 'ressource'}.md`
}

const fold = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Every word of the query, somewhere in what is shown. */
export function matchesResource(r: ResourceSummary, filter: ResourceFilter): boolean {
  if (filter.kind && r.kind !== filter.kind) return false
  if (filter.tags?.some((tag) => !r.tags.includes(tag))) return false
  const words = fold(filter.query ?? '').split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const text = fold([r.title, r.url, r.author, r.note, r.excerpt, ...r.tags].join(' '))
  return words.every((word) => text.includes(word))
}
