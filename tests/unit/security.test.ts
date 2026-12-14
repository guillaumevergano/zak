import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({}))
const { isAllowedWindowOpenUrl } = await import('../../src/main/tabs/navigationGuards')
const { isBlockedIp, isLocalHost, isSafeIconFetchUrl, needsDnsCheck, resolvedAddressesAllowed } = await import('../../src/main/sidebar/iconUrl')
const { mcpFavoriteUrl, mcpTabUrl } = await import('../../src/main/mcp/urls')
const { isInternalApiCall, safeDecodePath } = await import('../../src/main/internal/InternalProtocol')
const { isChromeUiUrl } = await import('../../src/main/windows/chromeGuards')
const { parseLoginsCsv, toLoginsCsv } = await import('../../src/main/passwords/csv')

describe('window.open from a page', () => {
  it('lets web pages open web pages, blank windows and mail / phone links', () => {
    for (const url of ['https://accounts.google.com/o/oauth2', 'http://example.com/', 'about:blank', '', 'about:blank#x', 'blob:https://site.test/1b2c', 'mailto:a@b.test', 'tel:+33100000000']) {
      expect(isAllowedWindowOpenUrl(url, false), url).toBe(true)
    }
  })

  it('never opens local files, scripts, inline documents or extension pages', () => {
    for (const url of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'chrome-extension://abc/popup.html',
      'chrome://settings',
      'devtools://devtools/bundled/inspector.html',
      'view-source:https://site.test',
      'blob:null/1b2c',
      'blob:file:///x',
      'ftp://site.test/',
      'not a url'
    ]) {
      expect(isAllowedWindowOpenUrl(url, false), url).toBe(false)
      expect(isAllowedWindowOpenUrl(url, true), url).toBe(false)
    }
  })

  it('lets an extension open its own pages, never a web page or another extension', () => {
    const own = 'chrome-extension://abcdefghijklmnop/popup.html'
    expect(isAllowedWindowOpenUrl('chrome-extension://abcdefghijklmnop/options.html', false, own)).toBe(true)
    expect(isAllowedWindowOpenUrl('chrome-extension://ABCDEFGHIJKLMNOP/options.html', false, own)).toBe(true)
    expect(isAllowedWindowOpenUrl('chrome-extension://abcdefghijklmnop/options.html', false, 'https://site.test/')).toBe(false)
    expect(isAllowedWindowOpenUrl('chrome-extension://abcdefghijklmnop/options.html', false)).toBe(false)
    expect(isAllowedWindowOpenUrl('chrome-extension://otherextensionid/options.html', false, own)).toBe(false)
    expect(isAllowedWindowOpenUrl('chrome-extension:///options.html', false, 'chrome-extension:///x')).toBe(false)
    // Still no file:, javascript: or internal page from an extension.
    expect(isAllowedWindowOpenUrl('file:///etc/passwd', false, own)).toBe(false)
    expect(isAllowedWindowOpenUrl('zak://settings/', false, own)).toBe(false)
  })

  it('opens internal pages from internal pages only', () => {
    expect(isAllowedWindowOpenUrl('zak://settings/', false)).toBe(false)
    expect(isAllowedWindowOpenUrl('ZAK://passwords/', false)).toBe(false)
    expect(isAllowedWindowOpenUrl('zak://settings/', true)).toBe(true)
  })
})

describe('fetching a site’s icon', () => {
  it('fetches web addresses only', () => {
    expect(isSafeIconFetchUrl('https://site.test/icon.png')).toBe(true)
    expect(isSafeIconFetchUrl('http://site.test/favicon.ico')).toBe(true)
    for (const url of ['file:///etc/passwd', 'data:image/png;base64,AAAA', 'ftp://site.test/x.png', 'javascript:1', 'zak://settings/', 'nonsense']) {
      expect(isSafeIconFetchUrl(url, 'https://site.test/'), url).toBe(false)
    }
  })

  it('never lets a public site reach this computer, the local network or a metadata service', () => {
    const page = 'https://evil.test/'
    for (const url of [
      'http://127.0.0.1:8080/',
      'http://127.1/', // written as 127.0.0.1 by the URL parser
      'http://2130706433/', // 127.0.0.1 in decimal
      'http://0x7f000001/',
      'http://0.0.0.0/',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/',
      'http://172.16.5.4/',
      'http://172.31.255.255/',
      'http://192.168.1.1/',
      'http://100.64.0.1/',
      'http://[::1]/',
      'http://[::]/',
      'http://[::ffff:127.0.0.1]/',
      'http://[::ffff:a9fe:a9fe]/', // 169.254.169.254
      'http://[fd00::1]/',
      'http://[fe80::1]/',
      'http://localhost:3000/',
      'http://LOCALHOST./',
      'http://app.localhost/',
      'http://printer.local/',
      'http://metadata.google.internal/',
      'http://router/'
    ]) {
      expect(isSafeIconFetchUrl(url, page), url).toBe(false)
      expect(isSafeIconFetchUrl(url), url).toBe(false)
    }
    // Public addresses that only look close.
    for (const url of ['http://172.32.0.1/', 'http://192.169.0.1/', 'http://8.8.8.8/', 'http://[2001:4860:4860::8888]/', 'https://local.example.com/', 'https://localhost.example.com/']) {
      expect(isSafeIconFetchUrl(url, page), url).toBe(true)
    }
  })

  it('blocks IPv4 hidden in IPv6 (compatible, NAT64, 6to4) when it is local', () => {
    for (const url of ['http://[::127.0.0.1]/', 'http://[::7f00:1]/', 'http://[64:ff9b::127.0.0.1]/', 'http://[64:ff9b::a9fe:a9fe]/', 'http://[64:ff9b:1::8.8.8.8]/', 'http://[2002:c0a8:101::1]/']) {
      expect(isSafeIconFetchUrl(url, 'https://evil.test/'), url).toBe(false)
    }
    for (const ip of ['::127.0.0.1', '64:ff9b::127.0.0.1', '64:ff9b::10.0.0.1', '::ffff:192.168.1.1', '127.0.0.1', '::1', 'fe80::1%en0', 'not-an-ip']) {
      expect(isBlockedIp(ip), ip).toBe(true)
    }
    // The public IPv4 a DNS64 network gives for a public site.
    for (const ip of ['64:ff9b::8.8.8.8', '[2606:4700::1111]', '8.8.8.8', '2002:0808:0808::1']) {
      expect(isBlockedIp(ip), ip).toBe(false)
    }
  })

  it('checks what a name resolves to (DNS rebinding), except the local site chosen itself', () => {
    expect(needsDnsCheck('https://evil.test/icon.png', 'https://evil.test/')).toBe(true)
    expect(needsDnsCheck('https://cdn.site.test/icon.png', 'https://site.test/')).toBe(true)
    expect(needsDnsCheck('http://127.0.0.1:5173/icon.png', 'http://127.0.0.1:5173/')).toBe(false)
    expect(needsDnsCheck('http://[2606:4700::1111]/icon.png', 'https://site.test/')).toBe(false)
    expect(needsDnsCheck('http://localhost:3000/favicon.ico', 'http://localhost:3000/app')).toBe(false)
    expect(resolvedAddressesAllowed(['93.184.216.34', '2606:2800:220:1::1'])).toBe(true)
    expect(resolvedAddressesAllowed(['93.184.216.34', '127.0.0.1'])).toBe(false)
    expect(resolvedAddressesAllowed(['::ffff:10.0.0.1'])).toBe(false)
    expect(resolvedAddressesAllowed([])).toBe(false)
  })

  it('still fetches the icon of a site served on this computer, from that host only', () => {
    expect(isSafeIconFetchUrl('http://127.0.0.1:5173/icon.png', 'http://127.0.0.1:5173/')).toBe(true)
    expect(isSafeIconFetchUrl('http://localhost:3000/favicon.ico', 'http://localhost:3000/app')).toBe(true)
    // Another local host than the page's: no.
    expect(isSafeIconFetchUrl('http://169.254.169.254/', 'http://127.0.0.1:5173/')).toBe(false)
    expect(isSafeIconFetchUrl('http://localhost:3000/', 'http://192.168.1.10/')).toBe(false)
    expect(isSafeIconFetchUrl('file:///etc/passwd', 'http://localhost/')).toBe(false)
  })

  it('knows local hostnames', () => {
    expect(isLocalHost('localhost')).toBe(true)
    expect(isLocalHost('example.com')).toBe(false)
    expect(isLocalHost('[2001:db8::1]')).toBe(false)
  })
})

describe('MCP addresses', () => {
  it('opens web pages and searches in tabs', () => {
    expect(mcpTabUrl('https://site.test/a', 'google')).toBe('https://site.test/a')
    expect(mcpTabUrl('example.com', 'google')).toBe('https://example.com')
    expect(mcpTabUrl('localhost:3000', 'google')).toBe('http://localhost:3000')
    expect(mcpTabUrl('how to bake bread', 'duckduckgo')).toMatch(/^https:\/\/duckduckgo\.com\/\?q=how/)
    expect(mcpTabUrl('', 'google')).toBe('zak://newtab/')
  })

  it('refuses scripts, local files and inline documents', () => {
    for (const url of ['javascript:alert(1)', ' JAVASCRIPT:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', 'vbscript:msgbox', 'zak://passwords/', 'chrome-extension://abc/x.html', 'about:blank']) {
      expect(() => mcpTabUrl(url, 'google'), url).toThrow(/http\(s\)/)
      expect(() => mcpFavoriteUrl(url), url).toThrow(/http\(s\)/)
    }
  })

  it('adds web favorites, https by default', () => {
    expect(mcpFavoriteUrl('example.com')).toBe('https://example.com')
    expect(mcpFavoriteUrl('http://site.test/x')).toBe('http://site.test/x')
    expect(mcpFavoriteUrl('localhost:3000')).toBe('https://localhost:3000')
    expect(() => mcpFavoriteUrl('ftp://site.test/')).toThrow()
  })
})

describe('internal pages', () => {
  const headers = (h: Record<string, string>): Headers => new Headers(h)

  it('answer their own page only', () => {
    expect(isInternalApiCall('settings', 'POST', headers({ 'x-zak-internal': '1' }))).toBe(true)
    expect(isInternalApiCall('settings', 'POST', headers({ 'x-zak-internal': '1', Origin: 'zak://settings' }))).toBe(true)
    expect(isInternalApiCall('settings', 'POST', headers({ 'x-zak-internal': '1', Origin: 'zak://settings/' }))).toBe(true)
    expect(isInternalApiCall('settings', 'POST', headers({ 'x-zak-internal': '1', Origin: 'zak://history' }))).toBe(false)
    expect(isInternalApiCall('settings', 'POST', headers({ 'x-zak-internal': '1', Origin: 'https://evil.test' }))).toBe(false)
    expect(isInternalApiCall('settings', 'POST', headers({ 'x-zak-internal': '1', Origin: 'null' }))).toBe(false)
    expect(isInternalApiCall('settings', 'POST', headers({ Origin: 'zak://settings' }))).toBe(false)
    expect(isInternalApiCall('settings', 'GET', headers({ 'x-zak-internal': '1' }))).toBe(false)
  })

  it('answer a malformed address instead of throwing', () => {
    expect(safeDecodePath('/a%20b.js')).toBe('/a b.js')
    expect(safeDecodePath('/%E0%A4%A')).toBeNull()
    expect(safeDecodePath('/%')).toBeNull()
  })
})

describe('Zak’s own interface', () => {
  const index = '/Applications/Zak.app/Contents/Resources/app.asar/out/renderer/index.html'
  it('stays on its page', () => {
    expect(isChromeUiUrl(`file://${index}?private=1`, index)).toBe(true)
    expect(isChromeUiUrl(`file://${index}#overlay`, index)).toBe(true)
    expect(isChromeUiUrl('file:///etc/passwd', index)).toBe(false)
    expect(isChromeUiUrl('https://evil.test/', index)).toBe(false)
    expect(isChromeUiUrl('http://localhost:5173/#overlay', index, 'http://localhost:5173')).toBe(true)
    expect(isChromeUiUrl('http://localhost:5174/', index, 'http://localhost:5173')).toBe(false)
    expect(isChromeUiUrl('https://evil.test/', index, 'http://localhost:5173')).toBe(false)
  })
})

describe('passwords export', () => {
  // Not neutralized against spreadsheet formulas on purpose: the file is meant for other password
  // managers, and a prefixed « ' » would change the password they import.
  it('keeps credentials that start like a formula exactly as they are', () => {
    const logins = [{ origin: 'https://site.test', username: '@ana', password: '=1+2' }, { origin: 'https://other.test', username: '-bob', password: '+cmd|x' }]
    expect(parseLoginsCsv(toLoginsCsv(logins))).toEqual([
      { url: 'https://site.test', username: '@ana', password: '=1+2' },
      { url: 'https://other.test', username: '-bob', password: '+cmd|x' }
    ])
  })
})
