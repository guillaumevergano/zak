/**
 * What the assistant can do on a page, beyond answering: download the documents it lists. The model
 * never acts by itself. It ends its answer with a block naming elements of the page (`L3`), Zak
 * checks them against what it read there, shows the list, and only the user's click runs it.
 */

export type AiActionStatus = 'proposed' | 'running' | 'done' | 'cancelled' | 'error' | 'expired'

/** A download the assistant proposes under its answer, as the sidebar shows it. */
export interface AiDownloadAction {
  kind: 'download'
  /** All in one .zip, or each file on its own. */
  zip: boolean
  /** Name of the .zip, without its extension. */
  name: string
  host: string
  /** The page's own labels (never the model's words): what the user agrees to. */
  files: string[]
  status: AiActionStatus
  /** Files dealt with so far (saved or failed). */
  done: number
  /** Labels of the ones that could not be downloaded. */
  failed: string[]
  error: string | null
  /** The .zip, or the first file saved. */
  path: string | null
}

/** An element of a page that can be clicked, as the model is told about it. */
export interface AiPageLink {
  label: string
  /** The row it is in, when its label alone says little (« Télécharger »). */
  context: string
  /** Its address, for a plain web link only ('' otherwise: a script opens it). */
  href: string
  /** File extension the page announces ('' when unknown). */
  ext: string
  /** In a folded part of the page. */
  collapsed: boolean
}

/** Files of one download at most. */
export const AI_ACTION_MAX_FILES = 100
/** Elements listed for one page, and characters for all the pages of a question, at most. */
export const AI_LINKS_MAX = 300
export const AI_LINKS_BUDGET = 14_000

const FENCE = '```zak-download'

/** The answer without its action block, nor the start of one still being written. */
export function visibleAnswer(content: string): string {
  const at = content.indexOf(FENCE)
  if (at !== -1) {
    const close = content.indexOf('```', at + FENCE.length)
    return `${content.slice(0, at).trimEnd()}${close === -1 ? '' : content.slice(close + 3).trimEnd()}`
  }
  const last = content.lastIndexOf('`'.repeat(3))
  const tail = last === -1 ? '' : content.slice(last)
  return tail.length > 3 && FENCE.startsWith(tail) ? content.slice(0, last).trimEnd() : content
}

export interface AiDownloadRequest {
  tabId: number
  /** Indexes in the page's list, in the order asked, without duplicates. */
  items: number[]
  zip: boolean
  name: string
}

/** The model's block, checked. null: none; 'invalid': one that names nothing usable. */
export function parseDownloadBlock(content: string, listed: ReadonlyMap<number, number>): AiDownloadRequest | 'invalid' | null {
  const at = content.indexOf(FENCE)
  if (at === -1) return null
  const body = content.slice(at + FENCE.length).split('```')[0]!
  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    return 'invalid'
  }
  if (typeof raw !== 'object' || raw === null) return 'invalid'
  const r = raw as Record<string, unknown>
  const tabId = Number(r['tab'])
  const count = listed.get(tabId)
  if (count === undefined || !Array.isArray(r['items'])) return 'invalid'
  const items = new Set<number>()
  for (const item of r['items']) {
    const match = /^L(\d{1,4})(?:\s*-\s*L?(\d{1,4}))?$/.exec(String(item).trim())
    if (!match) return 'invalid'
    const from = Number(match[1])
    const to = match[2] === undefined ? from : Number(match[2])
    // An element Zak never listed: the whole request is wrong, not only that one.
    if (from < 1 || to < from || to > count) return 'invalid'
    for (let n = from; n <= to; n++) items.add(n - 1)
  }
  if (items.size === 0 || items.size > AI_ACTION_MAX_FILES) return 'invalid'
  return { tabId, items: [...items], zip: r['zip'] === true, name: safeFileName(typeof r['name'] === 'string' ? r['name'] : '') || 'Documents' }
}

/** One line per element, `L1` first, within `budget` characters. */
export function formatPageLinks(links: AiPageLink[], budget: number, clean: (text: string) => string): { text: string; count: number } {
  const lines: string[] = []
  let left = budget
  for (const link of links) {
    const parts = [`L${lines.length + 1}`, clean(link.label)]
    if (link.context) parts.push(`row: ${clean(link.context)}`)
    if (link.ext) parts.push(`.${link.ext}`)
    if (link.collapsed) parts.push('folded')
    const line = parts.join(' | ').replace(/\n/g, ' ')
    if (line.length + 1 > left) break
    left -= line.length + 1
    lines.push(line)
  }
  return { text: lines.join('\n'), count: lines.length }
}

/** Told to the model when a page has something to click. */
export const DOWNLOAD_INSTRUCTIONS = [
  'DOWNLOADING FILES FROM A PAGE:',
  '- A web page block may list the page’s links and buttons, one per line, numbered L1, L2… You cannot click them, but Zak can download the documents behind them for the user.',
  '- Only when the user asks to download, save or collect files: answer with one short sentence saying what you selected, then end with exactly this block and nothing after it:',
  FENCE,
  '{"tab": 12, "items": ["L1-L4", "L7"], "zip": true, "name": "Invoices 2026"}',
  '```',
  '- "tab" is the tab attribute of the page’s block; "items" are elements of its list (ranges allowed); "zip" is true for a single archive (when the user asks for a zip, or for several files without saying how), false for separate files; "name" names the archive, in the user’s language.',
  `- Include every element that matches the request, folded ones too, and only links that open or download a document: never one that signs out, deletes, pays, sends or changes anything. ${AI_ACTION_MAX_FILES} files at most.`,
  '- Zak shows the list and the user confirms: never say the files are downloaded. If the page does not list them, say so, without a block.'
].join('\n')

/** A label made into a file name: « Avis / Quittance du 01/12/2026 » → « Avis - Quittance du 01-12-2026 ». */
export function safeFileName(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/ [/\\:|] /g, ' - ')
    .replace(/[/\\:|]/g, '-')
    // eslint-disable-next-line no-control-regex
    .replace(/[*?"<>\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .trim()
    .slice(0, 120)
    .replace(/^\.+|[. ]+$/g, '')
}

/** Files are named after what the page calls them: servers often call every one « document.pdf ». */
export function documentNames(links: Pick<AiPageLink, 'label' | 'context'>[]): string[] {
  const count = new Map<string, number>()
  for (const { label } of links) count.set(label, (count.get(label) ?? 0) + 1)
  // « Télécharger » on every row: the row says which one.
  return links.map(({ label, context }) => (count.get(label)! > 1 && safeFileName(context.replace(label, ''))) || safeFileName(label) || 'Document')
}
