/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import { CONTENT_MAX, IMAGES_MAX, type CapturedPage, type ResourceKind } from '@shared/resources'

/** Isolated world of the page reader of « Ressources » (the page's own scripts never see it). */
export const RESOURCE_WORLD_ID = 2011

/**
 * Reads what a resource keeps of the page, as Markdown: a post (and the author's own replies right
 * under it), a repository's description and README, or a page's main text. Hidden elements are
 * skipped, as for the AI assistant (ai/pageContext.ts): nothing the user can't see is kept.
 * Self-contained: it runs in the page. Returns null while there is nothing to read yet.
 */
function read(kind: ResourceKind, maxChars: number, maxImages: number): CapturedPage | null {
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'OBJECT', 'EMBED', 'CANVAS', 'VIDEO', 'AUDIO', 'IFRAME', 'INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'DIALOG'])
  const CHROME = new Set(['NAV', 'ASIDE', 'FOOTER', 'FORM'])
  const images: string[] = []
  let left = maxChars
  let elements = 0

  const web = (href: string | null | undefined): string | null => {
    if (!href) return null
    try {
      const url = new URL(href, document.baseURI)
      return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href.replace(/\(/g, '%28').replace(/\)/g, '%29') : null
    } catch {
      return null
    }
  }
  const escape = (text: string): string => text.replace(/([\\`*_[\]|])/g, '\\$1')
  const label = (text: string): string => text.replace(/[[\]\n]+/g, ' ').replace(/\s+/g, ' ').trim()
  const image = (src: string | null | undefined, alt: string): string => {
    const address = web(src)
    if (!address) return ''
    let n = images.indexOf(address)
    if (n === -1) {
      if (images.length >= maxImages) return ''
      n = images.push(address) - 1
    }
    return `![${label(alt).slice(0, 200)}](zak-image:${n})`
  }
  const hidden = (el: Element): boolean => {
    const s = getComputedStyle(el)
    return (
      (el as HTMLElement).hidden || el.getAttribute('aria-hidden') === 'true' || s.display === 'none' || s.visibility === 'hidden' ||
      s.visibility === 'collapse' || s.opacity === '0' || s.fontSize === '0px'
    )
  }
  /** Around the text, spaces left outside: « **mot** suite ». */
  const wrap = (text: string, mark: string): string => {
    const inner = text.trim()
    if (!inner || inner.includes('\n')) return text
    return text.replace(inner, () => `${mark}${inner}${mark}`)
  }

  const children = (el: Element): string => {
    let out = ''
    for (const node of el.childNodes) out += walk(node)
    return out
  }
  const block = (text: string): string => (text.trim() ? `\n\n${text.trim()}\n\n` : '')

  const list = (el: Element, ordered: boolean): string => {
    let n = 0
    const items: string[] = []
    for (const li of el.children) {
      if (li.tagName !== 'LI' || hidden(li)) continue
      const text = children(li).replace(/\n{2,}/g, '\n').trim()
      n++
      if (text) items.push(`${ordered ? `${n}.` : '-'} ${text.replace(/\n/g, '\n  ')}`)
    }
    return block(items.join('\n'))
  }
  const table = (el: HTMLTableElement): string => {
    const rows = [...el.rows].slice(0, 200).map((row) => [...row.cells].map((cell) => children(cell).replace(/\s+/g, ' ').trim()))
    const width = Math.max(0, ...rows.map((row) => row.length))
    // One column: a layout, not data.
    if (width < 2) return block(rows.map((row) => row.join(' ')).join('\n\n'))
    const line = (row: string[]): string => `| ${Array.from({ length: width }, (_, i) => row[i] ?? '').join(' | ')} |`
    return block([line(rows[0]!), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n'))
  }

  const walk = (node: Node): string => {
    if (left <= 0) return ''
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.nodeValue ?? '').replace(/\s+/g, ' ')
      left -= text.length
      return escape(text)
    }
    if (node.nodeType !== Node.ELEMENT_NODE || ++elements > 25_000) return ''
    const el = node as HTMLElement
    const tag = el.tagName.toUpperCase()
    if (SKIP.has(tag) || CHROME.has(tag) || hidden(el)) return ''
    if (/^H[1-6]$/.test(tag)) {
      const text = children(el).replace(/\s+/g, ' ').trim()
      return text ? block(`${'#'.repeat(Math.min(4, Number(tag[1]) + 1))} ${text}`) : ''
    }
    switch (tag) {
      case 'BR':
        return '\n'
      case 'HR':
        return '\n\n---\n\n'
      case 'IMG': {
        const img = el as HTMLImageElement
        // Icons, avatars and trackers aside.
        const wide = img.getBoundingClientRect().width || img.naturalWidth || Number(img.getAttribute('width')) || 0
        return wide >= 120 ? image(img.currentSrc || img.src, img.alt) : ''
      }
      case 'PRE': {
        const code = (el.innerText || el.textContent || '').replace(/\n+$/, '')
        left -= code.length
        if (!code.trim()) return ''
        const language = /(?:language|lang|highlight-source)-([\w+#-]+)/.exec(`${el.className} ${el.firstElementChild?.className ?? ''} ${el.parentElement?.className ?? ''}`)?.[1] ?? ''
        const fence = '`'.repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)))
        return `\n\n${fence}${language}\n${code}\n${fence}\n\n`
      }
      case 'CODE':
      case 'KBD': {
        const code = (el.textContent ?? '').replace(/\s+/g, ' ')
        left -= code.length
        if (!code.trim()) return ''
        const ticks = '`'.repeat(Math.max(1, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)))
        return ticks.length > 1 ? `${ticks} ${code} ${ticks}` : `\`${code}\``
      }
      case 'STRONG':
      case 'B':
        return wrap(children(el), '**')
      case 'EM':
      case 'I':
        return wrap(children(el), '*')
      case 'A': {
        const text = children(el)
        const href = web(el.getAttribute('href'))
        // A link around a block (a card) or a picture: what it holds is enough.
        if (!href || !text.trim() || text.includes('\n') || text.includes('![')) return text
        return text.replace(text.trim(), () => `[${text.trim()}](${href})`)
      }
      case 'UL':
      case 'OL':
        return list(el, tag === 'OL')
      case 'TABLE':
        return table(el as HTMLTableElement)
      case 'BLOCKQUOTE': {
        const text = children(el).replace(/\n{3,}/g, '\n\n').trim()
        return text ? block(text.split('\n').map((line) => `> ${line}`.trimEnd()).join('\n')) : ''
      }
    }
    const text = children(el)
    const display = getComputedStyle(el).display
    return display.startsWith('inline') || display === 'contents' ? text : block(text)
  }

  const meta = (selector: string): string => (document.querySelector(selector)?.getAttribute('content') ?? '').trim()
  const tidy = (text: string): string => text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()

  if (kind === 'tweet') {
    const id = /\/status\/(\d+)/.exec(location.pathname)?.[1]
    const posts = [...document.querySelectorAll('article')]
    // A post's own address, on its date (X serves two versions of its page, only one with test ids).
    const own = posts.map((post) => {
      const links = [post.querySelector('time')?.closest('a'), ...post.querySelectorAll('a[href*="/status/"]')]
      for (const link of links) {
        const m = /\/(\w+)\/status\/(\d+)$/.exec(link?.getAttribute('href') ?? '')
        if (m) return { handle: m[1]!, id: m[2]! }
      }
      return null
    })
    const at = own.findIndex((post) => !!id && post?.id === id)
    if (at === -1) return null
    const handle = own[at]!.handle
    const name = ([...posts[at]!.querySelectorAll('a')]
      .filter((a) => a.getAttribute('href')?.toLowerCase() === `/${handle.toLowerCase()}`)
      .map((a) => (a.textContent ?? '').trim())
      .find((text) => text && !text.startsWith('@')) ?? '')
    const parts: string[] = []
    let first = ''
    // The post, then the author's own replies that follow it (a thread).
    for (let i = at; i < posts.length && i < at + 40; i++) {
      const post = posts[i]!
      if (own[i]?.handle !== handle) break
      const text = post.querySelector<HTMLElement>('[data-testid="tweetText"], div[dir="auto"][lang]')
      const body = text ? (text.innerText || text.textContent || '').trim() : ''
      if (i === at) first = body
      const photos = [...new Set([...post.querySelectorAll<HTMLImageElement>('img[src*="pbs.twimg.com/media/"]')].map((img) => image(img.src, img.alt)))].filter(Boolean)
      const time = i === at ? (post.querySelector('time')?.getAttribute('datetime') || meta('meta[property="article:published_time"]')).slice(0, 10) : ''
      const part = [time, escape(body).replace(/\n/g, '\n\n'), ...photos].filter(Boolean).join('\n\n')
      if (part) parts.push(part)
      left -= part.length
      if (left <= 0) break
    }
    if (!first && images.length === 0) return null
    const line = first.replace(/\s+/g, ' ')
    const title = `${name || `@${handle}`}${line ? ` : ${line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line}` : ''}`
    return { title, author: name ? `${name} (@${handle})` : `@${handle}`, content: tidy(parts.join('\n\n---\n\n')), images, topics: [] }
  }

  if (kind === 'repo') {
    const [owner = '', name = ''] = location.pathname.split('/').filter(Boolean)
    const readme = document.querySelector('#readme article, article.markdown-body, .markdown-body')
    const about = meta('meta[property="og:description"]').replace(/^(?::[\w+-]+:\s*)+/, '').replace(/\s*(?:Contribute to .* on GitHub\.|- [\w.-]+\/[\w.-]+)\s*$/, '').trim()
    const topics = [...document.querySelectorAll('a[href*="/topics/"]')].map((a) => (a.textContent ?? '').trim()).filter(Boolean)
    const content = tidy([escape(about), readme ? walk(readme) : ''].filter(Boolean).join('\n\n'))
    if (!content) return null
    return { title: `${owner}/${name}`, author: owner, content, images, topics: [...new Set(topics)].slice(0, 10) }
  }

  if (!document.body) return null
  const size = (el: Element): number => (el as HTMLElement).innerText?.trim().length ?? 0
  const whole = size(document.body)
  // The main text, when it is most of the page.
  const articles = [...document.querySelectorAll('article')]
  const root =
    [articles.length === 1 ? articles[0]! : null, document.querySelector('main, [role="main"]')].find((el) => el && size(el) >= 200 && size(el) * 3 >= whole) ?? document.body
  const content = tidy(walk(root))
  const title = (meta('meta[property="og:title"]') || document.title || document.querySelector('h1')?.textContent || '').trim()
  if (!content && !title) return null
  return { title, author: meta('meta[name="author"]').slice(0, 200), content, images, topics: [] }
}

/** The page reader's source, for `kind`. */
export const resourceScript = (kind: ResourceKind): string => `(${read.toString()})(${JSON.stringify(kind)}, ${CONTENT_MAX}, ${IMAGES_MAX})`

/** Invisible characters used to hide text (zero-width, bidi overrides, tags); not the joiner inside an emoji. */
const INVISIBLE = /[\u00AD\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]|(?<![\p{Extended_Pictographic}\uFE0F\u{1F3FB}-\u{1F3FF}])\u200D/gu
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g

/** Like the assistant's sanitizePageText, but the indentation of code stays. */
export const sanitizeMarkdown = (raw: string): string =>
  raw.replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(INVISIBLE, '').replace(CONTROL, '').replace(/\u00A0/g, ' ')

/** The page's answer, checked: only what is expected, no invisible characters. */
export function cleanCapture(raw: unknown): CapturedPage | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  const text = (value: unknown, max: number): string => (typeof value === 'string' ? sanitizeMarkdown(value.slice(0, max)) : '')
  const strings = (value: unknown, max: number): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string').slice(0, max) : [])
  const title = text(r['title'], 1_000).replace(/\s+/g, ' ').trim()
  let content = text(r['content'], CONTENT_MAX).trim()
  // The page's own title is the resource's already.
  const first = /^#{1,4} (.+)\n*/.exec(content)
  if (first && first[1]!.replace(/\\/g, '') === title) content = content.slice(first[0].length)
  return {
    title,
    author: text(r['author'], 200).replace(/\s+/g, ' ').trim(),
    content,
    images: strings(r['images'], IMAGES_MAX).filter((src) => /^https?:\/\//.test(src) && src.length < 4_000),
    topics: strings(r['topics'], 10)
  }
}
