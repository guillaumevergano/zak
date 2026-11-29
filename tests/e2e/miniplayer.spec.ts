import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, pageAt, serve, visit } from './helpers'

/** A 16:9 <video> fed by an animated canvas; « Lire » is the user starting it. */
const VIDEO_PAGE = `<!doctype html><title>Vidéo</title>
<button id="play" onclick="document.getElementById('v').play()">Lire</button>
<video id="v" width="640" height="360" playsinline></video>
<canvas id="c" width="320" height="180" hidden></canvas>
<script>
  const c = document.getElementById('c'), ctx = c.getContext('2d'), v = document.getElementById('v')
  let n = 0
  setInterval(() => { ctx.fillStyle = 'hsl(' + (n++ * 7 % 360) + ' 70% 50%)'; ctx.fillRect(0, 0, 320, 180) }, 40)
  v.srcObject = c.captureStream(25)
</script>`

/** Zak's floating player: its window (null when there is none) and where the video's page is. */
const player = (app: ElectronApplication): Promise<{ width: number; height: number; onTop: boolean; holdsPage: boolean } | null> =>
  app.evaluate(({ BaseWindow, BrowserWindow, webContents }) => {
    const page = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/video'))
    const browsers = new Set(BrowserWindow.getAllWindows().map((w) => w.id))
    const mini = BaseWindow.getAllWindows().find((w) => !browsers.has(w.id))
    if (!mini) return null
    const { width, height } = mini.getContentBounds()
    const holdsPage = mini.contentView.children.some((v) => 'webContents' in v && (v as Electron.WebContentsView).webContents === page)
    return { width, height, onTop: mini.isAlwaysOnTop(), holdsPage }
  })

const controls = async (app: ElectronApplication): Promise<Page> => {
  await expect.poll(() => app.windows().some((p) => p.url().includes('#miniplayer'))).toBe(true)
  return app.windows().find((p) => p.url().includes('#miniplayer'))!
}

test('a video one leaves plays on in Zak’s rounded floating player, with its own buttons', async () => {
  const { server, origin } = await serve((_req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(VIDEO_PAGE)
  })
  const { app, chrome } = await launch('miniplayer')
  try {
    await visit(chrome, `${origin}/video`)
    const video = await pageAt(app, origin)
    await video.getByRole('button', { name: 'Lire' }).click()
    await expect.poll(() => video.evaluate(() => (document.getElementById('v') as HTMLVideoElement).readyState)).toBeGreaterThan(2)
    const paused = (): Promise<boolean> => video.evaluate(() => (document.getElementById('v') as HTMLVideoElement).paused)
    const tabs = chrome.getByTestId('tab')

    // Leaving the tab: the page moves into a small window on top, the video fills it and plays on.
    await chrome.getByTestId('new-tab').click()
    await expect.poll(() => player(app)).toMatchObject({ onTop: true, holdsPage: true })
    const shown = (await player(app))!
    expect(Math.abs(shown.width / shown.height - 16 / 9)).toBeLessThan(0.05)
    expect(await video.evaluate(() => document.getElementById('v')!.matches('[data-zak-floating]:popover-open'))).toBe(true)
    expect(await paused()).toBe(false)

    // Its buttons: pause, play.
    let buttons = await controls(app)
    await buttons.getByTestId('miniplayer-play').click()
    await expect.poll(paused).toBe(true)
    await buttons.getByTestId('miniplayer-play').click()
    await expect.poll(paused).toBe(false)

    // « Revenir à l'onglet »: the page is back in the window, the player gone, the video in its place.
    await buttons.getByTestId('miniplayer-back').click()
    await expect.poll(() => player(app)).toBeNull()
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
    expect(await video.evaluate(() => document.getElementById('v')!.hasAttribute('data-zak-floating'))).toBe(false)
    expect(await paused()).toBe(false)

    // Clicking the tab itself brings it back too.
    await tabs.nth(1).click()
    await expect.poll(() => player(app)).toMatchObject({ holdsPage: true })
    await tabs.first().click()
    await expect.poll(() => player(app)).toBeNull()

    // Closing the player stops the video; the tab one is on stays.
    await tabs.nth(1).click()
    await expect.poll(() => player(app)).toMatchObject({ holdsPage: true })
    buttons = await controls(app)
    await buttons.getByTestId('miniplayer-close').click()
    await expect.poll(() => player(app)).toBeNull()
    await expect.poll(paused).toBe(true)
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
    // The page is back in its window (hidden), and shows normally when one comes back.
    await tabs.first().click()
    await expect(video.getByRole('button', { name: 'Lire' })).toBeVisible()
  } finally {
    await app.close()
    server.close()
  }
})

/**
 * A site like YouTube: its interface above the player (z-index), the player in a transformed box,
 * and `relayout()` moves the video in the document, as such sites do when their window grows.
 */
const SITE_PAGE = `<!doctype html><title>Site</title>
<header id="bar" style="position:fixed;inset:0 0 auto 0;height:56px;z-index:2000;background:#222;color:#fff">Menu du site</header>
<aside id="next" style="position:fixed;right:0;top:56px;width:200px;z-index:2000;background:#444;color:#fff">À suivre</aside>
<main style="margin-top:56px">
  <button id="play" onclick="document.getElementById('v').play()">Lire</button>
  <div id="box" style="transform:translateZ(0);z-index:1;position:relative"><video id="v" src="/clip.webm" width="640" height="360" playsinline muted loop></video></div>
  <div id="theater" style="transform:translateZ(0);z-index:1;position:relative"></div>
</main>
<script>window.relayout = () => document.getElementById('theater').append(document.getElementById('v'))</script>`

test('the floating player shows the video alone, even when the site moves it, and its bar seeks', async () => {
  const clip = readFileSync(join(__dirname, '../fixtures/media/clip.webm'))
  const { server, origin } = await serve((req, res) => {
    if (req.url !== '/clip.webm') {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(SITE_PAGE)
      return
    }
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '')
    const start = range ? Number(range[1]) : 0
    const end = range?.[2] ? Number(range[2]) : clip.length - 1
    res.writeHead(range ? 206 : 200, {
      'content-type': 'video/webm',
      'accept-ranges': 'bytes',
      'content-length': end - start + 1,
      ...(range ? { 'content-range': `bytes ${start}-${end}/${clip.length}` } : {})
    })
    res.end(clip.subarray(start, end + 1))
  })
  const { app, chrome } = await launch('miniplayer-alone')
  try {
    await visit(chrome, `${origin}/video`)
    const site = await pageAt(app, origin)
    await site.getByRole('button', { name: 'Lire' }).click()
    await expect.poll(() => site.evaluate(() => (document.getElementById('v') as HTMLVideoElement).readyState)).toBeGreaterThan(2)
    const hidden = (): Promise<string[]> => site.evaluate(() => ['bar', 'next', 'play'].map((id) => getComputedStyle(document.getElementById(id)!).visibility))
    /** The video on top of its page (top layer), covering the whole view. */
    const alone = (): Promise<boolean> =>
      site.evaluate(() => {
        const v = document.getElementById('v')!
        const r = v.getBoundingClientRect()
        return v.matches(':popover-open') && r.left === 0 && r.top === 0 && r.width === innerWidth && r.height === innerHeight && getComputedStyle(v).visibility === 'visible'
      })

    await chrome.getByTestId('new-tab').click()
    await expect.poll(() => player(app)).toMatchObject({ holdsPage: true })
    expect(await hidden()).toEqual(['hidden', 'hidden', 'hidden'])
    expect(await alone()).toBe(true)

    // The window grows and the site moves its video: nothing of the site shows, the video is back on top.
    await app.evaluate(({ BaseWindow, BrowserWindow }) => {
      const browsers = new Set(BrowserWindow.getAllWindows().map((w) => w.id))
      BaseWindow.getAllWindows().find((w) => !browsers.has(w.id))!.setSize(960, 540)
    })
    await site.evaluate(() => (window as unknown as { relayout: () => void }).relayout())
    expect(await hidden()).toEqual(['hidden', 'hidden', 'hidden'])
    await expect.poll(alone).toBe(true)

    // The progress bar: the clip lasts 20 s, a click at three quarters goes to 15 s.
    const buttons = await controls(app)
    const bar = buttons.getByTestId('miniplayer-seek')
    await expect(bar).toHaveAttribute('aria-valuemax', '20')
    await site.evaluate(() => (document.getElementById('v') as HTMLVideoElement).pause())
    const box = (await bar.boundingBox())!
    await bar.click({ position: { x: box.width * 0.75, y: box.height / 2 } })
    await expect.poll(() => site.evaluate(() => (document.getElementById('v') as HTMLVideoElement).currentTime)).toBeCloseTo(15, 0)
    await expect(buttons.getByTestId('miniplayer-time')).toHaveText(/^0:1[45]$/)

    // Back in its tab, the site is whole again.
    await buttons.getByTestId('miniplayer-back').click()
    await expect.poll(() => player(app)).toBeNull()
    expect(await hidden()).toEqual(['visible', 'visible', 'visible'])
  } finally {
    await app.close()
    server.close()
  }
})
