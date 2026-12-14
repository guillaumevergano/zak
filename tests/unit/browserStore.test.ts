import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SidebarState, TabInfo } from '../../src/shared/types'
import type { useBrowserStore } from '../../src/renderer/src/store/useBrowserStore'

let store: typeof useBrowserStore

beforeEach(async () => {
  vi.resetModules()
  vi.stubGlobal('window', { zak: {} })
  store = (await import('../../src/renderer/src/store/useBrowserStore')).useBrowserStore
})

afterEach(() => vi.unstubAllGlobals())

it('drops scroll entries of removed tabs and preserves the scroll object otherwise', () => {
  const tabs = [{ id: 1 }, { id: 2 }] as TabInfo[]
  const state = { tabs, activeId: 1, groups: [], splits: [] }
  store.getState().setTabsState(state)
  store.getState().setScroll(1, { top: 50, height: 500, viewport: 100 })
  store.getState().setScroll(2, { top: 25, height: 500, viewport: 100 })
  const before = store.getState().scrolls

  store.getState().setTabsState({ ...state, tabs: [...tabs] })
  expect(store.getState().scrolls).toBe(before)
  store.getState().setTabsState({ ...state, tabs: [tabs[0]!] })
  const after = store.getState().scrolls
  expect(after).not.toBe(before)
  expect(after).toEqual({ 1: before[1] })
  expect(after[1]).toBe(before[1])
})

it('keeps toolbar selections stable across sidebar IPC payloads when their values match', () => {
  const initial: SidebarState = {
    folders: [],
    favorites: [],
    layout: { side: 'right', width: 300, collapsed: false, tabs: 'top' },
    extensionBar: { order: ['one'], hidden: [], icons: { one: '⭐' } },
    tools: ['screenshot']
  }
  store.getState().setSidebar(initial)
  const resized = structuredClone(initial)
  resized.layout.width = 350
  store.getState().setSidebar(resized)
  expect(store.getState().sidebar?.layout.width).toBe(350)
  expect(store.getState().sidebar?.extensionBar).toBe(initial.extensionBar)
  expect(store.getState().sidebar?.tools).toBe(initial.tools)

  resized.extensionBar.icons.one = '🔧'
  resized.tools.push('record')
  store.getState().setSidebar(resized)
  expect(store.getState().sidebar?.extensionBar.icons.one).toBe('🔧')
  expect(store.getState().sidebar?.tools).toEqual(['screenshot', 'record'])
})
