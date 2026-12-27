import { randomBytes } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { join } from 'node:path'
import { net } from 'electron'
import { t } from '@shared/i18n'
import type { ResourceKind } from '@shared/resources'
import type { ShareAccount, ShareQuota } from '@shared/recordings'
import { getLang } from '@shared/i18n'

/** Zak's sharing service (zak-share, in the private repo AgenceBaltazare/zak-site); tests point it at a fake one. */
const API = (process.env['ZAK_SHARE_API'] ?? 'https://hellozak.com').replace(/\/$/, '')
/** End-to-end tests never reach hellozak.com unless they name a server. */
const DISABLED = !!process.env['ZAK_E2E'] && !process.env['ZAK_SHARE_API']

export interface SharedVideo {
  id: string
  url: string
}

interface Created {
  id: string
  upload: string
  poster: string | null
  url: string
  quota: ShareQuota
}

/** What the service answered with an error. */
class ShareError extends Error {
  constructor(
    readonly code: string,
    readonly quota: ShareQuota | null
  ) {
    super(code)
  }
}

/**
 * Sharing a screen recording by a link (CLAUDE.md §6.8), like Loom: the video goes straight to
 * Zak's Cloudflare R2 bucket through an address the service signs, the link is
 * hellozak.com/v/<id>, its views are counted there. This installation is known by a random key
 * made once, kept in the profile (`share-key`), that only lets it manage its own videos. Recording
 * and sharing need a Zak account (an e-mail and a code sent to it); the installation's videos are
 * the account's. Free plan: a few videos shared at once, each a few minutes at most; premium: no
 * limit. The account last known is kept in the profile (`share-account.json`), so that recording
 * works offline and the setup panel opens at once.
 */
export class ZakShare {
  private key: string | null = null

  constructor(private readonly profileDir: string) {}

  /** The quota, or null when the service can't be reached. */
  async quota(): Promise<ShareQuota | null> {
    if (DISABLED) return null
    try {
      return this.remember(await this.call<ShareQuota>('GET', '/api/share/quota', undefined, 5000))
    } catch {
      return null
    }
  }

  /** The account this installation is signed in to: the one known, else asked to the service. */
  async account(): Promise<ShareAccount | null> {
    const known = this.knownAccount()
    if (known) return known
    return (await this.quota())?.account ?? null
  }

  /** The account last known, without asking the service. */
  knownAccount(): ShareAccount | null {
    try {
      const data = JSON.parse(readFileSync(this.accountFile(), 'utf8')) as Partial<ShareAccount>
      return typeof data.email === 'string' ? { email: data.email, plan: data.plan === 'premium' ? 'premium' : 'free' } : null
    } catch {
      return null
    }
  }

  /** What the service says of the account is kept (signed out: forgotten). */
  private remember<T extends ShareQuota>(quota: T): T {
    // An older service says nothing of accounts: nothing to learn.
    if (quota.account === undefined) return quota
    if (quota.account) writeFileSync(this.accountFile(), JSON.stringify(quota.account), { mode: 0o600 })
    else rmSync(this.accountFile(), { force: true })
    return quota
  }

  private accountFile(): string {
    return join(this.profileDir, 'share-account.json')
  }

  /**
   * The shared videos (this installation's, or its account's) and their views, or null when the
   * service can't be reached. `gone`: of the `known` ones, those no longer shared at all (missing
   * from an older service).
   */
  async videos(known: string[] = []): Promise<{ quota: ShareQuota; videos: (SharedVideo & { views: number })[]; gone?: string[] } | null> {
    if (DISABLED) return null
    try {
      const data = await this.call<{ quota: ShareQuota; videos: (SharedVideo & { views: number })[]; gone?: string[] }>(
        'GET',
        `/api/share/videos${known.length ? `?ids=${known.map(encodeURIComponent).join(',')}` : ''}`,
        undefined,
        5000
      )
      this.remember(data.quota)
      return data
    } catch {
      return null
    }
  }

  /** Sends a sign-in code to `email`. Errors in words. */
  async sendCode(email: string): Promise<void> {
    if (DISABLED) throw new Error(t('Le partage n’est pas disponible.'))
    try {
      await this.call('POST', '/api/share/account/login', { email, lang: getLang() }, 15_000)
    } catch (err) {
      throw new Error(explain(err))
    }
  }

  /** The code received: this installation is signed in, its videos go to the account. */
  async verify(email: string, code: string): Promise<ShareQuota> {
    try {
      return this.remember((await this.call<{ quota: ShareQuota }>('POST', '/api/share/account/verify', { email, code })).quota)
    } catch (err) {
      throw new Error(explain(err))
    }
  }

  /** Signed out: the account keeps its videos. */
  async signOut(): Promise<ShareQuota> {
    // Signed out here even if the service can't be told.
    rmSync(this.accountFile(), { force: true })
    try {
      return (await this.call<{ quota: ShareQuota }>('POST', '/api/share/account/logout', {})).quota
    } catch (err) {
      throw new Error(explain(err))
    }
  }

  /**
   * Shares `path` (its first picture as the poster): the link once it is uploaded. Errors are
   * said in words (the quota, too long, offline…).
   */
  async upload(path: string, title: string, duration: number, poster: Buffer | null, progress: (fraction: number) => void): Promise<SharedVideo> {
    if (DISABLED) throw new Error(t('Le partage n’est pas disponible.'))
    const size = statSync(path).size
    const mime = path.toLowerCase().endsWith('.webm') ? 'video/webm' : 'video/mp4'
    let created: Created
    try {
      created = await this.call<Created>('POST', '/api/share/videos', { title, mime, size, duration, posterSize: poster?.length ?? 0 })
    } catch (err) {
      throw new Error(explain(err))
    }
    try {
      if (poster && created.poster) await put(created.poster, poster, 'image/jpeg', () => {})
      await put(created.upload, path, mime, progress, size)
      const done = await this.call<{ url: string }>('POST', `/api/share/videos/${created.id}/complete`)
      return { id: created.id, url: done.url }
    } catch (err) {
      // Its place is freed; the service forgets it anyway after a while.
      void this.remove(created.id).catch(() => {})
      throw new Error(explain(err))
    }
  }

  /** A resource's copy online (hellozak.com/r/<id>), its pictures sent like a video, by signed addresses. */
  async shareResource(
    resource: { title: string; url: string; kind: ResourceKind; author: string; markdown: string },
    images: { n: number; mime: string; data: Buffer }[]
  ): Promise<{ id: string; url: string }> {
    if (DISABLED) throw new Error(t('Le partage n’est pas disponible.'))
    let id: string | null = null
    try {
      const created = await this.call<{ id: string; url: string; uploads: { n: number; url: string }[] }>('POST', '/api/share/resources', {
        ...resource,
        images: images.map(({ n, mime, data }) => ({ n, mime, size: data.length }))
      })
      id = created.id
      for (const { n, url } of created.uploads) {
        const image = images.find((i) => i.n === n)
        if (image) await put(url, image.data, image.mime, () => {})
      }
      return await this.call<{ id: string; url: string }>('POST', `/api/share/resources/${id}/complete`)
    } catch (err) {
      if (id) void this.removeResource(id).catch(() => {})
      throw new Error(explainResource(err))
    }
  }

  /** The online copy is deleted, its link stops working. */
  async removeResource(id: string): Promise<void> {
    try {
      await this.call('DELETE', `/api/share/resources/${id}`)
    } catch (err) {
      if (err instanceof ShareError && err.code === 'not_found') return
      throw new Error(explainResource(err))
    }
  }

  /** No longer shared: the video is deleted from the bucket, the link stops working. */
  async remove(id: string): Promise<ShareQuota | null> {
    try {
      return (await this.call<{ quota: ShareQuota }>('DELETE', `/api/share/videos/${id}`)).quota
    } catch (err) {
      // Already gone there: fine.
      if (err instanceof ShareError && err.code === 'not_found') return null
      throw new Error(explain(err))
    }
  }

  private async call<T>(method: string, path: string, body?: unknown, timeout = 30_000): Promise<T> {
    const res = await net.fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.deviceKey()}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout)
    })
    const data = (await res.json().catch(() => ({}))) as { error?: string; quota?: ShareQuota }
    if (!res.ok) throw new ShareError(data.error ?? `http_${res.status}`, data.quota ?? null)
    return data as T
  }

  /** The random key of this installation, made on first use. */
  private deviceKey(): string {
    if (this.key) return this.key
    const file = join(this.profileDir, 'share-key')
    if (existsSync(file)) {
      const key = readFileSync(file, 'utf8').trim()
      if (/^[A-Za-z0-9_-]{32,128}$/.test(key)) return (this.key = key)
    }
    const key = randomBytes(32).toString('base64url')
    writeFileSync(file, key, { mode: 0o600 })
    return (this.key = key)
  }
}

/** An error in the user's words. */
function explain(err: unknown): string {
  if (err instanceof ShareError) {
    const quota = err.quota
    switch (err.code) {
      case 'quota':
        return t('Tu partages déjà {count} vidéos, le maximum gratuit. Arrête d’en partager une pour partager celle-ci.', { count: quota?.limit ?? 5 })
      case 'too_long':
        return t('Une vidéo partagée dure {minutes} min au plus.', { minutes: Math.round((quota?.maxSeconds ?? 300) / 60) })
      case 'account_required':
        return t('Connecte-toi à ton compte Zak pour partager une vidéo.')
      case 'bad_email':
        return t('Cette adresse e-mail ne semble pas valide.')
      case 'too_soon':
        return t('Un code vient de partir. Attends quelques secondes avant d’en demander un autre.')
      case 'too_many_codes':
        return t('Trop de codes demandés. Réessaie dans une heure.')
      case 'mail_failed':
        return t('L’e-mail n’a pas pu partir. Réessaie dans un moment.')
      case 'bad_code':
        return t('Ce code n’est pas le bon.')
      case 'code_expired':
        return t('Ce code a expiré. Demandes-en un nouveau.')
      case 'too_large':
        return t('Cette vidéo est trop lourde pour être partagée.')
      case 'too_many_devices':
        return t('Trop de demandes depuis ta connexion. Réessaie demain.')
      default:
        return t('Le partage n’a pas marché. Réessaie dans un moment.')
    }
  }
  return t('Impossible de joindre hellozak.com. Vérifie ta connexion.')
}

/** The same, for a resource: its own limits. */
function explainResource(err: unknown): string {
  if (err instanceof ShareError) {
    if (err.code === 'resource_quota') return t('Tu as atteint le nombre maximum de ressources en ligne. Retires-en une pour ajouter celle-ci.')
    if (err.code === 'too_large') return t('Cette ressource est trop lourde pour être mise en ligne.')
    if (err.code === 'account_required') return t('Connecte-toi à ton compte Zak pour créer un lien en ligne.')
  }
  return explain(err)
}

/** Sends `source` (a file or bytes) to a signed address, its progress as it goes. */
function put(url: string, source: string | Buffer, type: string, progress: (fraction: number) => void, size?: number): Promise<void> {
  const length = typeof source === 'string' ? (size ?? statSync(source).size) : source.length
  const request = url.startsWith('https:') ? httpsRequest : httpRequest
  return new Promise((resolve, reject) => {
    const req = request(url, { method: 'PUT', headers: { 'Content-Type': type, 'Content-Length': length } }, (res) => {
      res.resume()
      res.on('end', () => (res.statusCode && res.statusCode < 300 ? resolve() : reject(new ShareError('upload', null))))
    })
    req.setTimeout(120_000, () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    if (typeof source !== 'string') {
      req.end(source)
      return
    }
    let sent = 0
    const stream = createReadStream(source)
    stream.on('data', (chunk) => {
      sent += chunk.length
      progress(Math.min(1, sent / length))
    })
    stream.on('error', (err) => req.destroy(err))
    stream.pipe(req)
  })
}
