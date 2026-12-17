import { createHash } from 'node:crypto'
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, net, webContents, type Session, type WebContents } from 'electron'
import type { ElectronBlocker } from '@ghostery/adblocker-electron'
import { parse } from 'tldts-experimental'

/**
 * Built-in ad/tracker blocker (EasyList, EasyPrivacy, uBO lists) on top of the Ghostery engine.
 *
 * Why not an extension: Electron does not enforce `declarativeNetRequest` (uBO Lite and every MV3
 * blocker load but block nothing), and MV2 background pages don't receive the
 * electron-chrome-extensions APIs (classic uBO crashes). See docs/EXTENSIONS.md.
 *
 * - Network: `session.webRequest.onBeforeRequest/onHeadersReceived` on persist:main and private sessions. Electron gives
 *   those precedence over an extension's chrome.webRequest handlers for the same events.
 * - Cosmetic (hiding empty ad slots): Ghostery's own integration needs a page preload, which pages
 *   must not get (CLAUDE.md §3). Instead main reads the page's classes/ids from an isolated world
 *   and inserts the matching hide rules with `webContents.insertCSS`. Scriptlets are not injected.
 */
let blockerReady: Promise<void> | null = null
let loadedBlocker: ElectronBlocker | null = null
/** Sessions the blocker is attached to (main + open private windows). Weak: closed sessions drop out. */
const blockedSessions = new WeakSet<Session>()
const cosmeticInjectors = new WeakMap<WebContents, CosmeticInjector>()

/** Attaches the blocker to a session. The engine is built (or read from cache) once, then shared. */
export function enableAdBlocker(session: Session, guard?: RequestGuard): Promise<void> {
  if (!blockedSessions.has(session)) {
    // A session has a single onBeforeRequest listener. The phishing guard must run from
    // the first request, including while the filter lists are loading or unavailable.
    session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, cb) => {
      if (guard?.(details)) cb({ cancel: true })
      else if (loadedBlocker) loadedBlocker.onBeforeRequest(details, cb)
      else cb({})
    })
    session.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (details, cb) => {
      if (loadedBlocker) loadedBlocker.onHeadersReceived(details, cb)
      else cb({})
    })
    blockedSessions.add(session)
  }

  if (!blockerReady) {
    app.on('web-contents-created', (_e, wc) => {
      if (!blockedSessions.has(wc.session)) return
      const injector = new CosmeticInjector(wc)
      cosmeticInjectors.set(wc, injector)
      injector.attach()
    })
    blockerReady = loadBlocker()
  }
  return blockerReady
}

/** Cancels a request before the blocker sees it when it returns true. */
export type RequestGuard = (details: { url: string; resourceType: string }) => boolean

const MAX_CACHE_AGE = 7 * 86_400_000

async function loadBlocker(): Promise<void> {
  try {
    const { ElectronBlocker, adsAndTrackingLists } = await import('@ghostery/adblocker-electron')
    const lists = [
      ...adsAndTrackingLists,
      'https://easylist-downloads.adblockplus.org/liste_fr.txt',
      'https://filters.adtidy.org/extension/ublock/filters/16.txt' // AdGuard Français
    ]
    // Key the cache on the list URLs so a configuration change rebuilds it.
    const hash = createHash('sha1').update(lists.join('\n')).digest('hex').slice(0, 8)
    const path = join(app.getPath('userData'), `adblock-engine-${hash}.bin`)
    try {
      const [buffer, info] = await Promise.all([readFile(path), stat(path)])
      publishBlocker(ElectronBlocker.deserialize(buffer))
      if (Date.now() - info.mtimeMs > MAX_CACHE_AGE) {
        void downloadBlocker(ElectronBlocker, lists, path).catch(logFilterError)
      }
      return
    } catch {
      // Missing or incompatible cache: rebuild from the lists.
    }

    await downloadBlocker(ElectronBlocker, lists, path)
  } catch (err) {
    logFilterError(err)
  }
}

function logFilterError(err: unknown): void {
  console.warn('[adblock] could not update filters:', err)
}

async function downloadBlocker(engine: typeof ElectronBlocker, lists: string[], path: string): Promise<void> {
  const blocker = await engine.fromLists(async (url) => {
    // Chromium's network, not Node's fetch: at startup, with these large lists, Node's could throw
    // outside any promise (undici's « assert(!this.paused) »), and the error box froze Zak.
    const response = await net.fetch(url, { credentials: 'omit' })
    if (!response.ok) throw new Error(`Filter download returned HTTP ${response.status}: ${url}`)
    return response
  }, lists, { loadCosmeticFilters: true })
  publishBlocker(blocker)
  const temp = `${path}.${process.pid}.tmp`
  try {
    await writeFile(temp, blocker.serialize())
    await rename(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}

function publishBlocker(blocker: ElectronBlocker): void {
  loadedBlocker = blocker
  // Pages may already be visible by the time the engine is ready.
  for (const wc of webContents.getAllWebContents()) void cosmeticInjectors.get(wc)?.inject()
}

/** Isolated world used to read the DOM without exposing anything to page scripts. */
const ISOLATED_WORLD_ID = 1999

const COLLECT_DOM = `(() => {
  const classes = new Set(), ids = new Set(), hrefs = new Set()
  for (const el of document.querySelectorAll('[id],[class],a[href]')) {
    if (el.id) ids.add(el.id)
    for (const c of el.classList) classes.add(c)
    if (el.tagName === 'A') { const h = el.getAttribute('href'); if (h) hrefs.add(h) }
  }
  return { classes: [...classes].slice(0, 10000), ids: [...ids].slice(0, 10000), hrefs: [...hrefs].slice(0, 2000) }
})()`

interface DomInfo {
  classes: string[]
  ids: string[]
  hrefs: string[]
}

class CosmeticInjector {
  private cssKey: string | null = null
  private lateTimer: NodeJS.Timeout | null = null
  private revision = 0

  constructor(private readonly wc: WebContents) {}

  attach(): void {
    const wc = this.wc
    wc.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) {
        this.cssKey = null // CSS is dropped on navigation.
        this.revision++
      }
    })
    wc.on('dom-ready', () => void this.inject())
    wc.on('did-stop-loading', () => {
      void this.inject()
      // Ad slots are often created by scripts after load.
      if (this.lateTimer) clearTimeout(this.lateTimer)
      this.lateTimer = setTimeout(() => void this.inject(), 2500)
    })
    wc.on('did-navigate-in-page', (_e, _url, isMainFrame) => {
      if (isMainFrame) void this.inject()
    })
    wc.once('destroyed', () => {
      if (this.lateTimer) clearTimeout(this.lateTimer)
    })
  }

  async inject(): Promise<void> {
    const wc = this.wc
    if (!loadedBlocker || wc.isDestroyed()) return
    const url = wc.getURL()
    if (!/^https?:/.test(url)) return
    const revision = ++this.revision
    const { hostname, domain } = parse(url)

    let dom: DomInfo | undefined
    try {
      dom = await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD_ID, [{ code: COLLECT_DOM }])
    } catch {
      // Page navigated away or not scriptable: hostname rules are still applied.
    }
    if (wc.isDestroyed() || revision !== this.revision || wc.getURL() !== url) return

    const { active, styles } = loadedBlocker.getCosmeticsFilters({
      url,
      hostname: hostname ?? '',
      domain: domain ?? '',
      classes: dom?.classes,
      ids: dom?.ids,
      hrefs: dom?.hrefs,
      getBaseRules: true,
      getRulesFromHostname: true,
      getRulesFromDOM: dom !== undefined,
      getInjectionRules: false,
      getExtendedRules: false
    })
    try {
      const key = active && styles ? await wc.insertCSS(styles, { cssOrigin: 'user' }) : null
      if (wc.isDestroyed()) return
      if (revision !== this.revision) {
        if (key) await wc.removeInsertedCSS(key)
        return
      }
      const previous = this.cssKey
      this.cssKey = key
      if (previous) await wc.removeInsertedCSS(previous)
    } catch {
      /* destroyed or navigated meanwhile */
    }
  }
}
