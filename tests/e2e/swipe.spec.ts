import { expect, test } from '@playwright/test'
import { launch, pageAt, serve, visit } from './helpers'

test('a two-finger swipe on the trackpad goes back and forward', async () => {
  test.skip(process.platform !== 'darwin', 'Two-finger swipe between pages is macOS only (CLAUDE.md §6.7)')
  const { server, origin } = await serve((req, res) => {
    res.setHeader('content-type', 'text/html')
    if (req.url === '/wide') res.end('<title>Wide</title><div style="width: 5000px; height: 300px">wide</div>')
    else res.end(`<title>${req.url === '/two' ? 'Two' : 'One'}</title><div style="height: 2000px">${req.url}</div>`)
  })
  const { app, chrome } = await launch('swipe', undefined, { ZAK_SWIPE: '1' })
  try {
    await visit(chrome, `${origin}/one`)
    await visit(chrome, `${origin}/two`)
    const page = await pageAt(app, `${origin}/two`)
    await expect(page).toHaveTitle('Two')
    const arrow = page.locator('zak-swipe')

    /** Fingers moving sideways (DOM deltaX < 0: towards the left edge = back), then lifted. */
    const swipe = async (dx: number, steps = 12): Promise<void> => {
      await page.mouse.move(300, 200)
      for (let i = 0; i < steps; i++) {
        await page.mouse.wheel(dx, 0)
        await page.waitForTimeout(16)
      }
    }

    // A short swipe: the arrow comes, then goes, nothing happens.
    await swipe(-5, 6)
    await page.waitForTimeout(400)
    await expect(page).toHaveTitle('Two')

    // A vertical scroll: never a swipe.
    await page.mouse.wheel(-3, 120)
    await page.waitForTimeout(400)
    await expect(page).toHaveTitle('Two')

    // The first wheel events of a fresh page already count; the arrow comes in from the edge.
    await page.mouse.move(300, 200)
    for (let i = 0; i < 4; i++) await page.mouse.wheel(-15, 0)
    await expect(arrow).toHaveCount(1)
    await expect(arrow).toHaveCount(0)
    await expect(page).toHaveTitle('Two')
    await page.waitForTimeout(400)

    // Far enough: back.
    await swipe(-25)
    await expect.poll(() => page.title()).toBe('One')

    // And forward again.
    await page.waitForTimeout(400)
    await swipe(25)
    await expect.poll(() => page.title()).toBe('Two')

    // A page that scrolls sideways keeps the gesture for itself.
    await visit(chrome, `${origin}/wide`)
    await expect.poll(() => page.title()).toBe('Wide')
    await page.evaluate(() => scrollTo(600, 0))
    await page.waitForTimeout(400)
    await swipe(-25)
    await page.waitForTimeout(500)
    await expect(page).toHaveTitle('Wide')
  } finally {
    await app.close()
    server.close()
  }
})
