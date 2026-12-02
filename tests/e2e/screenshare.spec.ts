import { expect, test } from '@playwright/test'
import { launch, serve, visit } from './helpers'

/** A page that asks to share the screen, like Teams or Tella, and writes the outcome in its title. */
const PAGE = `<title>Partage</title>
<script>
  function share() {
    navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }).then(
      (stream) => { document.title = 'shared ' + stream.getVideoTracks().length; stream.getTracks().forEach((t) => t.stop()) },
      (error) => { document.title = 'refused ' + error.name }
    )
  }
</script>`

test('a page can share the screen: Zak asks what to share, like Chrome', async () => {
  const { server, origin } = await serve((_req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(PAGE)
  })
  const { app, chrome } = await launch('screenshare')
  try {
    const overlay = (): ReturnType<typeof app.windows>[number] => app.windows().find((p) => p.url().includes('#overlay'))!
    const ask = (): Promise<unknown> =>
      app.evaluate(({ webContents }, url) => webContents.getAllWebContents().find((w) => w.getURL().startsWith(url))!.executeJavaScript('share(); 0', true), origin)
    const title = (): Promise<string> =>
      app.evaluate(({ webContents }, url) => webContents.getAllWebContents().find((w) => w.getURL().startsWith(url))?.getTitle() ?? '', origin)

    await visit(chrome, `${origin}/`)
    await expect.poll(title).toBe('Partage')

    // Cancel: the page is told no.
    await ask()
    await expect(overlay().getByTestId('screen-share')).toBeVisible()
    await expect(overlay().getByTestId('screen-share')).toContainText('127.0.0.1')
    await overlay().getByRole('button', { name: 'Annuler' }).click()
    await expect.poll(title).toMatch(/^refused/)

    // A tab of the window (needs no system permission): the page gets a video track.
    await ask()
    await overlay().getByRole('radio', { name: 'Onglet' }).click()
    await overlay().getByTestId('share-source').first().click()
    await overlay().getByTestId('share-confirm').click()
    await expect(overlay().getByTestId('screen-share')).toHaveCount(0)
    await expect.poll(title).toBe('shared 1')
  } finally {
    await app.close()
    server.close()
  }
})
