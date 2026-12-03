import { expect, test } from '@playwright/test'
import { activeTabTitle, launch, serve, visit } from './helpers'

test('a page behind an HTTP login asks for a user name and a password, as in Chrome', async () => {
  const expected = 'Basic ' + Buffer.from('guillaume@example.com:s3cret').toString('base64')
  const { server, origin } = await serve((req, res) => {
    if (req.headers.authorization !== expected) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="admin"' })
      res.end()
      return
    }
    res.setHeader('content-type', 'text/html')
    res.end('<title>Tableau de bord</title><h1>Bienvenue</h1>')
  })
  const { app, chrome } = await launch('httpauth')
  try {
    const overlay = (): ReturnType<typeof app.windows>[number] => app.windows().find((p) => p.url().includes('#overlay'))!

    // Cancel: the server's refusal, nothing else.
    await visit(chrome, `${origin}/admin/`)
    await expect(overlay().getByTestId('http-auth-prompt')).toBeVisible()
    await expect(overlay().getByTestId('http-auth-prompt')).toContainText('127.0.0.1')
    await overlay().getByRole('button', { name: 'Annuler' }).click()
    await expect(overlay().getByTestId('http-auth-prompt')).toHaveCount(0)

    // A wrong password asks again; the right one opens the page.
    await visit(chrome, `${origin}/admin/`)
    await overlay().getByTestId('http-auth-username').fill('guillaume@example.com')
    await overlay().getByTestId('http-auth-password').fill('faux')
    await overlay().getByTestId('http-auth-password').press('Enter')
    // Asked again: said so, the name kept, the password to type again.
    await expect(overlay().getByTestId('http-auth-retry')).toBeVisible()
    await expect(overlay().getByTestId('http-auth-username')).toHaveValue('guillaume@example.com')
    await expect(overlay().getByTestId('http-auth-password')).toHaveValue('')
    await overlay().getByTestId('http-auth-password').fill('s3cret')
    await overlay().getByTestId('http-auth-submit').click()
    await expect.poll(() => activeTabTitle(chrome)).toBe('Tableau de bord')
  } finally {
    await app.close()
    server.close()
  }
})
