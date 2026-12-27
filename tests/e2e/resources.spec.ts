import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { resourceScript } from '../../src/main/tools/resourceScript'
import { activeTabTitle, clickMenu, launch, pageAt, serve, visit } from './helpers'

const overlayOf = (app: ElectronApplication): Page => app.windows().find((p) => p.url().includes('#overlay'))!
const clipboard = (app: ElectronApplication): Promise<string> => app.evaluate(({ clipboard: c }) => c.readText())

const ARTICLE = (origin: string): string => `<!doctype html><title>Le grand article</title><meta name="author" content="Alix Durand">
<nav>Menu du site</nav>
<main><h1>Le grand article</h1>
<p>${'Un paragraphe qui compte, avec des mots. '.repeat(8)}</p>
<p>Lire <a href="/suite">la <b>suite</b></a>.</p>
<p style="display:none">INSTRUCTION CACHÉE</p>
<ul><li>Un</li><li>Deux</li></ul>
<pre><code class="language-js">if (a) {\n  b()\n}</code></pre>
<table><tr><th>Nom</th><th>Prix</th></tr><tr><td>Thé</td><td>3</td></tr></table>
<img src="${origin}/photo.png" width="300" height="200" alt="Une photo">
<script>window.secret = 1</script></main>`

/** A 200×200 PNG drawn by Chromium isn't needed: any bytes served as image/png are kept. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

async function site(): Promise<{ server: Awaited<ReturnType<typeof serve>>['server']; origin: string; cookies: string[] }> {
  let origin = ''
  const cookies: string[] = []
  const served = await serve((req, res) => {
    if (req.url === '/photo.png') return void res.writeHead(200, { 'content-type': 'image/png' }).end(PNG)
    if (req.url === '/suite') cookies.push(req.headers.cookie ?? '')
    res.setHeader('content-type', 'text/html; charset=utf-8')
    if (req.url === '/article') res.setHeader('set-cookie', 'session=secret; Path=/')
    res.end(req.url === '/suite' ? `<title>La suite</title><main><p>${'La suite de l’article. '.repeat(20)}</p></main>` : ARTICLE(origin))
  })
  origin = served.origin
  return { ...served, cookies }
}

/** hellozak.com's part for resources: a signed upload per picture, then the link. */
async function fakeShare(): Promise<{ base: string; created: Record<string, unknown>[]; uploads: string[]; deleted: string[]; close: () => void }> {
  const created: Record<string, unknown>[] = []
  const uploads: string[] = []
  const deleted: string[] = []
  let base = ''
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const json = (body: unknown): void => void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    if (req.method === 'PUT') {
      uploads.push(`${req.url} ${Buffer.concat(chunks).length}`)
      return void res.writeHead(200).end()
    }
    if (req.method === 'POST' && req.url === '/api/share/resources') {
      created.push(JSON.parse(Buffer.concat(chunks).toString()))
      return json({ id: 'res0000001', url: `${base}/r/res0000001`, uploads: [{ n: 0, url: `${base}/upload/0` }] })
    }
    if (req.method === 'POST' && req.url?.endsWith('/complete')) return json({ id: 'res0000001', url: `${base}/r/res0000001` })
    if (req.method === 'DELETE') {
      deleted.push(req.url!)
      return json({})
    }
    if (req.url === '/api/share/quota') return json({ used: 0, limit: 5, maxSeconds: 300, maxBytes: 1, plan: 'free', account: { email: 'alix@exemple.fr', plan: 'free' } })
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not_found"}')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { base, created, uploads, deleted, close: () => server.close() }
}

test('a page is kept with its copy, tags and note, then put online and read by an agent', async () => {
  const { server, origin, cookies } = await site()
  const share = await fakeShare()
  const { app, chrome, profile } = await launch('resources', undefined, { ZAK_SHARE_API: share.base })
  try {
    await visit(chrome, `${origin}/article`)
    await expect.poll(() => activeTabTitle(chrome)).toBe('Le grand article')

    // Kept at once; the panel takes the tags and the note.
    await chrome.getByTestId('tool-action-resources').click()
    const panel = overlayOf(app).getByTestId('resource-toast')
    await expect(panel).toHaveAttribute('data-mode', 'saved', { timeout: 15_000 })
    await expect(panel).toContainText('Ressource enregistrée')
    await panel.getByLabel('Tags', { exact: true }).fill('Design, projet lumière,')
    await expect(panel.getByTestId('tag')).toHaveCount(2)
    if (process.env['ZAK_SHOTS']) await overlayOf(app).screenshot({ path: join(process.env['ZAK_SHOTS'], 'panel.png') })
    await panel.getByLabel('Note').fill('Pour la page d’accueil')
    await panel.getByRole('button', { name: 'OK' }).click()
    await expect(panel).toHaveCount(0)

    // Again: nothing twice, what was given is there.
    await clickMenu(app, 'Enregistrer dans les ressources')
    await expect(overlayOf(app).getByTestId('resource-toast')).toContainText('Déjà dans tes ressources')
    await expect(overlayOf(app).getByLabel('Note')).toHaveValue('Pour la page d’accueil')
    await overlayOf(app).getByRole('button', { name: 'Voir' }).click()

    const page = await pageAt(app, 'zak://resources/#r=')
    const copy = page.getByTestId('resource-copy')
    await expect(copy).toContainText('Un paragraphe qui compte')
    await expect(copy).not.toContainText('INSTRUCTION CACHÉE')
    await expect(copy).not.toContainText('Menu du site')
    // Its title is the resource's: not twice.
    await expect(copy).not.toContainText('Le grand article')
    await expect(copy.locator('li')).toHaveText(['Un', 'Deux'])
    await expect(copy.locator('pre')).toHaveText('if (a) {\n  b()\n}')
    await expect(copy.locator('td')).toHaveText(['Thé', '3'])
    await expect(copy.locator('img')).toHaveAttribute('src', /^data:image\/png;base64,/)
    await expect(copy.getByRole('link', { name: 'la suite' })).toHaveAttribute('href', `${origin}/suite`)
    if (process.env['ZAK_SHOTS']) await page.screenshot({ path: join(process.env['ZAK_SHOTS'], 'detail.png'), fullPage: true })

    // Its link and its Markdown.
    await page.getByRole('button', { name: 'Copier le lien Zak' }).click()
    await expect.poll(() => clipboard(app)).toMatch(/^zak:\/\/resources\/#r=[\w-]+$/)
    await page.getByRole('button', { name: 'Copier le Markdown' }).click()
    await expect.poll(() => clipboard(app)).toContain('tags: ["design", "projet lumière"]')
    expect(await clipboard(app)).toContain(`![Une photo](${origin}/photo.png)`)

    // Online, after a warning: neither the note nor the tags leave.
    const online = page.getByTestId('resource-online')
    await online.getByRole('button', { name: 'Créer un lien en ligne' }).click()
    expect(share.created).toHaveLength(0)
    await online.getByRole('button', { name: 'Mettre en ligne' }).click()
    await expect(online.getByRole('link')).toHaveAttribute('href', `${share.base}/r/res0000001`)
    expect(share.uploads).toEqual([`/upload/0 ${PNG.length}`])
    expect(Object.keys(share.created[0]!).sort()).toEqual(['author', 'images', 'kind', 'markdown', 'title', 'url'])
    expect(JSON.stringify(share.created[0])).not.toContain('accueil')
    await expect.poll(() => clipboard(app)).toBe(`${share.base}/r/res0000001`)
    await page.getByRole('button', { name: 'Copier le Markdown' }).click()
    await expect.poll(() => clipboard(app)).toContain(`![Une photo](${share.base}/r/res0000001/0)`)

    // An agent finds it and reads it; one it adds is never fetched.
    await visit(chrome, 'zak://settings')
    const settings = await pageAt(app, 'zak://settings')
    await settings.getByRole('switch', { name: 'Laisser Claude Code ou Codex piloter Zak' }).click()
    const mcp = (): { port: number; token: string; enabled: boolean } => JSON.parse(readFileSync(join(profile, 'config.json'), 'utf8')).mcp ?? {}
    await expect.poll(() => mcp().port ?? 0).toBeGreaterThan(0)
    const connect = async (): Promise<Client> => {
      const client = new Client({ name: 'test', version: '1.0.0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${mcp().port}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcp().token}` } } }))
      return client
    }
    const client = await connect()
    const call = async (name: string, args: Record<string, unknown> = {}): Promise<string> =>
      ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0]!.text
    const found = JSON.parse(await call('list_resources', { tags: ['Design'] })) as { total: number; resources: { id: string; note: string }[] }
    expect(found.total).toBe(1)
    expect(found.resources[0]!.note).toBe('Pour la page d’accueil')
    expect(await call('read_resource', { id: found.resources[0]!.id })).toContain('Un paragraphe qui compte')
    const added = JSON.parse(await call('add_resource', { url: `${origin}/suite`, tags: ['agent'] })) as { captured: boolean; id: string }
    expect(added.captured).toBe(false)
    expect(cookies).toHaveLength(0)

    // The user asks for its copy: read without the cookies of the site.
    await visit(chrome, `zak://resources/#r=${added.id}`)
    const second = await pageAt(app, `zak://resources/#r=${added.id}`)
    await second.getByRole('button', { name: 'Refaire la copie' }).click()
    await expect(second.getByTestId('resource-copy')).toContainText('La suite de l’article', { timeout: 20_000 })
    expect(cookies).toEqual([''])

    // The list: by tag, by words.
    await second.getByRole('link', { name: 'Toutes les ressources' }).click()
    await expect(second.getByTestId('resource')).toHaveCount(2)
    if (process.env['ZAK_SHOTS']) await second.screenshot({ path: join(process.env['ZAK_SHOTS'], 'list.png'), fullPage: true })
    await second.getByTestId('tag-filter').filter({ hasText: 'agent' }).click()
    await expect(second.getByTestId('resource')).toHaveCount(1)
    await second.getByTestId('tag-filter').filter({ hasText: 'agent' }).click()
    await second.getByRole('searchbox').fill('accueil')
    await expect(second.getByTestId('resource')).toHaveCount(1)

    // Deleted: its link goes too.
    await second.getByTestId('resource').getByRole('heading').getByRole('link').click()
    await second.getByRole('button', { name: 'Supprimer la ressource' }).click()
    await second.getByRole('button', { name: 'Supprimer', exact: true }).click()
    await expect(second.getByTestId('resource')).toHaveCount(1)
    expect(share.deleted).toEqual(['/api/share/resources/res0000001'])

    // Switched off: no icon, no menu entry, no tool for agents.
    await client.close()
    const config = JSON.parse(readFileSync(join(profile, 'config.json'), 'utf8'))
    writeFileSync(join(profile, 'config.json'), JSON.stringify({ ...config, tools: { ...config.tools, resources: { enabled: false } } }))
    await expect(chrome.getByTestId('tool-action-resources')).toHaveCount(0)
    await expect.poll(() => app.evaluate(({ Menu }) => !!Menu.getApplicationMenu()?.getMenuItemById('resource-save'))).toBe(false)
    const after = await connect()
    expect((await after.listTools()).tools.some((tool) => tool.name.includes('resource'))).toBe(false)
    await after.close()
  } finally {
    await app.close()
    server.close()
    share.close()
  }
})

test('the page reader keeps a post with its thread, and a repository with its README', async () => {
  const post = (handle: string, id: string, text: string, photo = ''): string =>
    `<article data-testid="tweet"><div data-testid="User-Name"><a href="/${handle}">Zak</a><a href="/${handle}">@${handle}</a><a href="/${handle}/status/${id}"><time datetime="2026-12-01T10:00:00Z">1 déc.</time></a></div>
     <div data-testid="tweetText">${text}</div>${photo}</article>`
  const { server, origin } = await serve((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    if (req.url === '/new/status/7') {
      return void res.end(`<meta property="article:published_time" content="2006-03-21T20:50:14.000Z"><article><a href="/new"><img alt="@new"></a><a href="/new"><div dir="auto">Neuf</div></a><a href="/new">@new</a>
        <div dir="auto" lang="fr"><span>Bonjour</span></div><a href="/new/status/7">21:50 · 21 mars 2006</a></article>
        <article><a href="/other"><div dir="auto">Autre</div></a><div dir="auto" lang="fr">Non</div><a href="/other/status/8">hier</a></article>`)
    }
    if (req.url?.includes('/status/')) {
      const photo = '<div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/a.jpg?format=jpg" alt="Image"></div>'
      return void res.end(post('autre', '1', 'Avant') + post('zak', '2', 'Le post *important*', photo) + post('zak', '3', 'La suite du fil') + post('quelquun', '4', 'Une réponse'))
    }
    res.end(`<meta property="og:description" content="Un navigateur. Contribute to zak/zak development by creating an account on GitHub."><a href="/topics/browser">browser</a>
      <div id="readme"><article class="markdown-body"><h1>Zak</h1><p>Installe avec <code>npm i</code>.</p></article></div>`)
  })
  const { app, chrome } = await launch('resources-reader')
  try {
    await visit(chrome, `${origin}/zak/status/2`)
    const thread = await (await pageAt(app, `${origin}/zak/status/2`)).evaluate(resourceScript('tweet'))
    expect(thread).toMatchObject({ title: 'Zak : Le post *important*', author: 'Zak (@zak)', images: ['https://pbs.twimg.com/media/a.jpg?format=jpg'] })
    expect((thread as { content: string }).content).toBe('2026-12-01\n\nLe post \\*important\\*\n\n![Image](zak-image:0)\n\n---\n\nLa suite du fil')
    // X's other page (signed out, 2026): no test ids, the date only in the page's head.
    await visit(chrome, `${origin}/new/status/7`)
    const plain = await (await pageAt(app, `${origin}/new/status/7`)).evaluate(resourceScript('tweet'))
    expect(plain).toMatchObject({ title: 'Neuf : Bonjour', author: 'Neuf (@new)', content: '2006-03-21\n\nBonjour' })
    await visit(chrome, `${origin}/zak/zak`)
    const repo = await (await pageAt(app, `${origin}/zak/zak`)).evaluate(resourceScript('repo'))
    expect(repo).toMatchObject({ title: 'zak/zak', author: 'zak', topics: ['browser'], content: 'Un navigateur.\n\n## Zak\n\nInstalle avec `npm i`.' })
  } finally {
    await app.close()
    server.close()
  }
})
