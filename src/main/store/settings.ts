import { app } from 'electron'
import Store from 'electron-store'
import { NEWTAB_HEADLINE_SOURCES, type NewtabHeadlineSource, type ExtensionBarSettings, type GeneralSettings, type PipSettings, type SidebarLayout } from '@shared/types'
import { DEFAULT_EXTENSION_BAR, normalizeExtensionBar } from '@shared/extensionBar'
import { SEARCH_ENGINES } from '@shared/url'
import { LANG_SETTINGS } from '@shared/languages'
import { EMPTY_APPEARANCE, normalizeAppearance, patchAppearance, type Appearance, type AppearancePatch } from '@shared/appearance'
import { DEFAULT_TOOLS, normalizeTools, type ToolsSettings } from '@shared/tools'
import { DEFAULT_AI_SETTINGS, normalizeAiSettings, type AiSettings } from '@shared/ai'
import { DEFAULT_PIP_SETTINGS, normalizePipSettings } from '../pip/domains'

/** Preferences (CLAUDE.md §2: electron-store), edited on zak://settings. */
interface Settings {
  sidebar: SidebarLayout
  /** Ids of installed extensions the user switched off on zak://extensions. */
  disabledExtensions: string[]
  /** Folders of extensions loaded unpacked (« Charger une extension non empaquetée »). */
  unpackedExtensions: string[]
  /** Home-made extensions (« Mes extensions ») the user allowed: folder name → what they may use (extensions/access.ts). */
  approvedExtensions: Record<string, string[]>
  pip: PipSettings
  general: Partial<GeneralSettings>
  /** Extension icons shown in the sidebar, and their order. */
  extensionBar: ExtensionBarSettings
  /** The welcome page (zak://welcome) has been shown once. */
  onboarded: boolean
  /** The last version of Zak opened; after an update the release notes open once. */
  lastSeenVersion: string | null
  /** Tab sleep, on by default since 0.4.5, was applied to this profile (adoptTabSleep). */
  tabSleepAdopted: boolean
  /** Mods in use (folder names in the mods folder), null = Zak's own. */
  mods: { theme: string | null; newtab: string | null }
  /** Zak's MCP server (mcp/ZakMcpServer.ts): off by default; port and token kept across launches. */
  mcp: { enabled: boolean; port: number; token: string }
  /** Zak's own colors (per theme) and fonts, chosen on zak://appearance; only what differs from the defaults. */
  appearance: Appearance
  /** Zak's own tools (CLAUDE.md §6.8): on/off and their options. */
  tools: ToolsSettings
  /** AI assistant sidebar (ai/AiController.ts). Never its API keys: those are encrypted in SQLite. */
  ai: AiSettings
}

/** Background tabs sleep after half an hour, unless chosen otherwise. */
export const DEFAULT_SLEEP_MINUTES = 30

const SCHEMA_URL = 'https://raw.githubusercontent.com/guillaumevergano/zak/main/docs/customize/settings.schema.json'

/** Same bounds as the renderer's Sidebar (5 tiles per row need some room). */
export const SIDEBAR_MIN_WIDTH = 140
export const SIDEBAR_MAX_WIDTH = 380

export const DEFAULT_SIDEBAR: SidebarLayout = { width: 300, collapsed: false, side: 'right', tabs: 'top' }

/** The file can be edited by hand: anything unknown falls back to the default. */
export function normalizeSidebar(raw: Partial<SidebarLayout> | undefined): SidebarLayout {
  const width = typeof raw?.width === 'number' && Number.isFinite(raw.width) ? raw.width : DEFAULT_SIDEBAR.width
  return {
    width: Math.round(Math.min(Math.max(width, SIDEBAR_MIN_WIDTH), SIDEBAR_MAX_WIDTH)),
    collapsed: raw?.collapsed === true,
    side: raw?.side === 'left' ? 'left' : 'right',
    tabs: raw?.tabs === 'sidebar' ? 'sidebar' : 'top'
  }
}

export class SettingsStore {
  private store = new Store<Settings>({
    // The file can be edited by hand or by an AI agent (docs/customize/): changes apply at once.
    watch: true,
    defaults: { sidebar: DEFAULT_SIDEBAR, disabledExtensions: [], unpackedExtensions: [], approvedExtensions: {}, pip: DEFAULT_PIP_SETTINGS, general: {}, extensionBar: DEFAULT_EXTENSION_BAR, onboarded: false, lastSeenVersion: null, tabSleepAdopted: false, mods: { theme: null, newtab: null }, mcp: { enabled: false, port: 0, token: '' }, appearance: EMPTY_APPEARANCE, tools: DEFAULT_TOOLS, ai: DEFAULT_AI_SETTINGS }
  })

  /** Where the settings live (config.json in the profile folder), for « Ouvrir le fichier de réglages ». */
  get path(): string {
    return this.store.path
  }

  /** Points editors and AI agents at the schema that documents every key. */
  markSchema(): void {
    const raw = this.store as unknown as Store<Record<string, unknown>>
    if (raw.get('$schema') !== SCHEMA_URL) raw.set('$schema', SCHEMA_URL)
  }

  /**
   * Once per profile: tab sleep used to be off by default, and saving any other general setting
   * wrote that 0 to the file. It becomes the new default; a « Jamais » chosen from now on stays.
   */
  adoptTabSleep(): void {
    if (this.store.get('tabSleepAdopted')) return
    const general = this.store.get('general')
    if (general.sleepTabsAfter === 0) this.store.set('general', { ...general, sleepTabsAfter: DEFAULT_SLEEP_MINUTES })
    this.store.set('tabSleepAdopted', true)
  }

  /** Any change, including one made to the file outside Zak. */
  onChange(listener: () => void): void {
    this.store.onDidAnyChange(listener)
  }

  getSidebar(): SidebarLayout {
    return normalizeSidebar(this.store.get('sidebar'))
  }

  /** Any part of the layout; the rest stays as it is. */
  setSidebar(patch: Partial<SidebarLayout>): SidebarLayout {
    const given = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
    const layout = normalizeSidebar({ ...this.getSidebar(), ...given })
    this.store.set('sidebar', layout)
    return layout
  }

  getAppearance(): Appearance {
    return normalizeAppearance(this.store.get('appearance'))
  }

  /** Some colors or fonts (null: back to Zak's own); `reset` starts from Zak's own look. */
  setAppearance(patch: AppearancePatch, reset = false): Appearance {
    const appearance = patchAppearance(reset ? EMPTY_APPEARANCE : this.getAppearance(), patch)
    this.store.set('appearance', appearance)
    return appearance
  }

  getExtensionBar(): ExtensionBarSettings {
    return normalizeExtensionBar(this.store.get('extensionBar'))
  }

  setExtensionBar(bar: ExtensionBarSettings): ExtensionBarSettings {
    const clean = normalizeExtensionBar(bar)
    this.store.set('extensionBar', clean)
    return clean
  }

  getUnpackedExtensions(): string[] {
    return this.store.get('unpackedExtensions')
  }

  setUnpackedExtensions(paths: string[]): void {
    this.store.set('unpackedExtensions', [...new Set(paths)])
  }

  getApprovedExtensions(): Record<string, string[]> {
    const raw = this.store.get('approvedExtensions')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    return Object.fromEntries(
      Object.entries(raw)
        .filter(([, access]) => Array.isArray(access))
        .map(([folder, access]) => [folder, (access as unknown[]).filter((a): a is string => typeof a === 'string')])
    )
  }

  /** `access` null forgets the folder: Zak asks again. */
  setApprovedExtension(folder: string, access: string[] | null): void {
    const { [folder]: _previous, ...rest } = this.getApprovedExtensions()
    this.store.set('approvedExtensions', access ? { ...rest, [folder]: access } : rest)
  }

  getDisabledExtensions(): string[] {
    return this.store.get('disabledExtensions')
  }

  setDisabledExtensions(ids: string[]): void {
    this.store.set('disabledExtensions', [...new Set(ids)])
  }

  getPip(): PipSettings {
    // Merged with the defaults: settings saved by an older version may lack newer keys.
    return normalizePipSettings({ ...DEFAULT_PIP_SETTINGS, ...this.store.get('pip') })
  }

  setPip(pip: PipSettings): PipSettings {
    const clean = normalizePipSettings(pip)
    this.store.set('pip', clean)
    return clean
  }

  getTools(): ToolsSettings {
    return normalizeTools(this.store.get('tools'))
  }

  setTools(tools: ToolsSettings): ToolsSettings {
    const clean = normalizeTools(tools)
    this.store.set('tools', clean)
    return clean
  }

  getAi(): AiSettings {
    return normalizeAiSettings(this.store.get('ai'))
  }

  /** Any part of the assistant's settings; the rest stays as it is. */
  setAi(patch: Partial<AiSettings>): AiSettings {
    const given = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
    const clean = normalizeAiSettings({ ...this.getAi(), ...given })
    this.store.set('ai', clean)
    return clean
  }

  getMods(): { theme: string | null; newtab: string | null } {
    const mods = this.store.get('mods')
    const id = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
    return { theme: id(mods?.theme), newtab: id(mods?.newtab) }
  }

  setMods(mods: { theme: string | null; newtab: string | null }): void {
    this.store.set('mods', mods)
  }

  getMcp(): { enabled: boolean; port: number; token: string } {
    const mcp = this.store.get('mcp')
    return {
      enabled: mcp?.enabled === true,
      port: Number.isInteger(mcp?.port) && mcp.port > 0 && mcp.port < 65536 ? mcp.port : 0,
      token: typeof mcp?.token === 'string' ? mcp.token : ''
    }
  }

  setMcp(mcp: { enabled: boolean; port: number; token: string }): void {
    this.store.set('mcp', mcp)
  }

  isOnboarded(): boolean {
    return this.store.get('onboarded')
  }

  setOnboarded(): void {
    this.store.set('onboarded', true)
  }

  getLastSeenVersion(): string | null {
    const version = this.store.get('lastSeenVersion')
    return typeof version === 'string' && version !== '' ? version : null
  }

  setLastSeenVersion(version: string): void {
    this.store.set('lastSeenVersion', version)
  }

  getGeneral(): GeneralSettings {
    return normalizeGeneral(this.store.get('general'))
  }

  /** Saves the given keys; returns the whole section, cleaned up. */
  setGeneral(patch: Partial<GeneralSettings>): GeneralSettings {
    const clean = normalizeGeneral({ ...this.store.get('general'), ...patch })
    this.store.set('general', clean)
    return clean
  }
}

/** The new tab sources ticked: a list (one source alone, as first saved, also works); none = nothing. */
function headlineSources(raw: unknown): NewtabHeadlineSource[] {
  if (raw === undefined) return ['zak']
  if (raw === 'none') return []
  const list = (Array.isArray(raw) ? raw : [raw]).filter((s): s is NewtabHeadlineSource => NEWTAB_HEADLINE_SOURCES.includes(s as NewtabHeadlineSource))
  return [...new Set(list)]
}

/** Defaults for missing keys, and anything unknown replaced by its default. */
export function normalizeGeneral(raw: Partial<GeneralSettings>): GeneralSettings {
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(value as T) ? (value as T) : fallback
  return {
    language: pick(raw.language, LANG_SETTINGS, 'system'),
    searchEngine: pick(raw.searchEngine, Object.keys(SEARCH_ENGINES) as (keyof typeof SEARCH_ENGINES)[], 'google'),
    startup: pick(raw.startup, ['restore', 'newtab'] as const, 'restore'),
    theme: pick(raw.theme, ['system', 'light', 'dark'] as const, 'light'),
    sitesTheme: pick(raw.sitesTheme, ['system', 'light', 'dark'] as const, 'system'),
    downloadDir: typeof raw.downloadDir === 'string' && raw.downloadDir !== '' ? raw.downloadDir : app.getPath('downloads'),
    askWhereToSave: raw.askWhereToSave === true,
    safeBrowsing: raw.safeBrowsing !== false,
    savePasswords: raw.savePasswords !== false,
    sleepTabsAfter: [0, 15, 30, 60, 120].includes(raw.sleepTabsAfter as number) ? (raw.sleepTabsAfter as number) : DEFAULT_SLEEP_MINUTES,
    newtabHeadlines: headlineSources(raw.newtabHeadlines ?? (raw as { newtabHeadline?: unknown }).newtabHeadline),
    newtabTitle: typeof raw.newtabTitle === 'string' ? raw.newtabTitle.slice(0, 80) : '',
    newtabSubtitle: typeof raw.newtabSubtitle === 'string' ? raw.newtabSubtitle.slice(0, 120) : ''
  }
}
