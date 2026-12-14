import { nativeImage, net, session, type Session } from 'electron'
import { chromeUserAgent } from '../userAgent'
import { isSafeIconFetchUrl, needsDnsCheck, resolvedAddressesAllowed } from './iconUrl'

export { isSafeIconFetchUrl } from './iconUrl'

/** Size the icon is kept at: sharp on the mosaic tiles, even on a Retina screen. */
const SIZE = 128
const MAX_BYTES = 1_000_000
const MAX_DATA_URL = 400_000
const TIMEOUT_MS = 8000
const MAX_REDIRECTS = 5

/** A throwaway session: no cookies or cache of the user's browsing go with these requests. */
let iconSession: Session | null = null
const ses = (): Session => (iconSession ??= session.fromPartition('zak-site-icons'))

interface Candidate {
  href: string
  size: number
}

/**
 * The icon of the site at `pageUrl`, as a data: URL (kept by the favorite, so it shows offline and
 * stays sharp): the largest one the page declares (apple-touch-icon, <link rel=icon sizes>), else
 * /favicon.ico. Null when the site has none or can't be reached.
 */
export async function fetchSiteIcon(pageUrl: string): Promise<string | null> {
  let page: URL
  try {
    page = new URL(pageUrl)
  } catch {
    return null
  }
  if (page.protocol !== 'https:' && page.protocol !== 'http:') return null
  // Every address the site hands us (its icons, its redirects) is checked against the page's, and
  // what its name resolves to too.
  const allowed = async (url: string): Promise<boolean> => isSafeIconFetchUrl(url, page.href) && (await resolvesToPublic(url, page.href))

  const candidates: Candidate[] = []
  const html = await get(page.href, allowed).catch(() => null)
  if (html && /text\/html/.test(html.type)) {
    const base = html.url
    for (const tag of new TextDecoder().decode(html.body).match(/<link\b[^>]*>/gi) ?? []) {
      const rel = attr(tag, 'rel')?.toLowerCase() ?? ''
      const href = attr(tag, 'href')
      if (!href || !/(^|\s)(icon|apple-touch-icon(-precomposed)?)(\s|$)/.test(rel)) continue
      try {
        const url = new URL(href, base).href
        if (isSafeIconFetchUrl(url, page.href)) candidates.push({ href: url, size: declaredSize(tag, rel) })
      } catch {
        /* a broken href */
      }
    }
  }
  candidates.sort((a, b) => b.size - a.size)
  candidates.push({ href: new URL('/favicon.ico', page.origin).href, size: 0 })

  for (const candidate of candidates) {
    const icon = await get(candidate.href, allowed).catch(() => null)
    const data = icon && toDataUrl(icon.body, icon.type)
    if (data) return data
  }
  return null
}

/** Largest side the tag declares; apple-touch-icon is 180 px unless told otherwise. */
function declaredSize(tag: string, rel: string): number {
  const sizes = attr(tag, 'sizes')?.toLowerCase() ?? ''
  if (sizes === 'any' || /svg/.test(attr(tag, 'type') ?? '')) return 256
  const sides = [...sizes.matchAll(/(\d+)x(\d+)/g)].map((m) => Number(m[1]))
  if (sides.length > 0) return Math.max(...sides)
  return rel.includes('apple-touch-icon') ? 180 : 32
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return m ? (m[2] ?? m[3] ?? m[4] ?? '').trim() : null
}

/** A raster image becomes a PNG of at most SIZE px; an SVG or ICO Chromium can show is kept as is. */
function toDataUrl(body: Buffer, type: string): string | null {
  if (body.length === 0) return null
  const image = nativeImage.createFromBuffer(body)
  if (!image.isEmpty()) {
    const { width, height } = image.getSize()
    const scale = Math.min(1, SIZE / Math.max(width, height))
    const png = (scale < 1 ? image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' }) : image).toPNG()
    return `data:image/png;base64,${png.toString('base64')}`
  }
  const isIco = body.length > 4 && body.readUInt32LE(0) === 0x00010000
  const mime = /svg/.test(type) ? 'image/svg+xml' : isIco || /icon/.test(type) ? 'image/x-icon' : null
  if (!mime) return null
  const url = `data:${mime};base64,${body.toString('base64')}`
  return url.length <= MAX_DATA_URL ? url : null
}

/**
 * Does `url`'s name only resolve to public addresses? (A public name pointed at 127.0.0.1 or the
 * local network — DNS rebinding — must not let a site read it through Zak.) The answer lands in the
 * session's host cache, which the request right after uses.
 */
async function resolvesToPublic(url: string, pageUrl: string): Promise<boolean> {
  if (!needsDnsCheck(url, pageUrl)) return true
  const resolver = ses() as Partial<Pick<Session, 'resolveHost'>>
  // An Electron without resolveHost: the address checks alone.
  if (typeof resolver.resolveHost !== 'function') return true
  try {
    const { endpoints } = await resolver.resolveHost.call(ses(), new URL(url).hostname)
    return resolvedAddressesAllowed(endpoints.map((e) => e.address))
  } catch {
    // Unknown name: nothing to fetch there anyway.
    return false
  }
}

type Fetched = { body: Buffer; type: string; url: string }

/**
 * GET `url` in the throwaway session, following at most MAX_REDIRECTS redirects. Each one is a new
 * request, made only once `allowed` (address and DNS) accepts where it goes: a redirect can't be
 * held while its name resolves (followRedirect must be called at once).
 */
async function get(url: string, allowed: (url: string) => Promise<boolean>): Promise<Fetched> {
  const deadline = Date.now() + TIMEOUT_MS
  let current = url
  for (let redirects = 0; ; redirects++) {
    if (!(await allowed(current))) throw new Error('address not allowed')
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new Error('timeout')
    const hop = await request(current, remaining)
    if (!('redirect' in hop)) return { ...hop, url: current }
    if (redirects >= MAX_REDIRECTS) throw new Error('too many redirects')
    current = new URL(hop.redirect, current).href
  }
}

/** One GET, without following a redirect: where it goes is returned instead. */
function request(url: string, timeoutMs: number): Promise<{ body: Buffer; type: string } | { redirect: string }> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (err: Error | null, value?: { body: Buffer; type: string } | { redirect: string }): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err) reject(err)
      else resolve(value!)
    }
    const req = net.request({ url, session: ses(), redirect: 'manual', headers: { 'User-Agent': chromeUserAgent() } })
    const fail = (message: string): void => {
      finish(new Error(message))
      req.abort()
    }
    const timer = setTimeout(() => fail('timeout'), timeoutMs)
    req.on('redirect', (_status, _method, location) => {
      finish(null, { redirect: location })
      req.abort()
    })
    req.on('response', (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) return fail(`HTTP ${res.statusCode}`)
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > MAX_BYTES) fail('too large')
        else chunks.push(chunk)
      })
      res.on('end', () => {
        const type = res.headers['content-type']
        finish(null, { body: Buffer.concat(chunks), type: (Array.isArray(type) ? type[0] : type) ?? '' })
      })
      res.on('error', () => fail('response error'))
    })
    req.on('error', (err) => finish(err))
    req.on('abort', () => finish(new Error('aborted')))
    req.end()
  })
}
