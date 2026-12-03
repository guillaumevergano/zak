import { randomBytes } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { join } from 'node:path'
import { net } from 'electron'
import { t } from '@shared/i18n'
import type { ShareQuota } from '@shared/recordings'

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
 * hellozak.com/v/<id>, its views are counted there. No account: this installation is known by a
 * random key made once, kept in the profile (`share-key`), that only lets it manage its own videos.
 * Free plan: a few videos shared at once, each a few minutes at most.
 */
export class ZakShare {
  private key: string | null = null

  constructor(private readonly profileDir: string) {}

  /** The quota, or null when the service can't be reached. */
  async quota(): Promise<ShareQuota | null> {
    if (DISABLED) return null
    try {
      return await this.call<ShareQuota>('GET', '/api/share/quota', undefined, 5000)
    } catch {
      return null
    }
  }

  /** This installation's shared videos and their views, or null when the service can't be reached. */
  async videos(): Promise<{ quota: ShareQuota; videos: (SharedVideo & { views: number })[] } | null> {
    if (DISABLED) return null
    try {
      return await this.call('GET', '/api/share/videos', undefined, 5000)
    } catch {
      return null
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
