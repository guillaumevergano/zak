import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { DEFAULT_TOOLS } from '../../src/shared/tools'
import type { SidebarLayout } from '../../src/shared/types'
import { SidebarController } from '../../src/main/sidebar/SidebarController'
import type { FavoritesStore } from '../../src/main/store/favorites'
import type { SettingsStore } from '../../src/main/store/settings'
import type { BrowserWindowHandle, WindowManager } from '../../src/main/windows/WindowManager'

vi.mock('electron', () => ({ clipboard: {}, Menu: {} }))

it('reads shared sidebar data once and broadcasts local and external folding changes once per window', () => {
  let saved: SidebarLayout = { side: 'right', width: 300, collapsed: false, tabs: 'top' }
  const handles = [{}, {}] as BrowserWindowHandle[]
  const windows = Object.assign(new EventEmitter(), { all: () => handles, send: vi.fn(), setTabsPosition: vi.fn() })
  const favorites = { folders: vi.fn(() => []), favorites: vi.fn(() => []) }
  const settings = {
    getSidebar: vi.fn(() => ({ ...saved })),
    getExtensionBar: vi.fn(() => ({ order: [], hidden: [], icons: {} })),
    getTools: vi.fn(() => DEFAULT_TOOLS),
    setSidebar: (patch: Partial<SidebarLayout>) => {
      const next = { ...saved, ...patch }
      if (next.collapsed !== saved.collapsed) {
        saved = next
        sidebar.broadcast()
      }
      return next
    }
  }
  const sidebar = new SidebarController(
    favorites as unknown as FavoritesStore, settings as unknown as SettingsStore, windows as unknown as WindowManager
  )

  sidebar.broadcast()
  vi.clearAllMocks()
  sidebar.setLayout({ collapsed: true }, handles[0])
  expect(settings.getSidebar).toHaveBeenCalledTimes(1)
  expect(favorites.folders).toHaveBeenCalledTimes(1)
  expect(favorites.favorites).toHaveBeenCalledTimes(1)
  expect(settings.getExtensionBar).toHaveBeenCalledTimes(1)
  expect(settings.getTools).toHaveBeenCalledTimes(1)
  const folding = () => windows.send.mock.calls.map(([handle, channel, state]) => [handle, channel, state.layout.collapsed])
  expect(folding()).toEqual([[handles[0], 'sidebar:state', true], [handles[1], 'sidebar:state', false]])

  windows.send.mockClear()
  sidebar.setLayout({ collapsed: true }, handles[1])
  expect(folding()).toEqual([[handles[0], 'sidebar:state', true], [handles[1], 'sidebar:state', true]])

  windows.send.mockClear()
  saved = { ...saved, collapsed: false }
  sidebar.broadcast()
  expect(folding()).toEqual([[handles[0], 'sidebar:state', false], [handles[1], 'sidebar:state', false]])
})
