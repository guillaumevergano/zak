import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { forceClose, launch, pageAt, serve, visit } from './helpers'

/** A signed-in `codex app-server` that asks for every « Avis » of the page it was given. */
const FAKE_CODEX = String.raw`#!/usr/bin/env node
const fs = require('node:fs')
const path = require('node:path')
const send = (message) => process.stdout.write(JSON.stringify(message) + '\n')
let turns = 0
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  const reply = (result) => send({ id, result })
  if (method === 'account/read') return reply({ account: { type: 'chatgpt', email: 'tester@example.test', planType: 'plus' } })
  if (method === 'model/list') return reply({ data: [] })
  if (method === 'thread/start') return reply({ thread: { id: 'thread-' + (++turns) } })
  if (method !== 'turn/start') { if (id !== undefined) reply({}); return }
  const text = params.input[0].text
  fs.writeFileSync(path.join(path.dirname(process.argv[1]), 'prompt.txt'), text)
  const threadId = params.threadId
  const turn = { id: 'turn-' + threadId, status: 'completed', error: null }
  reply({ turn })
  const tab = Number(/tab="(\d+)"/.exec(text)[1])
  const separate = text.includes('separately')
  const wanted = separate ? /^(L\d+) \| Télécharger/gm : /^(L\d+) \| Avis/gm
  const items = [...text.matchAll(wanted)].map((m) => m[1])
  const fence = '${'```'}'
  const delta = 'Voici les fichiers.\n\n' + fence + 'zak-download\n' + JSON.stringify({ tab, items, zip: !separate, name: 'Avis' }) + '\n' + fence
  send({ method: 'item/agentMessage/delta', params: { threadId, turnId: turn.id, itemId: 'a', delta } })
  send({ method: 'turn/completed', params: { threadId, turn } })
})
`

/** Like many client areas: folded years, « # » links, and a form posted to a new tab. */
const PAGE = `<!doctype html><meta charset="utf-8"><title>Vos documents</title>
<form name="formdoc" target="_blank" action="/document" method="post"><input name="DocName" type="hidden"></form>
<script>function send(n) { document.forms.formdoc.DocName.value = n; document.forms.formdoc.submit() }</script>
<table id="y2027" style="display:none"><tr><td><a href="#" onclick="javascript:send('jan')">Avis du 01/01/2027</a></td></tr></table>
<table><tr><td><a href="#" onclick="send('dec')">Avis du 01/12/2026</a></td></tr>
<tr><td><a href="#" onclick="send('gone')">Avis du 01/11/2026</a></td></tr></table>
<table><tr><td>Facture mai</td><td><a href="/mai.pdf">Télécharger</a></td></tr>
<tr><td>Facture juin</td><td><button onclick="const a = document.createElement('a'); a.href = window.URL.createObjectURL(new Blob(['%PDF juin'], { type: 'application/pdf' })); a.download = 'x.pdf'; a.click()">Télécharger</button></td></tr></table>
<a href="/logout">Se déconnecter</a>`

test('the assistant downloads the documents of a page once the user agrees', async () => {
  let app: ElectronApplication | undefined
  const fakeDir = mkdtempSync(join(tmpdir(), 'zak-e2e-fake-codex-'))
  const downloads = mkdtempSync(join(tmpdir(), 'zak-e2e-downloads-'))
  const fakeBin = join(fakeDir, 'codex')
  writeFileSync(fakeBin, FAKE_CODEX)
  chmodSync(fakeBin, 0o755)
  const profile = mkdtempSync(join(tmpdir(), 'zak-e2e-ai-downloads-'))
  writeFileSync(join(profile, 'config.json'), JSON.stringify({ general: { downloadDir: downloads } }))
  const requests: string[] = []

  const { server, origin } = await serve((request, response) => {
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      if (request.url !== '/' && request.url !== '/favicon.ico') requests.push(`${request.method} ${request.url} ${body}`)
      if (request.url === '/') return response.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'sid=ok; HttpOnly; SameSite=Strict' }).end(PAGE)
      const doc = /^DocName=(jan|dec)$/.exec(body)?.[1] ?? (request.url === '/mai.pdf' ? 'mai' : null)
      const signedIn = request.headers.cookie?.includes('sid=ok')
      if (!doc || !signedIn) return response.writeHead(200, { 'Content-Type': 'text/html' }).end('<title>Introuvable</title>')
      response.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename=document.pdf' }).end(`%PDF ${doc}`)
    })
  })

  try {
    const launched = await launch('ai-downloads', profile, { ZAK_CODEX_BIN: fakeBin })
    app = launched.app
    const { chrome } = launched
    await visit(chrome, `${origin}/`)
    const page = await pageAt(app, `${origin}/`)
    await chrome.getByTestId('ai-toggle').click()
    const sidebar = chrome.getByTestId('ai-sidebar')
    const tabs = await chrome.getByTestId('tab').count()
    const ask = async (text: string): Promise<void> => {
      await expect(sidebar.getByTestId('ai-setup-banner')).toHaveCount(0)
      await sidebar.getByTestId('ai-input').fill(text)
      await sidebar.getByTestId('ai-send').click()
    }

    await test.step('it proposes the files, folded ones too, and downloads nothing yet', async () => {
      await ask('Télécharge tous les avis dans un zip')
      const card = sidebar.getByTestId('ai-action')
      await expect(card).toHaveAttribute('data-status', 'proposed')
      await expect(card.getByRole('listitem')).toHaveText(['Avis du 01-01-2027', 'Avis du 01-12-2026', 'Avis du 01-11-2026'])
      await expect(sidebar.getByTestId('ai-messages')).not.toContainText('zak-download')
      expect(readFileSync(join(fakeDir, 'prompt.txt'), 'utf8')).toContain('Avis du 01/01/2027 | folded')
      expect(requests).toEqual([])
    })

    await test.step('« Télécharger » makes the zip, named after the page, without opening a tab', async () => {
      await sidebar.getByTestId('ai-action-run').click()
      const card = sidebar.getByTestId('ai-action')
      await expect(card).toHaveAttribute('data-status', 'done')
      await expect(card).toContainText('2 fichiers téléchargés')
      // The server answered with a web page: said, never saved as a document.
      await expect(card).toContainText('Non récupérés : Avis du 01-11-2026')
      expect(readdirSync(downloads)).toEqual(['Avis.zip'])
      const zip = join(downloads, 'Avis.zip')
      expect(execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).trim().split('\n')).toEqual(['Avis du 01-01-2027.pdf', 'Avis du 01-12-2026.pdf'])
      expect(execFileSync('unzip', ['-p', zip], { encoding: 'utf8' })).toBe('%PDF jan%PDF dec')
      expect(requests).toEqual(['POST /document DocName=jan', 'POST /document DocName=dec', 'POST /document DocName=gone'])
      await expect(chrome.getByTestId('tab')).toHaveCount(tabs)
    })

    await test.step('separate files: a plain link, and a file made by the page', async () => {
      await ask('Download the invoices separately')
      const card = sidebar.getByTestId('ai-action').last()
      await expect(card.getByRole('listitem')).toHaveCount(2)
      await card.getByTestId('ai-action-run').click()
      await expect(card).toHaveAttribute('data-status', 'done')
      await expect(card).toContainText('2 fichiers téléchargés')
      expect(readdirSync(downloads).sort()).toEqual(['Avis.zip', 'Facture juin.pdf', 'Facture mai.pdf'])
      expect(readFileSync(join(downloads, 'Facture juin.pdf'), 'utf8')).toBe('%PDF juin')
    })

    await test.step('a document opened by hand gets its form too', async () => {
      requests.length = 0
      await page.evaluate(() => (document.querySelectorAll('a')[1] as HTMLElement).click())
      await expect(chrome.getByTestId('tab')).toHaveCount(tabs + 1)
      await expect.poll(() => requests).toContain('POST /document DocName=dec')
      expect(requests.some((r) => r.startsWith('GET /document'))).toBe(false)
    })
  } finally {
    if (app) await forceClose(app)
    server.closeAllConnections()
    server.close()
  }
  expect(existsSync(join(downloads, 'Avis.zip'))).toBe(true)
})
