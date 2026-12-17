import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MediaController } from '../../src/main/media/MediaController'
import type { BrowserWindowHandle, WindowManager } from '../../src/main/windows/WindowManager'

function fixture() {
  const contents = {
    id: 1,
    isDestroyed: vi.fn(() => false),
    isCurrentlyAudible: vi.fn(() => false),
    executeJavaScript: vi.fn<(script: string) => Promise<object>>().mockResolvedValue({ media: true, playing: true }),
    isAudioMuted: () => false
  }
  const pages = [contents]
  const tabs = {
    get: (id: number) => pages.find((wc) => wc.id === id),
    webContentsList: vi.fn(() => pages),
    snapshot: vi.fn((id: number) => pages.some((page) => page.id === id)
      ? { title: 'Track', url: 'https://music.test/', favicon: null }
      : undefined)
  }
  const handle = { window: { isDestroyed: () => false }, tabs } as unknown as BrowserWindowHandle
  const windows = Object.assign(new EventEmitter(), { all: () => [handle], send: vi.fn() })
  const media = new MediaController(windows as unknown as WindowManager)
  return { media, windows, handle, tabs, pages, contents }
}

describe('media polling', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('wakes on audio, tracks a paused player, and stops when the tab goes away', async () => {
    const { windows, handle, tabs, pages, contents } = fixture()
    await vi.advanceTimersByTimeAsync(3_000)
    expect(tabs.webContentsList).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)

    contents.isCurrentlyAudible.mockReturnValue(true)
    windows.emit('tabs-changed', handle)
    await vi.advanceTimersByTimeAsync(0)
    expect(tabs.snapshot).toHaveBeenCalledWith(contents.id)
    expect(windows.send).toHaveBeenLastCalledWith(handle, 'media:state', expect.objectContaining({ title: 'Track', playing: true }))
    expect(vi.getTimerCount()).toBe(1)

    contents.isCurrentlyAudible.mockReturnValue(false)
    contents.executeJavaScript.mockResolvedValue({ media: true, playing: false })
    await vi.advanceTimersByTimeAsync(1_500)
    expect(windows.send).toHaveBeenLastCalledWith(handle, 'media:state', expect.objectContaining({ title: 'Track', playing: false }))
    expect(vi.getTimerCount()).toBe(1)

    pages.length = 0
    windows.emit('tabs-changed', handle)
    expect(windows.send).toHaveBeenLastCalledWith(handle, 'media:state', null)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('closes the card: pauses, stays hidden while the sound fades, comes back when the tab plays again', async () => {
    const { media, windows, handle, contents } = fixture()
    contents.isCurrentlyAudible.mockReturnValue(true)
    await media.state(handle)
    await media.act(handle, 'dismiss')
    expect(contents.executeJavaScript.mock.calls.some(([script]) => script.includes('"pause"'))).toBe(true)
    expect(windows.send).toHaveBeenLastCalledWith(handle, 'media:state', null)

    // Electron still reports the sound for a moment after the pause.
    await vi.advanceTimersByTimeAsync(1_500)
    expect(windows.send).toHaveBeenLastCalledWith(handle, 'media:state', null)
    contents.isCurrentlyAudible.mockReturnValue(false)
    contents.executeJavaScript.mockResolvedValue({ media: true, playing: false })
    await vi.advanceTimersByTimeAsync(1_500)
    expect(await media.state(handle)).toBeNull()
    expect(vi.getTimerCount()).toBe(0)

    contents.isCurrentlyAudible.mockReturnValue(true)
    contents.executeJavaScript.mockResolvedValue({ media: true, playing: true })
    windows.emit('tabs-changed', handle)
    await vi.advanceTimersByTimeAsync(0)
    expect(windows.send).toHaveBeenLastCalledWith(handle, 'media:state', expect.objectContaining({ playing: true }))
  })

  it('closes the card of a paused player without touching the page', async () => {
    const { media, windows, handle, contents } = fixture()
    contents.isCurrentlyAudible.mockReturnValue(true)
    await media.state(handle)
    contents.isCurrentlyAudible.mockReturnValue(false)
    contents.executeJavaScript.mockResolvedValue({ media: true, playing: false })
    await media.state(handle)
    contents.executeJavaScript.mockClear()
    await media.act(handle, 'dismiss')
    expect(contents.executeJavaScript).not.toHaveBeenCalled()
    expect(windows.send).toHaveBeenLastCalledWith(handle, 'media:state', null)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not retain a closed window when a media read finishes after closing', async () => {
    const { media, windows, handle, contents } = fixture()
    contents.isCurrentlyAudible.mockReturnValue(true)
    const read = Promise.withResolvers<object>()
    contents.executeJavaScript.mockReturnValue(read.promise)
    const pending = media.state(handle)
    expect(vi.getTimerCount()).toBe(1)
    windows.emit('window-closing', handle)
    read.resolve({ media: true, playing: true })
    await expect(pending).resolves.toBeNull()
    expect(windows.send).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('coalesces reads while a page is slow and refreshes once after tab activity', async () => {
    const { media, windows, handle, contents } = fixture()
    contents.isCurrentlyAudible.mockReturnValue(true)
    const read = Promise.withResolvers<object>()
    contents.executeJavaScript.mockReturnValueOnce(read.promise)
    const pending = media.state(handle)
    windows.emit('tabs-changed', handle)
    windows.emit('tabs-changed', handle)
    await vi.advanceTimersByTimeAsync(4_500)
    expect(contents.executeJavaScript).toHaveBeenCalledTimes(1)
    read.resolve({ media: true, playing: true })
    await pending
    await vi.advanceTimersByTimeAsync(0)
    expect(contents.executeJavaScript).toHaveBeenCalledTimes(2)
  })
})
