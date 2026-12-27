export type MarkdownInline =
  | { type: 'text' | 'code'; text: string }
  | { type: 'bold' | 'italic' | 'strike'; children: MarkdownInline[] }
  /** A picture Zak keeps itself (`zak-image:<n>`, a resource's copy); any other image stays text. */
  | { type: 'image'; n: number; alt: string }
  | { type: 'link'; href: string; children: MarkdownInline[] }

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; content: MarkdownInline[] }
  | { type: 'paragraph'; content: MarkdownInline[] }
  | { type: 'code'; language: string; code: string }
  | { type: 'list'; ordered: boolean; start: number; items: MarkdownInline[][] }
  | { type: 'blockquote'; blocks: MarkdownBlock[] }
  | { type: 'table'; headers: MarkdownInline[][]; rows: MarkdownInline[][][] }
  | { type: 'rule' }

function webLink(href: string): string | null {
  if (!/^https?:\/\//i.test(href) || /[\s\\]/.test(href)) return null
  try {
    const url = new URL(href)
    return url.username || url.password ? null : url.href
  } catch {
    return null
  }
}

// Match complete inline spans only. Incomplete Markdown is ordinary text until another chunk arrives.
function parseInline(text: string, depth = 0, allowLinks = true): MarkdownInline[] {
  if (depth >= 12) return [{ type: 'text', text }]
  // `_emphasis_` only between non-word characters, as CommonMark: never inside a word or a name
  // (MAX_TOKENS_PER_REQUEST, my_file_name.py, foo__bar__ baz), and without rescanning.
  const tokens = /\\(?<escaped>[\\`*_~[\]()|])|(?<!`)(?<ticks>`{1,32})(?!`)(?<code>[^\n]*?)\k<ticks>(?!`)|(?<image>!)?\[(?<label>(?:\\[^\n]|[^\[\]\\\n])*)\]\((?<href>(?:[^()\n]|\([^()\n]*\))*)\)|(?<format>\*\*\*|\*\*|~~|\*)(?<body>[^\s][^\n]*?)\k<format>(?![*~])|(?<![\p{L}\p{N}_])(?<uformat>___|__|_)(?<ubody>[^\s_][^\n]*?)(?<!\s)\k<uformat>(?![\p{L}\p{N}_])/gu
  const result: MarkdownInline[] = []
  const plain = (value: string): void => {
    if (!value) return
    const previous = result.at(-1)
    if (previous?.type === 'text') previous.text += value
    else result.push({ type: 'text', text: value })
  }

  let from = 0
  let match: RegExpExecArray | null
  while ((match = tokens.exec(text)) !== null) {
    const { escaped, code, image, label, href, format, body, uformat, ubody } = match.groups!
    const fmt = format ?? uformat
    const inner = body ?? ubody
    plain(text.slice(from, match.index))
    from = match.index + match[0].length
    if (escaped) plain(escaped)
    else if (code !== undefined) result.push({ type: 'code', text: code })
    else if (label !== undefined) {
      const kept = image ? /^zak-image:(\d{1,3})$/.exec(href ?? '') : null
      if (kept) {
        result.push({ type: 'image', n: Number(kept[1]), alt: label })
        continue
      }
      const url = allowLinks && !image && label && href ? webLink(href) : null
      if (url) result.push({ type: 'link', href: url, children: parseInline(label, depth + 1, false) })
      else plain(match[0])
    } else if (fmt && inner && !/\s$/.test(inner)) {
      const children = parseInline(inner, depth + 1, allowLinks)
      if (fmt.length === 3) result.push({ type: 'bold', children: [{ type: 'italic', children }] })
      else result.push({ type: fmt === '~~' ? 'strike' : fmt.length === 2 ? 'bold' : 'italic', children })
    } else plain(match[0])
  }
  plain(text.slice(from))
  return result
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`~]*)[^\n]*$/
const HEADING = /^ {0,3}(#{1,4})[ \t]+(.*)$/
const LIST = /^ {0,3}(?:([-+*])|(\d{1,9})[.)])[ \t]+(.*)$/
const QUOTE = /^ {0,3}>[ \t]?/
const RULE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/

function tableCells(line: string): string[] {
  return line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim())
}

function tableHeaders(line: string, divider: string): string[] | null {
  if (!line.includes('|')) return null
  const headers = tableCells(line)
  const columns = tableCells(divider)
  return columns.length === headers.length && columns.every((cell) => /^:?-{3,}:?$/.test(cell)) ? headers : null
}

function parseBlocks(lines: string[], depth: number): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = []
  let index = 0
  while (index < lines.length) {
    const line = lines[index++]!
    if (!line.trim()) continue
    const fence = FENCE.exec(line)
    const heading = HEADING.exec(line)
    const list = LIST.exec(line)
    const headers = tableHeaders(line, lines[index] ?? '')
    if (fence) {
      const marker = fence[1]!
      const close = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}[ \t]*$`)
      const code: string[] = []
      while (index < lines.length && !close.test(lines[index]!)) code.push(lines[index++]!)
      if (index < lines.length) index++
      blocks.push({ type: 'code', language: fence[2]!, code: code.join('\n') })
    } else if (heading) {
      const level = heading[1]!.length as 1 | 2 | 3 | 4
      blocks.push({ type: 'heading', level, content: parseInline(heading[2]!.replace(/[ \t]+#+[ \t]*$/, '')) })
    } else if (RULE.test(line)) {
      blocks.push({ type: 'rule' })
    } else if (QUOTE.test(line) && depth < 12) {
      const quoted = [line.replace(QUOTE, '')]
      while (index < lines.length && QUOTE.test(lines[index]!)) quoted.push(lines[index++]!.replace(QUOTE, ''))
      blocks.push({ type: 'blockquote', blocks: parseBlocks(quoted, depth + 1) })
    } else if (list) {
      const ordered = list[2] !== undefined
      const items = [parseInline(list[3]!)]
      while (index < lines.length) {
        const next = LIST.exec(lines[index]!)
        if (!next || RULE.test(lines[index]!) || (next[2] !== undefined) !== ordered) break
        items.push(parseInline(next[3]!))
        index++
      }
      blocks.push({ type: 'list', ordered, start: ordered ? Number(list[2]) : 1, items })
    } else if (headers) {
      index++
      const rows: MarkdownInline[][][] = []
      while (index < lines.length && lines[index]!.includes('|')) {
        const cells = tableCells(lines[index++]!)
        rows.push(headers.map((_, column) => parseInline(cells[column] ?? '')))
      }
      blocks.push({ type: 'table', headers: headers.map((cell) => parseInline(cell)), rows })
    } else {
      const paragraph = [line]
      while (index < lines.length) {
        const next = lines[index]!
        if (!next.trim() || FENCE.test(next) || HEADING.test(next) || LIST.test(next) || RULE.test(next)
          || (depth < 12 && QUOTE.test(next)) || tableHeaders(next, lines[index + 1] ?? '')) break
        paragraph.push(next)
        index++
      }
      blocks.push({ type: 'paragraph', content: parseInline(paragraph.join('\n')) })
    }
  }
  return blocks
}

/** Parse the supported Markdown subset. HTML and web images are always text, with no network loads. */
export function parseMarkdown(content: string): MarkdownBlock[] {
  return parseBlocks(content.replace(/\r\n?/g, '\n').split('\n'), 0)
}
