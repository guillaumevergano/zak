import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { launch } from './helpers'

const overlayOf = (app: ElectronApplication): Page | undefined => app.windows().find((p) => p.url().includes('#overlay'))
const windowAt = (app: ElectronApplication, hash: string): Page | undefined => app.windows().find((p) => p.url().includes(hash))

test('a recording goes to the library of zak://recordings, and can be taken off the list', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'zak-e2e-recordings-'))
  const downloads = mkdtempSync(join(tmpdir(), 'zak-e2e-recordings-downloads-'))
  writeFileSync(join(profile, 'config.json'), JSON.stringify({ general: { downloadDir: downloads } }))
  // Signed in already (the account last known): recording opens straight on its choices.
  writeFileSync(join(profile, 'share-account.json'), JSON.stringify({ email: 'me@example.com', plan: 'free' }))
  const { app, chrome } = await launch('recordings', profile, { ZAK_RECORD_FAKE: '1' })
  try {
    // A recording without the camera.
    await chrome.getByTestId('tool-action-record').click()
    await expect.poll(() => overlayOf(app)?.getByTestId('record-setup').isVisible() ?? false).toBe(true)
    await overlayOf(app)!.getByRole('checkbox', { name: 'Caméra' }).uncheck()
    await overlayOf(app)!.getByRole('button', { name: 'Enregistrer' }).click()
    await expect.poll(() => !!windowAt(app, '#recorder-controls')).toBe(true)
    const controls = windowAt(app, '#recorder-controls')!
    await expect(controls.getByTestId('recorder-time')).toHaveText('0:02', { timeout: 10_000 })
    await controls.getByRole('button', { name: 'Arrêter et enregistrer' }).click()

    // Its thumbnail leads to the library: « Mes vidéos » opens zak://recordings in a tab.
    await expect.poll(() => overlayOf(app)?.getByTestId('screenshot-toast').isVisible() ?? false, { timeout: 10_000 }).toBe(true)
    await overlayOf(app)!.getByRole('button', { name: 'Mes vidéos' }).click()
    await expect.poll(() => app.windows().some((p) => p.url() === 'zak://recordings/')).toBe(true)
    const library = app.windows().find((p) => p.url() === 'zak://recordings/')!

    // The library shows it, with its length.
    const card = library.getByTestId('recording')
    await expect(card).toHaveCount(1)
    await expect(card).toContainText('0:0')

    // Off the list: the file stays in the downloads folder.
    await card.getByRole('button', { name: 'Retirer la vidéo' }).click()
    await card.getByRole('button', { name: 'Retirer de la liste' }).click()
    await expect(library.getByTestId('recording')).toHaveCount(0)
    expect(readdirSync(downloads).some((f) => /\.(mp4|webm)$/.test(f))).toBe(true)
  } finally {
    await app.close()
  }
})

interface FakeShare {
  server: Server
  base: string
  uploads: Map<string, number>
  views: Map<string, number>
  devices: Set<string>
  /** The last code sent to each address. */
  codes: Map<string, string>
  /** Plans of the accounts, by e-mail (missing: free). */
  plans: Map<string, 'free' | 'premium'>
}

/** A stand-in for hellozak.com's sharing service (zak-share), uploads and accounts included. */
async function fakeShareService(): Promise<FakeShare> {
  const uploads = new Map<string, number>()
  const views = new Map<string, number>()
  const devices = new Set<string>()
  const codes = new Map<string, string>()
  const plans = new Map<string, 'free' | 'premium'>()
  /** Installation → the e-mail of its account. */
  const signedIn = new Map<string, string>()
  const videos = new Map<string, { owner: string; ready: boolean }>()
  const limit = 1
  let base = ''
  const read = (req: IncomingMessage): Promise<Buffer> =>
    new Promise((resolve) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => resolve(Buffer.concat(chunks)))
    })
  const server = createServer(async (req, res) => {
    const body = await read(req)
    const device = (req.headers.authorization ?? '').replace('Bearer ', '')
    const json = (status: number, data: unknown): void => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    const email = signedIn.get(device)
    const owner = email ? `account:${email}` : device
    const premium = !!email && plans.get(email) === 'premium'
    const used = (): number => [...videos.values()].filter((v) => v.owner === owner).length
    const quota = (): object => ({
      used: used(),
      limit: premium ? null : limit,
      maxSeconds: premium ? null : 300,
      maxBytes: 400e6,
      plan: premium ? 'premium' : 'free',
      account: email ? { email, plan: plans.get(email) ?? 'free' } : null
    })
    const [url = '', query = ''] = (req.url ?? '').split('?')
    if (req.method === 'PUT' && url.startsWith('/upload/')) {
      uploads.set(url.slice(8), body.length)
      res.writeHead(200).end()
      return
    }
    if (req.method === 'GET' && url === '/api/share/quota') return json(200, quota())
    if (req.method === 'GET' && url === '/api/share/videos') {
      const known = new URLSearchParams(query).get('ids')?.split(',') ?? []
      return json(200, {
        quota: quota(),
        videos: [...videos].filter(([, v]) => v.owner === owner && v.ready).map(([id]) => ({ id, url: `${base}/v/${id}`, views: views.get(id) ?? 0 })),
        gone: known.filter((id) => !videos.get(id)?.ready)
      })
    }
    if (req.method === 'POST' && url === '/api/share/account/login') {
      const address = String((JSON.parse(body.toString()) as { email: string }).email).toLowerCase()
      codes.set(address, String(100000 + codes.size))
      return json(200, { sent: true })
    }
    if (req.method === 'POST' && url === '/api/share/account/verify') {
      const { email: address, code } = JSON.parse(body.toString()) as { email: string; code: string }
      if (codes.get(address.toLowerCase()) !== code) return json(403, { error: 'bad_code' })
      const signed = address.toLowerCase()
      devices.add(device)
      signedIn.set(device, signed)
      for (const video of videos.values()) if (video.owner === device) video.owner = `account:${signed}`
      const plan = plans.get(signed) ?? 'free'
      const count = [...videos.values()].filter((v) => v.owner === `account:${signed}`).length
      return json(200, { quota: { used: count, limit: plan === 'premium' ? null : limit, maxSeconds: plan === 'premium' ? null : 300, maxBytes: 400e6, plan, account: { email: signed, plan } } })
    }
    if (req.method === 'POST' && url === '/api/share/account/logout') {
      signedIn.delete(device)
      return json(200, { quota: {} })
    }
    if (req.method === 'POST' && url === '/api/share/videos') {
      devices.add(device)
      const { size } = JSON.parse(body.toString()) as { size: number }
      if (!email) return json(403, { error: 'account_required', quota: quota() })
      if (!premium && used() >= limit) return json(403, { error: 'quota', quota: quota() })
      const id = `vid${String(videos.size).padStart(7, '0')}`
      videos.set(id, { owner, ready: false })
      return json(200, { id, upload: `${base}/upload/${id}.mp4`, poster: `${base}/upload/${id}.jpg`, url: `${base}/v/${id}`, quota: quota(), size })
    }
    const complete = url.match(/^\/api\/share\/videos\/(\w+)\/complete$/)
    if (req.method === 'POST' && complete) {
      const video = videos.get(complete[1]!)
      if (!video || !uploads.has(`${complete[1]}.mp4`)) return json(409, { error: 'not_uploaded' })
      video.ready = true
      return json(200, { id: complete[1], url: `${base}/v/${complete[1]}`, views: 0, quota: quota() })
    }
    const remove = url.match(/^\/api\/share\/videos\/(\w+)$/)
    if (req.method === 'DELETE' && remove) {
      videos.delete(remove[1]!)
      return json(200, { quota: quota() })
    }
    json(404, { error: 'not_found' })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { server, base, uploads, views, devices, codes, plans }
}

/** zak://account, the tab where one signs in to record. */
async function accountPage(app: ElectronApplication): Promise<Page> {
  await expect.poll(() => app.windows().some((p) => p.url() === 'zak://account/')).toBe(true)
  return app.windows().find((p) => p.url() === 'zak://account/')!
}

/** Signed out, the record icon opens zak://account: an e-mail, then the code; then « Enregistrer mon écran ». */
async function signInFromAccountPage(app: ElectronApplication, service: FakeShare, email: string): Promise<void> {
  const page = await accountPage(app)
  const form = page.getByTestId('account-sign-in')
  await expect(page.locator('h1')).toHaveText('Crée ton compte Zak')
  await form.getByLabel('Adresse e-mail').fill(email)
  await form.getByRole('button', { name: 'Recevoir un code' }).click()
  await form.getByLabel('Code reçu par e-mail').fill(service.codes.get(email.toLowerCase())!)
  await form.getByRole('button', { name: 'Se connecter' }).click()
  await expect(page.getByTestId('account-signed-in')).toContainText(`Compte Zak : ${email}`)
  await page.getByTestId('account-record').click()
}

/** Records two seconds without the camera (signed in first if need be); its thumbnail shows. */
async function recordClip(app: ElectronApplication, chrome: Page, signIn?: { service: FakeShare; email: string }): Promise<void> {
  await chrome.getByTestId('tool-action-record').click()
  if (signIn) await signInFromAccountPage(app, signIn.service, signIn.email)
  await expect.poll(() => overlayOf(app)?.getByTestId('record-setup').isVisible() ?? false).toBe(true)
  await overlayOf(app)!.getByRole('checkbox', { name: 'Caméra' }).uncheck()
  await overlayOf(app)!.getByRole('button', { name: 'Enregistrer' }).click()
  await expect.poll(() => !!windowAt(app, '#recorder-controls')).toBe(true)
  const controls = windowAt(app, '#recorder-controls')!
  await expect(controls.getByTestId('recorder-time')).toHaveText('0:02', { timeout: 10_000 })
  await controls.getByRole('button', { name: 'Arrêter et enregistrer' }).click()
  await expect.poll(() => overlayOf(app)?.getByTestId('screenshot-toast').isVisible() ?? false, { timeout: 10_000 }).toBe(true)
}

test('a recording is shared by a link: uploaded, link copied, views shown, quota kept, then no longer shared', async () => {
  const service = await fakeShareService()
  const profile = mkdtempSync(join(tmpdir(), 'zak-e2e-share-'))
  const downloads = mkdtempSync(join(tmpdir(), 'zak-e2e-share-downloads-'))
  writeFileSync(join(profile, 'config.json'), JSON.stringify({ general: { downloadDir: downloads } }))
  const { app, chrome } = await launch('recordings-share', profile, { ZAK_RECORD_FAKE: '1', ZAK_SHARE_API: service.base })
  const record = (): Promise<void> => recordClip(app, chrome)
  try {
    // Recording needs a Zak account: signed out, zak://account signs in first, then records.
    await recordClip(app, chrome, { service, email: 'free@example.com' })

    // From the thumbnail: « Partager un lien » uploads it (and its poster), the link is copied.
    await overlayOf(app)!.getByRole('button', { name: 'Partager un lien' }).click()
    await expect.poll(() => overlayOf(app)?.getByTestId('recording-share').getAttribute('data-state'), { timeout: 15_000 }).toBe('done')
    await expect(overlayOf(app)!.getByTestId('recording-share')).toContainText('Lien copié')
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(`${service.base}/v/vid0000000`)
    expect(service.uploads.get('vid0000000.mp4')).toBeGreaterThan(0)
    expect(service.uploads.get('vid0000000.jpg')).toBeGreaterThan(0)
    expect(service.devices.size).toBe(1)

    // The library shows the link and its views, read from the service, and the quota.
    service.views.set('vid0000000', 3)
    await overlayOf(app)!.getByRole('button', { name: 'Mes vidéos' }).click()
    await expect.poll(() => app.windows().some((p) => p.url() === 'zak://recordings/')).toBe(true)
    const library = app.windows().find((p) => p.url() === 'zak://recordings/')!
    await expect(library.getByTestId('recording-link')).toContainText('/v/vid0000000')
    await expect(library.getByTestId('recording-views')).toHaveText('3 vues')
    await expect(library.getByTestId('share-quota')).toContainText('1 / 1 vidéos partagées')

    // The quota is full: a second recording can't be shared until the first one no longer is.
    await record()
    await library.reload()
    await expect(library.getByTestId('recording')).toHaveCount(2)
    const second = library.getByTestId('recording').first()
    await expect(second.getByRole('button', { name: 'Partager un lien' })).toBeDisabled()

    const first = library.getByTestId('recording').nth(1)
    await first.getByRole('button', { name: 'Ne plus partager' }).click()
    await first.getByRole('button', { name: 'Ne plus partager' }).click()
    await expect(first.getByTestId('recording-link')).toHaveCount(0)
    await expect(library.getByTestId('share-quota')).toContainText('0 / 1 vidéos partagées')
    await expect(second.getByRole('button', { name: 'Partager un lien' })).toBeEnabled()
  } finally {
    await app.close()
    service.server.close()
  }
})

test('signed in to a premium Zak account, sharing has no limit; signed out, recording asks to sign in again', async () => {
  const service = await fakeShareService()
  service.plans.set('me@example.com', 'premium')
  const profile = mkdtempSync(join(tmpdir(), 'zak-e2e-account-'))
  const downloads = mkdtempSync(join(tmpdir(), 'zak-e2e-account-downloads-'))
  writeFileSync(join(profile, 'config.json'), JSON.stringify({ general: { downloadDir: downloads } }))
  const { app, chrome } = await launch('recordings-account', profile, { ZAK_RECORD_FAKE: '1', ZAK_SHARE_API: service.base })
  try {
    // Signed out, the record icon opens zak://account in a tab (no panel over the page).
    await chrome.getByTestId('tool-action-record').click()
    const page = await accountPage(app)
    expect((await overlayOf(app)?.getByTestId('record-setup').count()) ?? 0).toBe(0)
    const form = page.getByTestId('account-sign-in')
    await form.getByLabel('Adresse e-mail').fill('Me@Example.com')
    await form.getByRole('button', { name: 'Recevoir un code' }).click()
    await expect(form).toContainText('Le code est parti à Me@Example.com')

    // Off to the e-mails in another tab, and back: the form still waits for the code.
    const tabs = chrome.getByTestId('tab')
    const count = await tabs.count()
    await tabs.first().click()
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
    // Clicking the record icon again brings the same tab back, not a new one.
    await chrome.getByTestId('tool-action-record').click()
    await expect(tabs).toHaveCount(count)
    await expect(form.getByLabel('Code reçu par e-mail')).toBeVisible()

    // A wrong code is said, the right one signs in; then « Enregistrer mon écran » opens the panel.
    await form.getByLabel('Code reçu par e-mail').fill('999999')
    await form.getByRole('button', { name: 'Se connecter' }).click()
    await expect(form.getByRole('alert')).toHaveText('Ce code n’est pas le bon.')
    await form.getByLabel('Code reçu par e-mail').fill(service.codes.get('me@example.com')!)
    await form.getByRole('button', { name: 'Se connecter' }).click()
    await expect(page.getByTestId('account-signed-in')).toContainText('Compte Zak : me@example.com')
    await page.getByTestId('account-record').click()
    await expect.poll(() => overlayOf(app)?.getByTestId('record-source').count() ?? 0).toBe(1)
    await overlayOf(app)!.keyboard.press('Escape')
    await expect.poll(() => overlayOf(app)?.getByTestId('record-setup').count() ?? 0).toBe(0)

    // Signed in: recording opens straight on its choices.
    await recordClip(app, chrome)
    await recordClip(app, chrome)
    await overlayOf(app)!.getByRole('button', { name: 'Mes vidéos' }).click()
    await expect.poll(() => app.windows().some((p) => p.url() === 'zak://recordings/')).toBe(true)
    const library = app.windows().find((p) => p.url() === 'zak://recordings/')!
    await expect(library.getByTestId('recording')).toHaveCount(2)
    const account = library.getByTestId('share-account')
    await expect(account).toContainText('Compte Zak : me@example.com')
    await expect(account.getByTestId('share-plan')).toHaveText('Premium')
    await expect(library.getByTestId('share-quota')).toContainText('Premium : sans limite')

    // Premium: both are shared, past the free limit of one.
    for (const index of [0, 1]) {
      await library.getByTestId('recording').nth(index).getByRole('button', { name: 'Partager un lien' }).click()
      await expect(library.getByTestId('recording').nth(index).getByTestId('recording-link')).toBeVisible({ timeout: 15_000 })
    }
    await expect(library.getByTestId('share-quota')).toContainText('2 vidéos partagées')

    // Signed out: the videos stay the account's, their links are kept; recording asks to sign in.
    await account.getByRole('button', { name: 'Se déconnecter' }).click()
    await expect(account.getByTestId('account-sign-in')).toBeVisible()
    await expect(library.getByTestId('share-quota')).toHaveCount(0)
    await expect(library.getByTestId('recording-link')).toHaveCount(2)
    await chrome.getByTestId('tool-action-record').click()
    await expect(page.getByTestId('account-sign-in')).toBeVisible()

    // Signed in again from the library.
    await account.getByTestId('account-sign-in').click()
    await account.getByLabel('Adresse e-mail').fill('me@example.com')
    await account.getByRole('button', { name: 'Recevoir un code' }).click()
    await account.getByLabel('Code reçu par e-mail').fill(service.codes.get('me@example.com')!)
    await account.getByRole('button', { name: 'Se connecter' }).click()
    await expect(account.getByTestId('share-plan')).toHaveText('Premium')
  } finally {
    await app.close()
    service.server.close()
  }
})
