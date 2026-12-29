import type { GeneralSettings } from '@shared/types'
import { DEFAULT_COLORS, DEFAULT_FONTS } from '@shared/appearance'
import { TabManager } from '../tabs/TabManager'
import type { FavoritesStore } from '../store/favorites'
import type { SettingsStore } from '../store/settings'
import type { SidebarController } from '../sidebar/SidebarController'
import type { ModsManager } from '../mods/ModsManager'
import type { BrowserWindowHandle, WindowManager } from '../windows/WindowManager'
import { present } from '../windows/quietMode'
import type { ResourcesStore } from '../store/resources'
import { resourceMarkdown, resourceUrl } from '@shared/resources'
import type { ExtensionsHost } from '../extensions/ExtensionsHost'
import { extensionGuide } from './extensionGuide'
import { mcpFavoriteUrl, mcpTabUrl } from './urls'
import type { McpSettings, ZakControl } from './ZakMcpServer'

/** How long load_extension waits for the user's answer (under the agents' own 60 s limit per call). */
const LOAD_WAIT_MS = 45_000

/** The MCP tools' view of the running Zak (see ZakControl for what is, and isn't, reachable). */
export function zakControl(deps: {
  windows: WindowManager
  favorites: FavoritesStore
  sidebar: SidebarController
  settings: SettingsStore
  mods: ModsManager
  resources: ResourcesStore
  /** Created after the MCP server: asked for when a tool needs it. */
  extensions: () => ExtensionsHost
  applySettings: (general: GeneralSettings) => void
}): ZakControl {
  const { windows, favorites, sidebar, settings, mods, resources } = deps
  const withLayout = (general: GeneralSettings): McpSettings => {
    const { side, tabs } = settings.getSidebar()
    return { ...general, sidebarSide: side, tabsPosition: tabs }
  }
  const normal = (): BrowserWindowHandle[] => windows.all().filter((h) => !h.private)
  const windowOf = (tabId: number): BrowserWindowHandle | undefined => normal().find((h) => h.tabs.indexOf(tabId) !== -1)

  return {
    windows: () =>
      normal().map((h, i) => {
        const { tabs, activeId, groups } = h.tabs.getState()
        return {
          window: i + 1,
          tabs: tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, pinned: t.pinned, active: t.id === activeId, groupId: t.groupId, favoriteId: t.favoriteId })),
          groups
        }
      }),
    openTab: (url, background) => {
      // Created on its address: the Chrome identity of the tab is set before the first request.
      return windows.focusedNormal().tabs.create(mcpTabUrl(url, TabManager.searchEngine()), { active: !background }).id
    },
    closeTabs: (ids) => {
      let closed = 0
      for (const id of ids) {
        const handle = windowOf(id)
        if (handle) {
          handle.tabs.close(id)
          closed++
        }
      }
      return closed
    },
    activateTab: (id) => {
      const handle = windowOf(id)
      if (!handle) return false
      handle.tabs.activate(id)
      present(handle.window, true)
      return true
    },
    groupTabs: (ids, name, color) => {
      const handle = windowOf(ids[0]!)
      if (!handle) return null
      return handle.tabs.addToNewGroup(
        ids.filter((id) => handle.tabs.indexOf(id) !== -1),
        { name, ...(color ? { color } : {}) }
      )
    },
    favorites: () => ({ folders: favorites.folders(), favorites: favorites.favorites().map(({ favicon: _icon, image: _image, ...f }) => f) }),
    addFavorite: ({ url, title, emoji, folder }) => {
      const href = mcpFavoriteUrl(url) // before anything changes: a refused address creates no folder
      let folderId: string | null = null
      if (folder) {
        folderId = favorites.folders().find((f) => f.name.toLowerCase() === folder.toLowerCase())?.id ?? favorites.addFolder({ name: folder, emoji: '📁' })
      }
      const id = favorites.addFavorite({ title, url: href, emoji, folderId })
      sidebar.broadcast()
      return id
    },
    settings: () => withLayout(settings.getGeneral()),
    updateSettings: (patch) => {
      // The download folder only changes through its picker, like in the settings page.
      const { downloadDir: _ignored, sidebarSide, tabsPosition, ...rest } = patch
      const general = settings.setGeneral(rest)
      deps.applySettings(general)
      if (sidebarSide !== undefined || tabsPosition !== undefined) sidebar.setLayout({ side: sidebarSide, tabs: tabsPosition })
      return withLayout(general)
    },
    appearance: () => ({
      ...settings.getAppearance(),
      defaults: { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS },
      theme: settings.getGeneral().theme,
      sidebarSide: settings.getSidebar().side,
      tabsPosition: settings.getSidebar().tabs
    }),
    updateAppearance: (patch, reset) => settings.setAppearance(patch, reset),
    mods: () => ({ dir: mods.dir, mods: mods.list() }),
    selectMod: (kind, id) => {
      mods.select(kind, id)
      return { dir: mods.dir, mods: mods.list() }
    },
    extensionGuide: () => extensionGuide(deps.extensions().ownDir),
    createExtension: (name, description) => ({
      ...deps.extensions().createOwn(name, description),
      next: 'Edit the files of this folder, then call load_extension with the folder name.'
    }),
    ownExtensions: () => ({ dir: deps.extensions().ownDir, extensions: deps.extensions().listOwn() }),
    loadExtension: async (folder) => {
      const outcome = await deps.extensions().loadOwn(folder, LOAD_WAIT_MS)
      if (outcome.state === 'loaded') return { ...outcome, message: 'Loaded. Zak reloads it when its files change. Check get_extension_logs.' }
      if (outcome.state === 'refused') return { ...outcome, message: 'The user refused this extension in Zak. Do not load it again unless they ask.' }
      return { ...outcome, message: 'Zak shows the user what the extension asks for (Extensions page). Ask them to click Allow there, then call load_extension again.' }
    },
    extensionLogs: (folder, clear) => deps.extensions().ownLogs(folder, clear),
    resources: () =>
      settings.getTools().resources.enabled
        ? {
            list: (filter) => resources.list(filter),
            tags: () => resources.tags(),
            markdown: (id) => {
              const resource = resources.get(id)
              return resource && resourceMarkdown(resource)
            },
            add: ({ url: raw, title, tags, note, content }) => {
              const url = resourceUrl(raw)
              if (!url) throw new Error('Not a web address (http or https).')
              const existing = resources.byUrl(url)
              if (existing) return resources.update(existing.id, { tags: [...existing.tags, ...(tags ?? [])], ...(existing.note ? {} : { note }) })!
              const added = resources.add({ url, title: title ?? url, tags, note })
              if (content?.trim()) resources.setCopy(added.id, { title: added.title, author: '', content: content.trim(), images: [] })
              return resources.byUrl(url)!
            },
            update: (id, patch) => resources.update(id, patch)
          }
        : null
  }
}
