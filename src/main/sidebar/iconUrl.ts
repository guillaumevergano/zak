/**
 * Which addresses Zak may fetch a site's icon from (siteIcon.ts). The page, its <link rel=icon>
 * and every redirect come from the site: without this, a public page could make Zak (outside the
 * browser's own protections) read a file, the local network, or a cloud metadata service.
 */

/** Hostnames that only mean something on this computer or its network. */
const LOCAL_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa']

function ipv4Parts(host: string): number[] | null {
  const parts = host.split('.')
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p))) return null
  const nums = parts.map(Number)
  return nums.every((n) => n <= 255) ? nums : null
}

function isPrivateIpv4([a, b]: number[]): boolean {
  return (
    a === 0 || // "this network"
    a === 10 ||
    a === 127 || // loopback
    (a === 100 && b! >= 64 && b! <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, cloud metadata (169.254.169.254)
    (a === 172 && b! >= 16 && b! <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    a! >= 224 // multicast, reserved, broadcast
  )
}

/**
 * The 8 groups of an IPv6 address (with or without brackets, `::` and a trailing dotted IPv4
 * allowed), or null when it isn't one.
 */
function ipv6Groups(raw: string): number[] | null {
  let ip = raw.replace(/^\[|\]$/g, '').toLowerCase()
  const zone = ip.indexOf('%')
  if (zone !== -1) ip = ip.slice(0, zone)
  if (!ip.includes(':')) return null
  // A trailing dotted IPv4 (::ffff:127.0.0.1, 64:ff9b::10.0.0.1): two groups.
  const dotted = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip)
  if (dotted) {
    const v4 = ipv4Parts(dotted[2]!)
    if (!v4) return null
    ip = `${dotted[1]}${((v4[0]! << 8) | v4[1]!).toString(16)}:${((v4[2]! << 8) | v4[3]!).toString(16)}`
  }
  const halves = ip.split('::')
  if (halves.length > 2) return null
  const parse = (part: string): number[] | null => {
    if (part === '') return []
    const groups = part.split(':')
    if (groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null
    return groups.map((g) => parseInt(g, 16))
  }
  const head = parse(halves[0]!)
  const tail = halves.length === 2 ? parse(halves[1]!) : []
  if (!head || !tail) return null
  if (halves.length === 1) return head.length === 8 ? head : null
  const missing = 8 - head.length - tail.length
  return missing >= 1 ? [...head, ...new Array<number>(missing).fill(0), ...tail] : null
}

/** The IPv4 held by the last two groups. */
const embeddedIpv4 = (g: number[]): number[] => [g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255]

function isPrivateIpv6(g: number[]): boolean {
  const [first, second] = g
  const zeros = (n: number): boolean => g.slice(0, n).every((x) => x === 0)
  if (zeros(8)) return true // ::
  if (zeros(7) && g[7] === 1) return true // ::1
  // IPv4-mapped (::ffff:a.b.c.d): the IPv4 decides.
  if (zeros(5) && g[5] === 0xffff) return isPrivateIpv4(embeddedIpv4(g))
  // IPv4-compatible (::a.b.c.d, deprecated: nothing public uses it), and ::ffff:0:a.b.c.d.
  if (zeros(6) || (zeros(4) && g[4] === 0xffff && g[5] === 0)) return true
  // NAT64: the well-known prefix 64:ff9b::/96 reaches the IPv4 it holds (DNS64 networks give it
  // for public sites); the local-use one, 64:ff9b:1::/48, only the local network.
  if (first === 0x64 && second === 0xff9b) {
    if (g[2] === 1) return true
    return g.slice(2, 6).every((x) => x === 0) ? isPrivateIpv4(embeddedIpv4(g)) : true
  }
  // 6to4 (2002:aabb:ccdd::): the IPv4 in groups 2-3.
  if (first === 0x2002) return isPrivateIpv4([g[1]! >> 8, g[1]! & 255, g[2]! >> 8, g[2]! & 255])
  return (
    (first! & 0xfe00) === 0xfc00 || // unique local fc00::/7
    (first! & 0xffc0) === 0xfe80 || // link-local fe80::/10
    (first! & 0xffc0) === 0xfec0 || // site-local (deprecated)
    (first! & 0xff00) === 0xff00 // multicast
  )
}

/**
 * Is this IP address (v4, or v6 with or without brackets: what a URL or a DNS answer gives) on
 * this computer or a private network? Anything that isn't an IP address is blocked.
 */
export function isBlockedIp(ip: string): boolean {
  const v4 = ipv4Parts(ip.trim())
  if (v4) return isPrivateIpv4(v4)
  const v6 = ipv6Groups(ip.trim())
  return v6 ? isPrivateIpv6(v6) : true
}

const isIpLiteral = (host: string): boolean => ipv4Parts(host) !== null || host.startsWith('[') || host.includes(':')

/** Is this hostname (as `URL.hostname` gives it) on this computer or the local network? */
export function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (host.startsWith('[')) return isBlockedIp(host)
  const v4 = ipv4Parts(host)
  if (v4) return isPrivateIpv4(v4)
  if (host === 'localhost' || LOCAL_SUFFIXES.some((s) => host.endsWith(s))) return true
  // A single label (http://router/): an intranet name, never a public site.
  return !host.includes('.')
}

/**
 * May Zak fetch `rawUrl` for a site's icon? http(s) only, and never a local or private address —
 * unless `pageUrl` (the favorite's own page, chosen by the user) is on that very host, so a site
 * served on this computer still gets its icon.
 */
export function isSafeIconFetchUrl(rawUrl: string, pageUrl?: string): boolean {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  if (!isLocalHost(url.hostname)) return true
  if (!pageUrl) return false
  try {
    const page = new URL(pageUrl)
    return (page.protocol === 'http:' || page.protocol === 'https:') && page.hostname === url.hostname
  } catch {
    return false
  }
}

/**
 * Must `rawUrl`'s hostname be resolved, and every address it gives checked (isBlockedIp), before
 * fetching it? Yes for any name: a public name can point at this computer or the local network
 * (DNS rebinding). No for an IP address (checked as such) and for the local site the user chose
 * itself (`pageUrl` on that very local host).
 */
export function needsDnsCheck(rawUrl: string, pageUrl?: string): boolean {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return true
  }
  const host = url.hostname.toLowerCase()
  if (isIpLiteral(host)) return false
  if (pageUrl && isLocalHost(host)) {
    try {
      return new URL(pageUrl).hostname.toLowerCase() !== host
    } catch {
      return true
    }
  }
  return true
}

/** The addresses a name resolved to are all public (none: no). */
export const resolvedAddressesAllowed = (addresses: string[]): boolean => addresses.length > 0 && addresses.every((a) => !isBlockedIp(a))
