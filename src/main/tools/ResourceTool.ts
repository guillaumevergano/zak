import { BrowserWindow, clipboard, session, type MenuItemConstructorOptions, type Session, type WebContents } from 'electron'
import { t } from '@shared/i18n'
import { RESOURCES_PAGE_URL } from '@shared/ipc'
import {
  hostOfResource,
  IMAGE_MAX_BYTES,
  IMAGE_TYPES,
  kindOf,
  localLink,
  resourceMarkdown,
  resourceUrl,
  type CapturedPage,
  type ResourceSummary,
  type ResourceToast
} from '@shared/resources'
import type { ZakShare } from '../share/ZakShare'
import type { ResourceCopy, ResourcesStore, StoredImage } from '../store/resources'
import type { SettingsStore } from '../store/settings'
import type { BrowserWindowHandle, WindowManager } from '../windows/WindowManager'
import { chromeUserAgent } from '../userAgent'
import { cleanCapture, RESOURCE_WORLD_ID, resourceScript } from './resourceScript'

const TOAST_WIDTH = 344
const TOAST_HEIGHT = 300
/** A frozen page must not hold up the panel. */
const READ_TIMEOUT_MS = 5_000
/** A link's page, read in the background: time to load, then for its scripts to write it. */
const LOAD_TIMEOUT_MS = 15_000
const RENDER_TIMEOUT_MS = 8_000

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const within = <T>(promise: Promise<T>, ms: number): Promise<T | null> => Promise.race([promise.catch(() => null), wait(ms).then(() => null)])

/**
 * « Ressources » (CLAUDE.md §6.8): keeps the page (or a link) with a copy of its content, so that
 * it is still there when the original goes; tags and a note in the panel that follows. The copy is
 * only made on the user's click, never by an agent (mcp/): an agent could otherwise read any page
 * the user is signed in to. Not in private windows. Nothing leaves the computer until « Créer un
 * lien en ligne ».
 */
export class ResourceTool {
  private busy = new Set<string>()

  constructor(
    private readonly settings: SettingsStore,
    private readonly windows: WindowManager,
    private readonly store: ResourcesStore,
    private readonly sharing: ZakShare,
    private readonly isDangerous: (url: string) => boolean
  ) {}

  enabled(): boolean {
    return this.settings.getTools().resources.enabled
  }

  /** The page menu's entry (none when the tool is off, or in a private window). */
  menuItems(handle: BrowserWindowHandle, wc: WebContents): MenuItemConstructorOptions[] {
    if (!this.enabled() || handle.private || !resourceUrl(wc.getURL())) return []
    return [{ label: t('Enregistrer dans les ressources'), click: () => void this.savePage(handle, wc) }]
  }

  /** On a link. */
  linkItems(handle: BrowserWindowHandle, href: string): MenuItemConstructorOptions[] {
    if (!this.enabled() || handle.private || !resourceUrl(href)) return []
    return [{ label: t('Enregistrer le lien dans les ressources'), click: () => void this.saveLink(handle, href) }]
  }

  // ─── Saving ─────────────────────────────────────────────────────────────────────────────────

  async savePage(handle: BrowserWindowHandle, wc: WebContents | null = handle.tabs.getActive() ?? null): Promise<void> {
    const url = wc && !wc.isDestroyed() ? resourceUrl(wc.getURL()) : null
    if (!wc || !url) {
      if (this.enabled()) this.toast(handle, { mode: 'error', message: t('Ouvre un site pour l’enregistrer dans tes ressources.') })
      return
    }
    const title = wc.getTitle()
    await this.save(handle, url, title, () => this.read(wc, url), wc.session)
  }

  async saveLink(handle: BrowserWindowHandle, href: string): Promise<void> {
    const url = resourceUrl(href)
    if (!url) return
    await this.save(handle, url, url, () => this.readLink(url), this.readerSession())
  }

  private async save(handle: BrowserWindowHandle, url: string, title: string, read: () => Promise<CapturedPage | null>, ses: Session): Promise<void> {
    if (!this.enabled() || this.busy.has(url)) return
    if (handle.private) {
      this.toast(handle, { mode: 'error', message: t('Les ressources ne s’enregistrent pas en navigation privée.') })
      return
    }
    const existing = this.store.byUrl(url)
    // Its copy stays as it is: the page may have lost what was kept (« Refaire la copie » replaces it).
    if (existing?.captured) {
      this.saved(handle, existing, true, [])
      return
    }
    this.busy.add(url)
    this.toast(handle, { mode: 'saving', host: hostOfResource(url) })
    try {
      const page = await read()
      const copy = page && (await this.withPictures(page, ses))
      const resource = existing ?? this.store.byUrl(url) ?? this.store.add({ url, title: copy?.title || title })
      if (copy) this.store.setCopy(resource.id, { ...copy, title: (existing && existing.title !== url && existing.title) || copy.title || resource.title })
      this.saved(handle, this.store.byUrl(url)!, false, page?.topics ?? [])
    } catch (err) {
      console.error('[resources] save', err)
      this.toast(handle, { mode: 'error', message: t('Impossible d’enregistrer cette page.') })
    } finally {
      this.busy.delete(url)
    }
  }

  /** « Refaire la copie »: read again from the site; what is kept stays when there is nothing to read. */
  async refresh(id: string): Promise<void> {
    const resource = this.store.get(id)
    // Online, its Markdown shows the online pictures: both copies must stay the same.
    if (!resource || resource.shareLink) return
    const page = await this.readLink(resource.url)
    // Read without cookies: a sign-in wall, or an error page, must not replace what was kept.
    if (!page?.content || page.content.length * 3 < resource.content.length) throw new Error(t('Impossible de relire cette page. Ta copie est gardée telle quelle.'))
    const copy = await this.withPictures(page, this.readerSession())
    this.store.setCopy(id, { ...copy, title: resource.title === resource.url ? copy.title || resource.title : resource.title, author: copy.author || resource.author })
  }

  private async read(wc: WebContents, url: string): Promise<CapturedPage | null> {
    const raw = await within(wc.executeJavaScriptInIsolatedWorld(RESOURCE_WORLD_ID, [{ code: resourceScript(kindOf(url)) }]), READ_TIMEOUT_MS)
    // Gone elsewhere meanwhile: what was read isn't this page's.
    return !wc.isDestroyed() && resourceUrl(wc.getURL()) === url ? cleanCapture(raw) : null
  }

  /**
   * A link's page, in a window never shown and a session of its own: no cookies (what anyone can
   * see), no permissions, no downloads, no new windows.
   */
  private async readLink(url: string): Promise<CapturedPage | null> {
    if (this.isDangerous(url)) return null
    const win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 1600,
      skipTaskbar: true,
      webPreferences: { session: this.readerSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
    })
    const wc = win.webContents
    wc.setAudioMuted(true)
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-prevent-unload', (e) => e.preventDefault())
    const guard = (e: { preventDefault: () => void }, to: string): void => {
      if (!/^https?:/.test(to) || this.isDangerous(to)) e.preventDefault()
    }
    wc.on('will-navigate', (e) => guard(e, e.url))
    wc.on('will-redirect', (e) => guard(e, e.url))
    try {
      await within(wc.loadURL(url, { userAgent: chromeUserAgent() }), LOAD_TIMEOUT_MS)
      const kind = kindOf(url)
      let last: CapturedPage | null = null
      const until = Date.now() + RENDER_TIMEOUT_MS
      // Written by its scripts, little by little: read until it no longer grows.
      while (!win.isDestroyed() && Date.now() < until) {
        const page = cleanCapture(await within(wc.executeJavaScriptInIsolatedWorld(RESOURCE_WORLD_ID, [{ code: resourceScript(kind) }]), READ_TIMEOUT_MS))
        if (page?.content && last && page.content.length <= last.content.length) return page
        last = page?.content ? page : last
        await wait(500)
      }
      return last
    } finally {
      if (!win.isDestroyed()) win.destroy()
    }
  }

  private ses: Session | null = null

  private readerSession(): Session {
    if (this.ses) return this.ses
    const ses = session.fromPartition('zak-resources')
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
    ses.setPermissionCheckHandler(() => false)
    ses.on('will-download', (e) => e.preventDefault())
    this.ses = ses
    return ses
  }

  /** The pictures kept with the copy; one that can't be fetched stays a link to the site's. */
  private async withPictures(page: CapturedPage, ses: Session): Promise<ResourceCopy> {
    const fetched = await Promise.all(page.images.map((src, n) => fetchPicture(ses, src, n)))
    const content = page.content.replace(/!\[([^\]\n]*)\]\(zak-image:(\d+)\)/g, (all, alt: string, n: string) => {
      if (fetched[Number(n)]) return all
      const src = page.images[Number(n)]
      return src ? `[${alt || 'image'}](${src})` : alt
    })
    return { title: page.title, author: page.author, content, images: fetched.filter((image): image is StoredImage => image !== null) }
  }

  // ─── Panel, page ────────────────────────────────────────────────────────────────────────────

  private saved(handle: BrowserWindowHandle, resource: ResourceSummary, existing: boolean, topics: string[]): void {
    this.toast(handle, { mode: 'saved', resource, existing, tags: this.store.tags().map((tag) => tag.name).slice(0, 30), topics })
  }

  private toast(handle: BrowserWindowHandle, toast: ResourceToast): void {
    if (handle.window.isDestroyed()) return
    const active = handle.tabs.getActive()
    const page = active ? handle.tabs.pageBounds(active.id) : null
    if (!page) return
    const height = toast.mode === 'saved' ? TOAST_HEIGHT : toast.mode === 'saving' ? 52 : 90
    const frame = { x: page.x + page.width - TOAST_WIDTH - 12, y: page.y + page.height - height - 12, width: TOAST_WIDTH, height }
    void handle.overlay.open({ kind: 'resource-toast', frame, toast })
  }

  /** zak://resources in the window; `id`: this resource. */
  openPage(handle: BrowserWindowHandle, id?: string): void {
    const wc = handle.tabs.getActive()
    handle.tabs.create(id ? localLink(id) : RESOURCES_PAGE_URL, { index: wc ? handle.tabs.indexOf(wc.id) + 1 : undefined })
  }

  // ─── Links, Markdown ────────────────────────────────────────────────────────────────────────

  copy(id: string, what: 'link' | 'url' | 'markdown'): void {
    const resource = this.store.get(id)
    if (!resource) return
    clipboard.writeText(what === 'markdown' ? resourceMarkdown(resource) : what === 'url' ? resource.url : (resource.shareLink ?? localLink(id)))
  }

  /** Online at hellozak.com/r/…, for whoever has the link: the copy, without the note nor the tags. The link is copied. */
  async share(id: string): Promise<void> {
    const resource = this.store.get(id)
    if (!resource) return
    if (!resource.shareLink) {
      const shared = await this.sharing.shareResource(
        { title: resource.title, url: resource.url, kind: resource.kind, author: resource.author, markdown: resource.content },
        this.store.images(id)
      )
      this.store.setShared(id, shared.id, shared.url)
    }
    this.copy(id, 'link')
  }

  /** No longer online: deleted from hellozak.com. */
  async unshare(id: string): Promise<void> {
    const shareId = this.store.shareId(id)
    if (!shareId) return
    await this.sharing.removeResource(shareId)
    this.store.setShared(id, null, null)
  }

  /** Deleted, and no longer online (when that fails, it stays: the link would live on, out of reach). */
  async remove(id: string): Promise<void> {
    await this.unshare(id)
    this.store.remove(id)
  }
}

async function fetchPicture(ses: Session, src: string, n: number): Promise<StoredImage | null> {
  try {
    const res = await ses.fetch(src, { signal: AbortSignal.timeout(8_000) })
    const mime = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
    if (!res.ok || !(IMAGE_TYPES as readonly string[]).includes(mime) || Number(res.headers.get('content-length') ?? 0) > IMAGE_MAX_BYTES) return null
    const data = Buffer.from(await res.arrayBuffer())
    return data.length > 0 && data.length <= IMAGE_MAX_BYTES ? { n, src, mime, data } : null
  } catch {
    return null
  }
}
