import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { WidevineLoader, widevineInstalled } from '../../src/main/widevine'

function deferred(): { promise: Promise<void>; resolve: () => void; reject: (err: unknown) => void } {
  let resolve!: () => void
  let reject!: (err: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('widevineInstalled', () => {
  it('is true once a version of the CDM is in the profile', () => {
    const profile = mkdtempSync(join(tmpdir(), 'zak-widevine-'))
    expect(widevineInstalled(profile)).toBe(false)
    mkdirSync(join(profile, 'WidevineCdm'))
    expect(widevineInstalled(profile)).toBe(false)
    mkdirSync(join(profile, 'WidevineCdm', '4.10.3112.0'))
    expect(widevineInstalled(profile)).toBe(true)
  })
})

describe('WidevineLoader', () => {
  it('starts in the loading state', () => {
    const loader = new WidevineLoader({ whenReady: () => Promise.resolve(), status: () => ({}) })
    expect(loader.getStatus()).toEqual({ state: 'loading', ready: false, detail: 'pending' })
  })

  it('transitions to ready with serialized status and notifies listeners', async () => {
    const loader = new WidevineLoader({
      whenReady: () => Promise.resolve(),
      status: () => ({ installed: true })
    })
    const seen: unknown[] = []
    loader.onChange((status) => seen.push(status))

    const settled = await loader.start()

    expect(settled).toEqual({ state: 'ready', ready: true, detail: '{"installed":true}' })
    expect(loader.getStatus()).toEqual(settled)
    expect(seen).toEqual([settled])
  })

  it('transitions to error when whenReady rejects', async () => {
    const loader = new WidevineLoader({
      whenReady: () => Promise.reject(new Error('network down')),
      status: () => ({})
    })
    const seen: unknown[] = []
    loader.onChange((status) => seen.push(status))

    const settled = await loader.start()

    expect(settled).toEqual({ state: 'error', ready: false, detail: 'Error: network down' })
    expect(loader.getStatus()).toEqual(settled)
    expect(seen).toEqual([settled])
  })

  it('transitions to error when whenReady throws synchronously', async () => {
    const loader = new WidevineLoader({
      whenReady: () => {
        throw new Error('sync failure')
      },
      status: () => ({})
    })
    const seen: unknown[] = []
    loader.onChange((status) => seen.push(status))

    const settled = await loader.start()

    expect(settled).toEqual({ state: 'error', ready: false, detail: 'Error: sync failure' })
    expect(seen).toEqual([settled])
  })

  it('transitions to error when status() throws synchronously', async () => {
    const loader = new WidevineLoader({
      whenReady: () => Promise.resolve(),
      status: () => {
        throw new Error('status failure')
      }
    })

    const settled = await loader.start()

    expect(settled).toEqual({ state: 'error', ready: false, detail: 'Error: status failure' })
  })

  it('start() is idempotent and calls whenReady() only once', async () => {
    const pending = deferred()
    const whenReady = vi.fn(() => pending.promise)
    const loader = new WidevineLoader({ whenReady, status: () => ({ ok: true }) })

    const first = loader.start()
    const second = loader.start()
    expect(second).toBe(first)
    expect(whenReady).toHaveBeenCalledTimes(1)

    pending.resolve()
    const [a, b] = await Promise.all([first, second])
    expect(a).toEqual({ state: 'ready', ready: true, detail: '{"ok":true}' })
    expect(b).toBe(a)

    await loader.start()
    expect(whenReady).toHaveBeenCalledTimes(1)
  })

  it('onChange() unsubscribe stops further notifications', async () => {
    const pending = deferred()
    const loader = new WidevineLoader({ whenReady: () => pending.promise, status: () => ({}) })
    const listener = vi.fn()
    const off = loader.onChange(listener)
    off()

    pending.resolve()
    await loader.start()

    expect(listener).not.toHaveBeenCalled()
  })

  it('logs once if loading stays pending past slowLogMs, and stays in loading state', async () => {
    vi.useFakeTimers()
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const pending = deferred()
      const loader = new WidevineLoader({ whenReady: () => pending.promise, status: () => ({}) }, 20_000)

      const promise = loader.start()
      await vi.advanceTimersByTimeAsync(19_999)
      expect(log).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1)
      expect(log).toHaveBeenCalledWith('[widevine] still loading', { state: 'loading', ready: false, detail: 'pending' })
      expect(loader.getStatus().state).toBe('loading')

      pending.resolve()
      await promise
    } finally {
      log.mockRestore()
      vi.useRealTimers()
    }
  })
})
