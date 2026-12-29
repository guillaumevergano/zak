import type { Appearance } from './appearance'
import type { LangSetting } from './languages'
import type { ZakToolId } from './tools'
import type { SavedColor } from './colors'
import type { RecordingShare } from './recordings'
import type { ResourceToast } from './resources'
import type { SearchEngine } from './url'

export type TabId = number

export interface TabInfo {
  id: TabId
  title: string
  url: string
  favicon: string | null
  audible: boolean
  muted: boolean
  loading: boolean
  pinned: boolean
  canGoBack: boolean
  canGoForward: boolean
  /** Page zoom in percent (100 = default), shown in the omnibox when different. */
  zoom: number
  /** Unloaded by the tab sleep; reloads when shown. */
  asleep: boolean
  /** Tab group it belongs to (TabsState.groups), or null. */
  groupId: string | null
  /**
   * The sidebar favorite whose tab this is (opened by its tile, hidden from the strip), or null.
   * Such a tab is also `pinned`.
   */
  favoriteId: string | null
}

export type TabGroupColor = 'grey' | 'blue' | 'red' | 'yellow' | 'green' | 'pink' | 'purple' | 'cyan' | 'orange'

/** A tab group (like Chrome's): its tabs are next to each other in the strip. */
export interface TabGroupInfo {
  id: string
  /** May be empty: the chip then only shows its color. */
  name: string
  color: TabGroupColor
  /** Folded: only the chip shows, its tabs are hidden. */
  collapsed: boolean
}

/**
 * Split view (à la Arc): two tabs shown side by side in the page area. They stay two tabs (own
 * history, own page), next to each other in the strip, drawn as one pill.
 */
export interface TabSplitInfo {
  id: string
  /** Left tab, right tab (also their order in the strip). */
  tabs: [TabId, TabId]
  /** Share of the width taken by the left page (SPLIT_MIN_RATIO–SPLIT_MAX_RATIO). */
  ratio: number
}

/** Vertical scroll of a tab's page (CSS px), for the thin indicator next to the page. */
export interface PageScroll {
  top: number
  /** Scrollable height; equal to `viewport` when the page doesn't scroll. */
  height: number
  viewport: number
}

export interface TabsState {
  tabs: TabInfo[]
  activeId: TabId | null
  groups: TabGroupInfo[]
  splits: TabSplitInfo[]
}

/** Space taken by the chrome UI around the web content area, from each window edge (CSS pixels). */
export interface LayoutInsets {
  left: number
  top: number
  right: number
  bottom: number
}

export type WidevineState = 'loading' | 'ready' | 'error'

export interface WidevineStatus {
  state: WidevineState
  ready: boolean
  /** Raw status from castLabs `components.status()`, for diagnostics. */
  detail: string
}

// ── Sidebar favorites (CLAUDE.md §6.2) ──────────────────────────────────────────

export interface FavoriteInfo {
  id: string
  title: string
  url: string
  /** Shown in the mosaic tile; null → the site's favicon. */
  emoji: string | null
  favicon: string | null
  /** The user's own image (data: URL), shown before the emoji and the favicon. */
  image: string | null
  folderId: string | null
  position: number
  /** Row of the root mosaic (0, 1, …: a new line of tiles); 0 in a folder. */
  row: number
}

export interface FolderInfo {
  id: string
  name: string
  emoji: string | null
  position: number
  collapsed: boolean
}

export type SidebarSide = 'left' | 'right'
export type TabsPosition = 'top' | 'sidebar'

export interface SidebarLayout {
  /** 220–380 px when expanded. */
  width: number
  /** Cmd/Ctrl+B: icons-only column. */
  collapsed: boolean
  /** Which side of the page the sidebar sits on (right by default, CLAUDE.md §6.2). */
  side: SidebarSide
  /** Tabs in the strip at the top (default) or in the sidebar, one per row (§6.1). */
  tabs: TabsPosition
}

export interface SidebarState {
  folders: FolderInfo[]
  /** Sorted by folder then position; root favorites have folderId null. */
  favorites: FavoriteInfo[]
  layout: SidebarLayout
  extensionBar: ExtensionBarSettings
  /** Zak tools switched on: their icons can sit with the extensions'. */
  tools: ZakToolId[]
}

/** Extension icons at the top of the sidebar, picked and ordered on zak://settings. */
export interface ExtensionBarSettings {
  /** Extension ids in display order; extensions not listed come after, in install order. */
  order: string[]
  /** Extensions (and Zak tools, `zak:<tool>`) whose icon stays out of the sidebar; they keep working. */
  hidden: string[]
  /** Icons chosen in place of their own, by id: an emoji, or an image as a data: URL (see `isImageIcon`). */
  icons: Record<string, string>
}

export interface FavoriteInput {
  title: string
  url: string
  emoji: string | null
  folderId: string | null
  /** The site's icon (a URL, or a data: URL fetched by favorites:fetchIcon); kept when omitted. */
  favicon?: string | null
  /** The user's own image (data: URL); null or omitted: none. */
  image?: string | null
  /** A new favorite of the root: the mosaic row it goes to (default: the last one). */
  row?: number
}

export interface FolderInput {
  name: string
  emoji: string | null
}

export type OpenDisposition = 'current' | 'foreground-tab' | 'background-tab'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Popovers that must float above the page (★ editor, folder editor, emoji picker) render in a
 * transparent overlay view stacked over the tabs, since the chrome UI sits below them.
 */
export type OverlayRequest = ModalOverlayRequest | FramedOverlayRequest

/** Modal popovers: the overlay covers the window and takes the focus; a click outside closes them. */
export type ModalOverlayRequest =
  | { kind: 'favorite-editor'; anchor: Rect; favoriteId: string | null; draft: FavoriteInput }
  | { kind: 'folder-editor'; anchor: Rect; folderId: string | null; draft: FolderInput }
  | { kind: 'downloads'; anchor: Rect }
  /** ⌘T, à la Arc: a bar in the middle of the window to type a site or a search for a new tab. */
  | { kind: 'launcher' }
  /** The spaces (profiles) under the badge of the tab strip. */
  | { kind: 'spaces'; anchor: Rect }

/**
 * Non-modal panels: the overlay shrinks to `frame` (window coordinates), the page around stays
 * usable. Suggestions leave the focus in the omnibox.
 */
export type FramedOverlayRequest =
  | { kind: 'suggestions'; frame: Rect; tabId: TabId; items: OmniboxSuggestion[]; selected: number }
  | { kind: 'find'; frame: Rect; tabId: TabId; text: string }
  | { kind: 'permission'; frame: Rect; requestId: number; origin: string; permission: PermissionKind }
  /** A page (or a proxy) asks for a user name and a password (HTTP Basic / Digest). */
  | { kind: 'http-auth'; frame: Rect; requestId: number; host: string; realm: string; proxy: boolean; insecure: boolean; retry: string | null }
  /** A site asks for a passkey, which Zak can't give: refused, or `waiting` for a USB security key. Doesn't take the focus. */
  | { kind: 'passkey'; frame: Rect; requestId: number; host: string; waiting: boolean }
  | { kind: 'save-password'; frame: Rect; promptId: number; origin: string; username: string; update: boolean }
  /** A selection's translation (CLAUDE.md §6.8), under it; `error`: the translation of an edited text failed. */
  | { kind: 'translation'; frame: Rect; tabId: TabId; text: string; target: string; error?: boolean }
  /** Screenshot (§6.8): drawing a region over the page, which the view covers exactly. */
  | { kind: 'screenshot'; frame: Rect; tabId: TabId }
  /**
   * The screenshot just taken (or the recording just made, `video`): its thumbnail (a data: URL),
   * copied (a screenshot) and saved. Doesn't take the focus.
   */
  | { kind: 'screenshot-done'; frame: Rect; preview: string; name: string; video?: boolean; recording?: { id: string; share: RecordingShare } }
  /** Screen recording (§6.8): what to record, camera and microphone, over the page. */
  | { kind: 'record-setup'; frame: Rect }
  /** A page asks to share the screen (getDisplayMedia): what to share, over the page. `audio`: the page asks for sound too. */
  | { kind: 'screen-share'; frame: Rect; requestId: number; origin: string; audio: boolean }
  /** « Couleurs » (§6.8): the color just picked, a brand kit being read, or why it can't be done. Doesn't take the focus. */
  | { kind: 'colors-toast'; frame: Rect; toast: ColorsToast }
  /** « Ressources » (§6.8): what was just kept (its tags and note), or why it can't be. */
  | { kind: 'resource-toast'; frame: Rect; toast: ResourceToast }

/** What a page can share (getDisplayMedia): a screen, a window or a tab of its window. */
export interface ShareSource {
  /** desktopCapturer id, or `tab:<TabId>`. */
  id: string
  name: string
  kind: 'screen' | 'window' | 'tab'
  /** data: URL ('' for tabs). */
  thumbnail: string
  /** App icon, or the tab's favicon. */
  appIcon: string | null
}

export interface ShareSources {
  /** macOS screen recording permission (screens and windows need it, tabs don't). */
  screen: 'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown'
  sources: ShareSource[]
}

/** A row of the omnibox dropdown (CLAUDE.md §6.7). */
export interface OmniboxSuggestion {
  kind: 'search' | 'url' | 'history' | 'favorite'
  title: string
  url: string
  favicon: string | null
  emoji: string | null
}

/** Cmd/Ctrl+F results (webContents `found-in-page`). */
export interface FindResult {
  activeMatch: number
  matches: number
}

/** An installed Chrome extension, as listed on zak://extensions. */
export interface ExtensionInfo {
  id: string
  name: string
  version: string
  description: string
  enabled: boolean
  manifestVersion: number
  /** data: URL of the largest icon (≤ 128 px), or null. */
  icon: string | null
  /** Options page, when the extension declares one. */
  hasOptions: boolean
  /** Loaded from a folder (made by hand, by Claude Code or Codex…): its path, else null. */
  unpackedPath: string | null
}

/** Automatic Picture-in-Picture (CLAUDE.md §6.4), set on zak://settings. */
export interface PipSettings {
  enabled: boolean
  /** Close the PiP window when coming back to its tab. */
  closeOnReturn: boolean
  /** Don't trigger for a muted video (default: trigger anyway). */
  skipMuted: boolean
  /** Also videos the page started by itself (feeds); by default, only those the user started. */
  autoplayed: boolean
  /** Sites where PiP never triggers (a domain covers its subdomains). */
  excludedDomains: string[]
  /**
   * Which floating player: Zak's own (a rounded window with Zak's buttons, the tab moved into it)
   * or Chromium's native Picture-in-Picture.
   */
  style: PipStyle
}

export type PipStyle = 'zak' | 'system'

/** Buttons of Zak's floating player. */
export type MiniPlayerAction = 'toggle' | 'back' | 'close'

/** What Zak's floating player shows on its buttons. */
export interface MiniPlayerState {
  playing: boolean
  /** Where the video is, in seconds. */
  time: number
  /** Its length in seconds; null for a live stream (no progress bar). */
  duration: number | null
  /** The tab's title (the « back » button's tooltip). */
  title: string
}

/** General preferences (CLAUDE.md §6.7), set on zak://settings. */
export interface GeneralSettings {
  /** Interface language; applied at the next launch. */
  language: LangSetting
  searchEngine: SearchEngine
  /** At launch: reopen the last session's tabs, or a single new tab. */
  startup: 'restore' | 'newtab'
  theme: 'system' | 'light' | 'dark'
  /** Light or dark mode web pages see (`prefers-color-scheme`); 'system': the computer's, whatever Zak's theme. */
  sitesTheme: 'system' | 'light' | 'dark'
  /** Where downloads go (private windows too, like Chrome). */
  downloadDir: string
  /** Ask where to save each file (a save dialog) instead of saving straight into downloadDir. */
  askWhereToSave: boolean
  /** Warn before opening a known phishing or malware page (src/main/safety/). */
  safeBrowsing: boolean
  /** Offer to save the passwords typed in login forms (src/main/passwords/). */
  savePasswords: boolean
  /** Unload background tabs after this many minutes alone (CLAUDE.md §6.1), 0 = never. */
  sleepTabsAfter: number
  /**
   * What the new tab page may show under its logo (src/main/newtab/headlines.ts): one picked at
   * random for each tab; none = nothing.
   */
  newtabHeadlines: NewtabHeadlineSource[]
  /** « Mon texte »: the title and the line under it. */
  newtabTitle: string
  newtabSubtitle: string
}

/**
 * Under the new tab page's logo: Zak's « Un peu d'espace. », the user's own text, a quote or a
 * proverb (shipped with Zak), something from Wikipedia (« Ce jour dans l'histoire », « Le
 * saviez-vous ? »).
 */
export type NewtabHeadlineSource = 'zak' | 'custom' | 'quote' | 'proverb' | 'history' | 'wikipedia'
export const NEWTAB_HEADLINE_SOURCES = ['zak', 'custom', 'quote', 'proverb', 'history', 'wikipedia'] as const satisfies readonly NewtabHeadlineSource[]

/** One headline, as the page shows it: a big line, a small one, maybe a link to read more. */
export interface NewtabHeadline {
  /** none: nothing is ticked, the page shows nothing. */
  kind: Exclude<NewtabHeadlineSource, 'zak'> | 'none'
  title: string
  subtitle: string
  link?: string
}

/** What zak://settings shows and edits. */
export interface BrowserSettings {
  general: GeneralSettings
  pip: PipSettings
  /** Remembered per-site permission decisions. */
  permissions: SitePermission[]
  /** Sidebar in icons-only mode (Cmd/Ctrl+B). */
  sidebar: SidebarLayout
  extensionBar: ExtensionBarSettings
}

/** A remembered answer to a permission prompt, per origin (CLAUDE.md §6.7). */
export interface SitePermission {
  origin: string
  permission: PermissionKind
  granted: boolean
}

/** Permissions that get a prompt under the omnibox. */
export type PermissionKind = 'notifications' | 'camera' | 'microphone' | 'geolocation' | 'clipboard'

/** A saved password, as listed (the password itself only on demand). */
export interface SavedLogin {
  id: string
  /** https://site.example (scheme, host, port). */
  origin: string
  username: string
  updatedAt: number
  usedAt: number | null
}

/** « Enregistrer le mot de passe ? »: save, never for this site, or not now. */
export type SavePasswordChoice = 'save' | 'never' | 'dismiss'

/** The AI agents Zak connects to in one click (main/mcp/connect.ts). */
export type AgentId = 'claude-code' | 'codex' | 'claude-desktop'

export interface AgentStatus {
  id: AgentId
  installed: boolean
  /** Already set up with Zak; null when it can't be told without asking the agent. */
  connected: boolean | null
}

/** Zak's MCP server, as shown in the settings. */
export interface McpState {
  enabled: boolean
  /** http://127.0.0.1:<port>/mcp when running. */
  url: string | null
  token: string
  error: string | null
}

/**
 * A home-made extension (folder of « Mes extensions », written by Claude Code or Codex through the
 * MCP) waiting for the user's answer on zak://extensions: what it may use.
 */
export interface OwnExtensionRequest {
  /** Its folder name in « Mes extensions ». */
  folder: string
  name: string
  description: string
  path: string
  /** API permissions it asks for (tabs, storage…). */
  apis: string[]
  /** Sites it can read and change; null = every site. */
  sites: string[] | null
  /** Already allowed with less: it now asks for more. */
  update: boolean
}

/** A tool of Zak's MCP server, as agents see it (Réglages → MCP lists them). */
export interface McpToolInfo {
  name: string
  /** The description sent to agents (English). */
  description: string
  /** Only reads (readOnlyHint); otherwise it changes something in Zak. */
  readOnly: boolean
}

/** A mod (src/main/mods/): a theme and/or a new tab page, from the profile's mods folder. */
export interface ModInfo {
  /** Its folder's name. */
  id: string
  name: string
  version: string
  description: string
  hasTheme: boolean
  hasNewtab: boolean
  themeActive: boolean
  newtabActive: boolean
}

/** A profile (src/main/profiles/): a separate Zak with its own data. */
export interface ProfileInfo {
  id: string
  name: string
  emoji: string
}

/** Another browser to import from (zak://settings → Importer). */
/** A browser installed on this computer that Zak can import from (its data is read only on « Importer »). */
export interface ImportSource {
  id: string
  browser: string
}

/** Its profiles with something to import; `blocked`: macOS refused to let Zak read them. */
export interface ImportProfiles {
  profiles: { path: string; name: string }[]
  blocked: boolean
}

/** "Effacer les données de navigation" on zak://settings. */
export interface ClearDataRequest {
  period: ClearPeriod
  history: boolean
  /** Cookies and site data (storage, cache of service workers…). */
  siteData: boolean
  cache: boolean
  /** The list of zak://downloads (the files stay on disk). */
  downloads: boolean
}

// ── Étape 6: history, downloads, permissions, session (CLAUDE.md §6.7) ─────────────

export interface HistoryEntry {
  id: number
  url: string
  title: string
  favicon: string | null
  /** Last visit, ms since epoch. */
  visitedAt: number
  visitCount: number
}

/**
 * Whether Zak opens web links for the system: `unavailable` in development (the process is
 * Electron.app, which must not be registered).
 */
export type DefaultBrowserStatus = 'default' | 'other' | 'unavailable'

/** "Effacer les données de navigation": how far back. */
export type ClearPeriod = 'hour' | 'day' | 'week' | 'month' | 'all'

/**
 * A download (CLAUDE.md §6.7), as shown in the toolbar panel and on zak://downloads.
 * `blocked`: its address is on the malware list (src/main/safety/), nothing was saved.
 */
export interface DownloadInfo {
  id: string
  filename: string
  /** Final path on disk ('' while the save dialog is open). */
  path: string
  url: string
  state: 'progressing' | 'paused' | 'completed' | 'cancelled' | 'interrupted' | 'blocked'
  receivedBytes: number
  /** 0 when unknown. */
  totalBytes: number
  startedAt: number
  /** Completed downloads only: false once the file was moved or deleted. */
  exists?: boolean
}

/** `retry`: download the address again; `keep`: a blocked download, downloaded anyway. */
export type DownloadAction = 'pause' | 'resume' | 'cancel' | 'open' | 'show' | 'remove' | 'retry' | 'keep'

/** What zak://appearance shows: the overrides, the theme, the layout, and a mod theme underneath. */
export interface AppearanceState {
  appearance: Appearance
  theme: GeneralSettings['theme']
  sidebar: SidebarLayout
  /** Name of the mod theme in use (Réglages → Personnaliser), under these colors; null: none. */
  modTheme: string | null
}

/** What the « Couleurs » thumbnail shows (CLAUDE.md §6.8). */
export type ColorsToast =
  /** `copied`: the text put in the clipboard; `canScan`: the active tab is a site (its brand kit can be read). */
  | { mode: 'picked'; color: SavedColor; copied: string; canScan: boolean }
  | { mode: 'scanning'; host: string }
  /** `privacy`: macOS doesn't let Zak see the screen (a button opens the settings). */
  | { mode: 'error'; message: string; privacy?: boolean }
