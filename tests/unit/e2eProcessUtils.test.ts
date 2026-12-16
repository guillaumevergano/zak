import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { electronLaunchArgs, forceCloseWithTimeout, killProcessTree } from '../e2e/processUtils'

const CORE_FLAGS = [
  '--enable-unsafe-swiftshader',
  '--do-not-de-elevate',
  '--disable-stack-profiler',
  '--disable-hang-monitor',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding'
]

afterEach(() => {
  vi.useRealTimers()
})

describe('electronLaunchArgs', () => {
  it('adds the -r loader and Windows-only flag on win32, with extra args before root', () => {
    expect(electronLaunchArgs('/app', ['--foo'], 'win32', '/loader.cjs')).toEqual([
      '-r',
      '/loader.cjs',
      ...CORE_FLAGS,
      '--disable-features=TcpPortRandomizationWin',
      '--foo',
      '/app'
    ])
  })

  it.each(['darwin', 'linux'] as const)('omits the Windows-only flag on %s', (platform) => {
    expect(electronLaunchArgs('/app', undefined, platform, '/loader.cjs')).toEqual(['-r', '/loader.cjs', ...CORE_FLAGS, '/app'])
    expect(electronLaunchArgs('/app', ['--foo'], platform, '/loader.cjs')).toEqual(['-r', '/loader.cjs', ...CORE_FLAGS, '--foo', '/app'])
  })

  it('defaults to an existing e2eLoader.cjs path', () => {
    const args = electronLaunchArgs('/app')
    expect(args[0]).toBe('-r')
    expect(args[1]).toMatch(/e2eLoader\.cjs$/)
    expect(existsSync(args[1]!)).toBe(true)
  })
})

describe('killProcessTree', () => {
  it('kills the process tree with taskkill on win32 and always runs the fallback', () => {
    const run = vi.fn()
    const kill = vi.fn()
    const fallback = vi.fn()
    killProcessTree(123, fallback, {
      platform: 'win32',
      execFileSync: run as unknown as typeof execFileSync,
      kill: kill as unknown as typeof process.kill
    })
    expect(run).toHaveBeenCalledWith('taskkill', ['/pid', '123', '/T', '/F'], {
      stdio: 'ignore',
      timeout: 10_000,
      windowsHide: true
    })
    expect(kill).not.toHaveBeenCalled()
    expect(fallback).toHaveBeenCalledTimes(1)
  })

  it.each(['darwin', 'linux'] as const)('kills the process group on %s and always runs the fallback', (platform) => {
    const run = vi.fn()
    const kill = vi.fn()
    const fallback = vi.fn()
    killProcessTree(456, fallback, {
      platform,
      execFileSync: run as unknown as typeof execFileSync,
      kill: kill as unknown as typeof process.kill
    })
    expect(run).not.toHaveBeenCalled()
    expect(kill).toHaveBeenCalledWith(-456, 'SIGKILL')
    expect(fallback).toHaveBeenCalledTimes(1)
  })

  it('still runs the fallback when taskkill throws', () => {
    const run = vi.fn(() => {
      throw new Error('taskkill failed')
    })
    const fallback = vi.fn()
    killProcessTree(789, fallback, {
      platform: 'win32',
      execFileSync: run as unknown as typeof execFileSync,
      kill: vi.fn() as unknown as typeof process.kill
    })
    expect(fallback).toHaveBeenCalledTimes(1)
  })

  it('still runs the fallback when kill throws', () => {
    const kill = vi.fn(() => {
      throw new Error('ESRCH')
    })
    const fallback = vi.fn()
    killProcessTree(789, fallback, {
      platform: 'darwin',
      execFileSync: vi.fn() as unknown as typeof execFileSync,
      kill: kill as unknown as typeof process.kill
    })
    expect(kill).toHaveBeenCalledWith(-789, 'SIGKILL')
    expect(fallback).toHaveBeenCalledTimes(1)
  })

  it('only runs the fallback when pid is undefined', () => {
    const run = vi.fn()
    const kill = vi.fn()
    const fallback = vi.fn()
    killProcessTree(undefined, fallback, {
      platform: 'win32',
      execFileSync: run as unknown as typeof execFileSync,
      kill: kill as unknown as typeof process.kill
    })
    expect(run).not.toHaveBeenCalled()
    expect(kill).not.toHaveBeenCalled()
    expect(fallback).toHaveBeenCalledTimes(1)
  })

  it.each([0, 1, -5, 1.5])('ignores unsafe pid %s to avoid signaling process groups 0 or -1', (badPid) => {
    const run = vi.fn()
    const kill = vi.fn()
    const fallback = vi.fn()
    killProcessTree(badPid, fallback, {
      platform: 'darwin',
      execFileSync: run as unknown as typeof execFileSync,
      kill: kill as unknown as typeof process.kill
    })
    expect(run).not.toHaveBeenCalled()
    expect(kill).not.toHaveBeenCalled()
    expect(fallback).toHaveBeenCalledTimes(1)
  })
})

describe('forceCloseWithTimeout', () => {
  it('does not kill the app when close() resolves quickly', async () => {
    vi.useFakeTimers()
    const kill = vi.fn(() => true)
    const killTree = vi.fn()
    const app = { close: vi.fn(() => Promise.resolve()), process: () => ({ pid: 42, kill }) }
    await forceCloseWithTimeout(app, { gracefulMs: 8_000, settleMs: 2_000, killTree })
    expect(app.close).toHaveBeenCalledTimes(1)
    expect(killTree).not.toHaveBeenCalled()
    expect(kill).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('kills the tree after gracefulMs and settles after settleMs when close() hangs', async () => {
    vi.useFakeTimers()
    const kill = vi.fn(() => true)
    const killTree = vi.fn((_pid: number | undefined, fallback: () => void) => {
      fallback()
    })
    const app = { close: vi.fn(() => new Promise<void>(() => {})), process: () => ({ pid: 77, kill }) }
    let done = false
    const promise = forceCloseWithTimeout(app, { gracefulMs: 8_000, settleMs: 2_000, killTree }).then(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(7_999)
    expect(killTree).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(killTree).toHaveBeenCalledWith(77, expect.any(Function))
    expect(kill).toHaveBeenCalledWith('SIGKILL')
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(2_000)
    await promise
    expect(done).toBe(true)
  })

  it('settles once close() finishes after the kill, without waiting for settleMs', async () => {
    vi.useFakeTimers()
    let resolveClose!: () => void
    const closePromise = new Promise<void>((resolve) => {
      resolveClose = resolve
    })
    const killTree = vi.fn()
    const app = { close: vi.fn(() => closePromise), process: () => ({ pid: 99, kill: vi.fn(() => true) }) }
    let done = false
    const promise = forceCloseWithTimeout(app, { gracefulMs: 8_000, settleMs: 2_000, killTree }).then(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(8_000)
    expect(killTree).toHaveBeenCalledTimes(1)
    expect(killTree).toHaveBeenCalledWith(99, expect.any(Function))
    resolveClose()
    await vi.advanceTimersByTimeAsync(1)
    await promise
    expect(done).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })
})
