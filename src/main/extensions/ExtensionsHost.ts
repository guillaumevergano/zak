import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { t } from '@shared/i18n'
import { basename, dirname, join } from 'node:path'
import { app, session, webContents, type Session } from 'electron'
import { ElectronChromeExtensions } from 'electron-chrome-extensions'
import { installChromeWebStore, uninstallExtension } from 'electron-chrome-web-store'
import type { ExtensionInfo, OwnExtensionRequest } from '@shared/types'
import { EXTENSIONS_PAGE_URL, EXTENSIONS_SETTINGS_URL, SETTINGS_PAGE_URL } from '@shared/ipc'
import type { SettingsStore } from '../store/settings'
import type { WindowManager } from '../windows/WindowManager'
import { ExtensionWorkerBridge } from './ExtensionWorkerBridge'
import { iconDataUrl, localize, optionsPage, readMessages, type Manifest } from './manifest'
import { accessApis, accessSites, extensionAccess, extensionSlug, newAccess, scaffold, type AccessManifest } from './access'

/** A line of an extension's console (service worker, popup, content script). */
export interface ExtensionLog {
  at: string
  level: 'debug' | 'info' | 'warning' | 'error'
  message: string
  /** File and line inside the extension. */
  source: string
}

/** A home-made extension, as the MCP tools describe it. */
export interface OwnExtension {
  folder: string
  path: string
  name: string
  version: string
  /** loaded: running · waiting: the user must allow it in Zak · off: switched off · error: didn't load · new: never loaded. */
  state: 'loaded' | 'waiting' | 'off' | 'error' | 'new'
  id: string | null
  error: string | null
  logs: number
}

export type LoadOutcome = { state: 'loaded'; id: string } | { state: 'refused' } | { state: 'waiting' }

const LOG_LEVELS = ['debug', 'info', 'warning', 'error'] as const
const MAX_LOGS = 200
const FOLDER_NAME = /^[a-z0-9][a-z0-9-]{0,47}$/

const WEB_STORE_URL = 'https://chromewebstore.google.com/category/extensions'

/**
 * Chrome extensions on the `persist:main` session (CLAUDE.md §6.5):
 * - electron-chrome-extensions: chrome.tabs / windows / action / contextMenus…, backed by our TabManager.
 * - electron-chrome-web-store: "Ajouter à Chrome" on chromewebstore.google.com + auto-update.
 */
export class ExtensionsHost {
  private extensions: ElectronChromeExtensions | null = null
  /**
   * Extensions switched off on zak://extensions: id → install path. Electron has no "disabled"
   * state, so they are unloaded from the session and loaded again when switched back on.
   */
  private readonly disabled = new Map<string, string>()
  private readonly extensionsPath = join(app.getPath('userData'), 'Extensions')

  constructor(
    private readonly browsingSession: Session,
    private readonly windows: WindowManager,
    private readonly settings: SettingsStore
  ) {}

  async init(): Promise<void> {
    const { windows } = this
    // The library marks every tab it is told about as the active one, and asks us to show it:
    // a tab opened in the background (⌘-click) must stay there.
    let adding: Electron.WebContents | null = null
    /** A tab moving to another window (dragged out of its strip), being re-filed by the library. */
    let moving: Electron.WebContents | null = null

    this.extensions = new ElectronChromeExtensions({
      session: this.browsingSession,
      async createTab(details) {
        const handle = windows.focusedNormal()
        const wc = handle.tabs.create(details.url, { active: details.active !== false })
        return [wc, handle.window]
      },
      selectTab(tab) {
        if (tab === adding) return
        windows.fromTab(tab)?.tabs.activate(tab.id)
      },
      removeTab(tab) {
        // The library forgetting a tab that moved to another window: not a request to close it.
        if (tab === moving) return
        windows.fromTab(tab)?.tabs.close(tab.id)
      },
      async createWindow(details) {
        const urls = details.url === undefined ? [] : Array.isArray(details.url) ? details.url : [details.url]
        return windows.create(urls).window
      },
      removeWindow(window) {
        window.close()
      }
    })

    // Extensions only see tabs of the browsing session: private windows have their own (§6.3).
    const ours = (wc: Electron.WebContents): boolean => !wc.isDestroyed() && wc.session === this.browsingSession
    windows.on('tab-created', (wc, window) => {
      if (!ours(wc)) return
      adding = wc
      try {
        this.extensions?.addTab(wc, window)
      } finally {
        adding = null
      }
      // Extensions are told which tab really is active (the new one only if it was opened in front).
      const active = windows.fromTab(wc)?.tabs.getActive()
      if (active && active !== wc && ours(active)) this.extensions?.selectTab(active)
    })
    windows.on('tab-selected', (wc) => {
      if (ours(wc)) this.extensions?.selectTab(wc)
    })
    windows.on('tab-removed', (wc) => {
      if (ours(wc)) this.extensions?.removeTab(wc)
    })
    // Dragged into a new window: the library keeps one window per tab, tell it the new one.
    windows.on('tab-moved', (wc, window) => {
      if (!ours(wc)) return
      moving = wc
      try {
        this.extensions?.removeTab(wc)
      } finally {
        moving = null
      }
      adding = wc
      try {
        this.extensions?.addTab(wc, window)
      } finally {
        adding = null
      }
    })
    windows.on('tab-context-menu', (wc, params, menu) => {
      if (!ours(wc)) return
      const items = this.extensions?.getContextMenuItems(wc, params) ?? []
      // The page menu builder puts separators around this block.
      items.forEach((item) => menu.append(item))
    })

    // Fills sender.tab.active + chrome.tabs.onHighlighted for extension service workers.
    new ExtensionWorkerBridge(this.browsingSession, windows).install()

    // <browser-action-list> lives in the chrome UI, which uses the default session.
    ElectronChromeExtensions.handleCRXProtocol(session.defaultSession)

    await installChromeWebStore({
      session: this.browsingSession,
      extensionsPath: this.extensionsPath,
      autoUpdate: true,
      // The lib defaults to MV3-only; the spec asks for MV2 + MV3 (§2).
      minimumManifestVersion: 2
    })

    this.unloadDisabled()
    this.keepLogs()
    const changed = (): void => void this.revision++
    this.browsingSession.extensions.on('extension-loaded', changed)
    this.browsingSession.extensions.on('extension-unloaded', changed)
    this.browsingSession.extensions.on('extension-ready', changed)
    for (const path of this.settings.getUnpackedExtensions()) {
      // A home-made one that now asks for more than was allowed waits for the user.
      if (existsSync(join(path, 'manifest.json')) && this.allowed(path)) await this.loadFolder(path).catch((err) => this.failed(path, err))
    }
  }

  // ── Unpacked extensions: a folder with a manifest.json, written by hand or by an AI agent ──

  /** Bumped whenever an extension is loaded or unloaded (a reload does both): zak://extensions follows. */
  revision = 0

  /** id → folder of the extensions loaded unpacked. */
  private readonly unpacked = new Map<string, string>()
  private readonly watchers = new Map<string, FSWatcher>()

  /** « Charger une extension non empaquetée… ». Returns the extension's id. */
  async loadUnpacked(path: string): Promise<string> {
    if (!existsSync(join(path, 'manifest.json'))) throw new Error(t('Ce dossier ne contient pas de manifest.json.'))
    const id = await this.loadFolder(path)
    this.settings.setUnpackedExtensions([...this.settings.getUnpackedExtensions(), path])
    return id
  }

  /** Loads the folder again (after a change). */
  async reload(id: string): Promise<void> {
    const path = this.unpacked.get(id)
    if (!path) return
    if (this.browsingSession.extensions.getExtension(id)) this.browsingSession.extensions.removeExtension(id)
    // Changed to ask for more than the user allowed: it stays unloaded until they answer.
    if (!this.allowed(path)) return
    try {
      await this.browsingSession.extensions.loadExtension(path, { allowFileAccess: true })
      this.loadErrors.delete(path)
    } catch (err) {
      this.failed(path, err)
      throw err
    }
  }

  private async loadFolder(path: string): Promise<string> {
    const ext = await this.browsingSession.extensions.loadExtension(path, { allowFileAccess: true })
    this.unpacked.set(ext.id, path)
    // Reloaded as soon as a file changes: edit it (or let Claude Code / Codex edit it) and see it.
    this.watchers.get(ext.id)?.close()
    let timer: NodeJS.Timeout | null = null
    try {
      const watcher = watch(path, { recursive: true }, () => {
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
          if (!this.disabled.has(ext.id)) void this.reload(ext.id).catch((err) => console.warn('[extensions] reload', err))
        }, 400)
      })
      this.watchers.set(ext.id, watcher)
    } catch {
      /* not watchable (network drive…): « Recharger » on zak://extensions still works */
    }
    return ext.id
  }

  // ── « Mes extensions »: made by Claude Code or Codex through the MCP server ─────────────────
  // The agent writes a folder of the profile's `my-extensions`; nothing of it runs before the user
  // allows, on zak://extensions, what it asks for. Asking for more later unloads it and asks again.

  /** Where home-made extensions live, one folder each. */
  readonly ownDir = join(app.getPath('userData'), 'my-extensions')
  private readonly requests = new Map<string, { request: OwnExtensionRequest; access: string[]; waiters: ((outcome: LoadOutcome) => void)[] }>()
  private readonly loadErrors = new Map<string, string>()
  private readonly logs = new Map<string, ExtensionLog[]>()

  /** A new folder with a working start (a button and its popup). */
  createOwn(name: string, description: string): { folder: string; path: string } {
    const folder = extensionSlug(name)
    if (!FOLDER_NAME.test(folder)) throw new Error('Give the extension a name with letters or digits.')
    const path = join(this.ownDir, folder)
    if (existsSync(path)) throw new Error(`There is already an extension in ${path}: edit it, or pick another name.`)
    mkdirSync(path, { recursive: true })
    for (const [file, content] of Object.entries(scaffold(name.trim(), description.trim()))) writeFileSync(join(path, file), content)
    return { folder, path }
  }

  listOwn(): OwnExtension[] {
    let folders: string[] = []
    try {
      folders = readdirSync(this.ownDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && FOLDER_NAME.test(entry.name))
        .map((entry) => entry.name)
    } catch {
      /* no home-made extension yet */
    }
    return folders.sort().map((folder) => {
      const path = join(this.ownDir, folder)
      const manifest = readManifest(path)
      const id = this.idOf(path)
      const error = this.loadErrors.get(path) ?? null
      const state = this.requests.has(folder)
        ? 'waiting'
        : id && this.browsingSession.extensions.getExtension(id)
          ? 'loaded'
          : id && this.disabled.has(id)
            ? 'off'
            : error
              ? 'error'
              : 'new'
      return { folder, path, name: manifest.name ?? folder, version: manifest.version ?? '', state, id, error, logs: id ? (this.logs.get(id)?.length ?? 0) : 0 }
    })
  }

  /**
   * Loads (or loads again) a home-made extension. The first time, and whenever it asks for more,
   * the user answers on zak://extensions: waits for them up to `waitMs`.
   */
  async loadOwn(folder: string, waitMs: number): Promise<LoadOutcome> {
    const path = this.ownPath(folder)
    const access = extensionAccess(parseManifest(path))
    const approved = this.settings.getApprovedExtensions()[folder]
    if (approved && newAccess(approved, access).length === 0) {
      this.dropRequest(folder, { state: 'waiting' })
      return { state: 'loaded', id: await this.start(path) }
    }
    this.ask(folder, path, access, approved !== undefined)
    this.showRequests()
    return new Promise((resolve) => {
      const entry = this.requests.get(folder)!
      const timer = setTimeout(() => {
        entry.waiters = entry.waiters.filter((w) => w !== done)
        resolve({ state: 'waiting' })
      }, waitMs)
      const done = (outcome: LoadOutcome): void => {
        clearTimeout(timer)
        resolve(outcome)
      }
      entry.waiters.push(done)
    })
  }

  /** What waits for an answer, for zak://extensions. */
  ownRequests(): OwnExtensionRequest[] {
    // A folder deleted meanwhile has nothing left to allow.
    for (const [folder, entry] of this.requests) if (!existsSync(join(entry.request.path, 'manifest.json'))) this.dropRequest(folder, { state: 'refused' })
    return [...this.requests.values()].map((entry) => entry.request)
  }

  /** « Autoriser » / « Refuser » on zak://extensions. */
  async answerOwn(folder: string, allow: boolean): Promise<void> {
    const entry = this.requests.get(folder)
    if (!entry) return
    const { path } = entry.request
    if (!allow) {
      this.dropRequest(folder, { state: 'refused' })
      return
    }
    // The answer is for what was shown: a manifest changed meanwhile to ask for more asks again.
    const now = extensionAccess(parseManifest(path))
    if (newAccess(entry.access, now).length > 0) {
      this.ask(folder, path, now, entry.request.update)
      return
    }
    this.settings.setApprovedExtension(folder, entry.access)
    try {
      const id = await this.start(path)
      this.dropRequest(folder, { state: 'loaded', id })
    } catch (err) {
      this.dropRequest(folder, { state: 'waiting' })
      throw err
    }
  }

  /** Console of a home-made extension (service worker, popup, options, content scripts), oldest first. */
  ownLogs(folder: string, clear: boolean): { error: string | null; logs: ExtensionLog[] } {
    const path = this.ownPath(folder)
    const id = this.idOf(path)
    const logs = id ? (this.logs.get(id) ?? []) : []
    if (id && clear) this.logs.delete(id)
    return { error: this.loadErrors.get(path) ?? null, logs }
  }

  private idOf(path: string): string | null {
    for (const [id, folder] of this.unpacked) if (folder === path) return id
    return null
  }

  /** The folder of a home-made extension, checked to be one (no path out of « Mes extensions »). */
  private ownPath(folder: string): string {
    const path = join(this.ownDir, folder)
    if (!FOLDER_NAME.test(folder) || !existsSync(join(path, 'manifest.json'))) {
      throw new Error(`No extension « ${folder} » in ${this.ownDir} (a folder with a manifest.json; see list_extensions).`)
    }
    if (dirname(realpathSync(path)) !== realpathSync(this.ownDir)) throw new Error(`${path} must be a real folder of ${this.ownDir}.`)
    return path
  }

  /** Loads the folder, or loads it again if it is already known. Returns the extension's id. */
  private async start(path: string): Promise<string> {
    const known = this.idOf(path)
    try {
      if (!known) return await this.loadUnpacked(path)
      if (this.disabled.delete(known)) this.saveDisabled()
      await this.reload(known)
      return known
    } catch (err) {
      this.failed(path, err)
      throw err
    }
  }

  private failed(path: string, err: unknown): void {
    this.loadErrors.set(path, err instanceof Error ? err.message : String(err))
    console.warn('[extensions]', path, err)
  }

  /**
   * Whether the folder may run: always for a folder the user picked themselves; for a home-made
   * one, only with what they allowed. Otherwise a request waits on zak://extensions.
   */
  private allowed(path: string): boolean {
    if (dirname(path) !== this.ownDir) return true
    const folder = basename(path)
    let access: string[]
    try {
      access = extensionAccess(parseManifest(path))
    } catch {
      return true // not loadable anyway: loading reports the manifest's error
    }
    const approved = this.settings.getApprovedExtensions()[folder]
    if (approved && newAccess(approved, access).length === 0) {
      // Back within what was allowed: nothing left to ask.
      this.dropRequest(folder, { state: 'waiting' })
      return true
    }
    this.ask(folder, path, access, approved !== undefined)
    return false
  }

  private ask(folder: string, path: string, access: string[], update: boolean): void {
    const manifest = readManifest(path)
    const messages = readMessages(path, manifest, [app.getLocale().replace('-', '_'), app.getLocale().split('-')[0]!])
    const request: OwnExtensionRequest = {
      folder,
      path,
      name: localize(manifest.name, messages) || folder,
      description: localize(manifest.description, messages),
      apis: accessApis(access),
      sites: accessSites(access),
      update
    }
    const waiters = this.requests.get(folder)?.waiters ?? []
    this.requests.set(folder, { request, access, waiters })
  }

  private dropRequest(folder: string, outcome: LoadOutcome): void {
    const entry = this.requests.get(folder)
    if (!entry) return
    this.requests.delete(folder)
    entry.waiters.forEach((resolve) => resolve(outcome))
  }

  /** Brings Réglages → Extensions in front, where the request is (it scrolls itself into view). */
  private showRequests(): void {
    const handle = this.windows.focusedNormal()
    const pages = handle.tabs.webContentsList()
    const open = pages.find((wc) => wc.getURL().startsWith(SETTINGS_PAGE_URL)) ?? pages.find((wc) => wc.getURL().startsWith(EXTENSIONS_PAGE_URL))
    if (open) handle.tabs.activate(open.id)
    else handle.tabs.create(EXTENSIONS_SETTINGS_URL)
  }

  /** Keeps the console of unpacked extensions: what an agent needs to fix its own code. */
  private keepLogs(): void {
    const keep = (sourceUrl: string, level: ExtensionLog['level'], message: string, line: number): void => {
      if (!sourceUrl.startsWith('chrome-extension://')) return
      const url = new URL(sourceUrl)
      if (!this.unpacked.has(url.host)) return
      const logs = this.logs.get(url.host) ?? []
      logs.push({ at: new Date().toISOString(), level, message: message.slice(0, 2000), source: `${url.pathname.slice(1)}:${line}` })
      this.logs.set(url.host, logs.slice(-MAX_LOGS))
    }
    this.browsingSession.serviceWorkers.on('console-message', (_event, details) => {
      keep(details.sourceUrl, LOG_LEVELS[details.level] ?? 'info', details.message, details.lineNumber)
    })
    // Popups, option pages and content scripts (the script's own address tells which extension).
    const watchConsole = (wc: Electron.WebContents): void => {
      wc.on('console-message', (event) => {
        if (wc.session === this.browsingSession) keep(event.sourceId, event.level, event.message, event.lineNumber)
      })
    }
    webContents.getAllWebContents().forEach(watchConsole)
    app.on('web-contents-created', (_event, wc) => watchConsole(wc))
  }

  // ── zak://extensions ─────────────────────────────────────────────────────────

  list(): ExtensionInfo[] {
    const loaded = this.browsingSession.extensions
      .getAllExtensions()
      .map((ext) => this.describe(ext.id, ext.path, ext.manifest as Manifest, true))
    const off = [...this.disabled].map(([id, path]) => this.describe(id, path, readManifest(path), false))
    return [...loaded, ...off].sort((a, b) => a.name.localeCompare(b.name, 'fr'))
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    if (enabled) {
      const path = this.disabled.get(id)
      if (!path) return
      this.disabled.delete(id)
      this.saveDisabled()
      if (!this.allowed(path)) return
      await this.browsingSession.extensions.loadExtension(path)
    } else {
      const ext = this.browsingSession.extensions.getExtension(id)
      if (!ext) return
      this.disabled.set(id, ext.path)
      this.saveDisabled()
      this.browsingSession.extensions.removeExtension(id)
    }
  }

  async uninstall(id: string): Promise<void> {
    if (this.disabled.delete(id)) this.saveDisabled()
    // Unpacked: only forgotten, never deleted (the folder is the user's).
    const folder = this.unpacked.get(id)
    if (folder) {
      this.unpacked.delete(id)
      this.watchers.get(id)?.close()
      this.watchers.delete(id)
      this.settings.setUnpackedExtensions(this.settings.getUnpackedExtensions().filter((p) => p !== folder))
      // A home-made one: removed, it asks again before running another time.
      if (dirname(folder) === this.ownDir) this.settings.setApprovedExtension(basename(folder), null)
      this.logs.delete(id)
      if (this.browsingSession.extensions.getExtension(id)) this.browsingSession.extensions.removeExtension(id)
      return
    }
    await uninstallExtension(id, { session: this.browsingSession, extensionsPath: this.extensionsPath })
  }

  openOptions(id: string): void {
    const ext = this.browsingSession.extensions.getExtension(id)
    const page = ext && optionsPage(ext.manifest as Manifest)
    if (!page) return
    this.windows.focusedNormal().tabs.create(`chrome-extension://${id}/${page.replace(/^\//, '')}`)
  }

  openStore(): void {
    this.windows.focusedNormal().tabs.create(WEB_STORE_URL)
  }

  /** Startup: the web store lib loaded every installed extension; unload the ones switched off. */
  private unloadDisabled(): void {
    const all = this.browsingSession.extensions.getAllExtensions()
    for (const id of this.settings.getDisabledExtensions()) {
      const ext = all.find((e) => e.id === id)
      if (!ext) continue // uninstalled meanwhile
      this.disabled.set(id, ext.path)
      this.browsingSession.extensions.removeExtension(id)
    }
    this.saveDisabled()
    // (Re)installed from the Web Store while switched off: it is on again.
    this.browsingSession.extensions.on('extension-loaded', (_e, ext) => {
      if (this.disabled.delete(ext.id)) this.saveDisabled()
    })
  }

  private saveDisabled(): void {
    this.settings.setDisabledExtensions([...this.disabled.keys()])
  }

  private describe(id: string, path: string, manifest: Manifest, enabled: boolean): ExtensionInfo {
    const messages = readMessages(path, manifest, [app.getLocale().replace('-', '_'), app.getLocale().split('-')[0]!])
    return {
      id,
      name: localize(manifest.name, messages) || id,
      version: manifest.version ?? '',
      description: localize(manifest.description, messages),
      enabled,
      manifestVersion: manifest.manifest_version ?? 2,
      icon: iconDataUrl(path, manifest),
      hasOptions: optionsPage(manifest) !== null,
      unpackedPath: this.unpacked.get(id) ?? null
    }
  }
}

function readManifest(path: string): Manifest {
  try {
    return JSON.parse(readFileSync(join(path, 'manifest.json'), 'utf8')) as Manifest
  } catch {
    return {}
  }
}

/** The manifest, or an error an agent can act on (missing file, JSON that doesn't parse). */
function parseManifest(path: string): AccessManifest {
  let text: string
  try {
    text = readFileSync(join(path, 'manifest.json'), 'utf8')
  } catch {
    throw new Error(`No manifest.json in ${path}.`)
  }
  try {
    const manifest = JSON.parse(text) as unknown
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('not an object')
    return manifest as AccessManifest
  } catch (err) {
    throw new Error(`manifest.json of ${path} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`)
  }
}
