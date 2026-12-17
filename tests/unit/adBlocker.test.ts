import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Session } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  app: { getPath: vi.fn(), on: vi.fn() },
  net: { fetch: vi.fn() },
  webContents: { getAllWebContents: () => [] },
  engine: { deserialize: vi.fn(), fromLists: vi.fn() }
}))
vi.mock('electron', () => ({ app: mocks.app, net: mocks.net, webContents: mocks.webContents }))
vi.mock('@ghostery/adblocker-electron', () => ({ ElectronBlocker: mocks.engine, adsAndTrackingLists: [] }))

function session() {
  const hooks = { onBeforeRequest: vi.fn(), onHeadersReceived: vi.fn() }
  return { hooks, value: { webRequest: hooks } as unknown as Session }
}

const engine = (bytes: string) => ({
  onBeforeRequest: vi.fn(),
  onHeadersReceived: vi.fn(),
  serialize: () => Buffer.from(bytes)
})

describe('ad blocker startup', () => {
  let directory: string
  let cache: string

  beforeEach(async () => {
    vi.resetModules()
    vi.resetAllMocks()
    directory = await mkdtemp(join(tmpdir(), 'zak-adblock-'))
    mocks.app.getPath.mockReturnValue(directory)
    const lists = ['https://easylist-downloads.adblockplus.org/liste_fr.txt', 'https://filters.adtidy.org/extension/ublock/filters/16.txt']
    const hash = createHash('sha1').update(lists.join('\n')).digest('hex').slice(0, 8)
    cache = join(directory, `adblock-engine-${hash}.bin`)
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('installs both request hooks synchronously in every session while the first download is pending', async () => {
    const { enableAdBlocker } = await import('../../src/main/adblock/AdBlocker')
    const download = Promise.withResolvers<ReturnType<typeof engine>>()
    mocks.engine.fromLists.mockReturnValue(download.promise)
    const main = session()
    const privateWindow = session()
    const guarded = { url: 'https://example.test/guarded', resourceType: 'mainFrame' }
    const allowed = { url: 'https://example.test/allowed', resourceType: 'mainFrame' }
    const guard = vi.fn((details) => details.url === guarded.url)
    const mainReady = enableAdBlocker(main.value, guard)
    const privateReady = enableAdBlocker(privateWindow.value, guard)
    expect(mocks.app.on).toHaveBeenCalledExactlyOnceWith('web-contents-created', expect.any(Function))
    for (const { hooks } of [main, privateWindow]) {
      const before = hooks.onBeforeRequest.mock.lastCall![1]
      const headers = hooks.onHeadersReceived.mock.lastCall![1]
      const callback = vi.fn()
      before(guarded, callback)
      before(allowed, callback)
      headers(allowed, callback)
      expect(callback.mock.calls).toEqual([[{ cancel: true }], [{}], [{}]])
    }

    const fresh = engine('fresh')
    download.resolve(fresh)
    await Promise.all([mainReady, privateReady])
    expect(mocks.engine.fromLists).toHaveBeenCalledTimes(1)
    const callback = vi.fn()
    main.hooks.onBeforeRequest.mock.lastCall![1](allowed, callback)
    privateWindow.hooks.onHeadersReceived.mock.lastCall![1](allowed, callback)
    expect(fresh.onBeforeRequest).toHaveBeenCalledExactlyOnceWith(allowed, callback)
    expect(fresh.onHeadersReceived).toHaveBeenCalledExactlyOnceWith(allowed, callback)
  })

  it('downloads the lists through Chromium, without cookies', async () => {
    mocks.engine.fromLists.mockResolvedValue(engine('fresh'))
    mocks.net.fetch.mockResolvedValue(new Response('||ads.test^'))
    const { enableAdBlocker } = await import('../../src/main/adblock/AdBlocker')
    await enableAdBlocker(session().value)
    const download = mocks.engine.fromLists.mock.lastCall![0] as (url: string) => Promise<Response>
    expect(await (await download('https://lists.test/a.txt')).text()).toBe('||ads.test^')
    expect(mocks.net.fetch).toHaveBeenCalledExactlyOnceWith('https://lists.test/a.txt', { credentials: 'omit' })
  })

  it('serves a stale cache while refreshing it and switches both hooks to the new engine', async () => {
    const old = engine('old')
    const fresh = engine('new')
    const download = Promise.withResolvers<typeof fresh>()
    await writeFile(cache, 'old')
    await utimes(cache, new Date(0), new Date(0))
    mocks.engine.deserialize.mockReturnValue(old)
    mocks.engine.fromLists.mockReturnValue(download.promise)
    const { enableAdBlocker } = await import('../../src/main/adblock/AdBlocker')
    const { hooks, value } = session()
    await enableAdBlocker(value)
    expect(mocks.engine.deserialize).toHaveBeenCalledExactlyOnceWith(Buffer.from('old'))
    expect(mocks.engine.fromLists).toHaveBeenCalledTimes(1)
    const [before, headers] = [hooks.onBeforeRequest.mock.lastCall![1], hooks.onHeadersReceived.mock.lastCall![1]]
    const details = { url: 'https://example.test/', resourceType: 'mainFrame' }
    const callback = vi.fn()
    before(details, callback)
    headers(details, callback)
    expect(old.onBeforeRequest).toHaveBeenCalledExactlyOnceWith(details, callback)
    expect(old.onHeadersReceived).toHaveBeenCalledExactlyOnceWith(details, callback)

    download.resolve(fresh)
    await expect.poll(() => readFile(cache, 'utf8')).toBe('new')
    before(details, callback)
    headers(details, callback)
    expect(fresh.onBeforeRequest).toHaveBeenCalledExactlyOnceWith(details, callback)
    expect(fresh.onHeadersReceived).toHaveBeenCalledExactlyOnceWith(details, callback)
  })
})
