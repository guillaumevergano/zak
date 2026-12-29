import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { dialog, type BaseWindow, type DownloadItem, type WebContents } from 'electron'
import { documentNames, type AiPageLink } from '@shared/aiActions'
import { t } from '@shared/i18n'
import { uniquePath, type DownloadsManager } from '../downloads/DownloadsManager'
import { pageOpenInterceptors, postHeaders, type PageOpenRequest } from '../tabs/navigationGuards'
import { clickPageLink } from './pageLinks'
import { ZipWriter } from './zip'

/** Longest wait for a click to open or download something, then for the file itself. */
const CLICK_TIMEOUT_MS = 20_000
const FILE_TIMEOUT_MS = 120_000
const MAX_FILE_BYTES = 200 * 1024 * 1024
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024

/** What the assistant may save: documents, never a program. */
const TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/xml': 'xml',
  'text/xml': 'xml',
  'application/json': 'json',
  'application/rtf': 'rtf',
  'text/csv': 'csv',
  'text/plain': 'txt',
  'text/calendar': 'ics',
  'message/rfc822': 'eml',
  'application/msword': 'doc',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.oasis.opendocument.text': 'odt',
  'application/vnd.oasis.opendocument.spreadsheet': 'ods',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/tiff': 'tiff',
  'image/heic': 'heic',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'video/mp4': 'mp4',
  'application/epub+zip': 'epub'
}
const EXTENSIONS = new Set([...Object.values(TYPES), 'jpeg', 'tif', 'xlsb', 'tsv', 'odp', 'md', 'p7m', 'ofx', 'qif', 'wav', 'mov', 'webm'])

/** The extension to save a file under, or null when it is not a document. */
export function documentExtension(names: string[], mime: string): string | null {
  for (const name of names) {
    const ext = extname(name).slice(1).toLowerCase()
    if (EXTENSIONS.has(ext)) return ext
  }
  return TYPES[mime.split(';')[0]!.trim().toLowerCase()] ?? null
}

/** The file name in a Content-Disposition header ('' when it has none). */
export function dispositionName(header: string): string {
  const encoded = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(header)?.[1]
  if (encoded) {
    try {
      return decodeURIComponent(encoded.trim())
    } catch {
      // Badly encoded: the plain name below.
    }
  }
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(header)
  return (plain?.[1] ?? plain?.[2] ?? '').trim()
}

/** `name`, or `name (2)`… when the archive already has one. */
function uniqueIn(used: Set<string>, base: string, ext: string): string {
  let name = `${base}.${ext}`
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} (${n}).${ext}`
  used.add(name.toLowerCase())
  return name
}

interface FetchedFile {
  data: Buffer
  ext: string
}

type Captured = { request: PageOpenRequest } | { path: string; name: string; mime: string }

export interface PageDownloadJob {
  window: BaseWindow
  wc: WebContents
  token: string
  items: { index: number; link: AiPageLink }[]
  zip: boolean
  name: string
}

export interface PageDownloadResult {
  /** The save dialog was dismissed: nothing was done. */
  dismissed?: boolean
  path: string | null
  failed: string[]
}

/** Clicks the documents the user agreed to, one after the other, and saves what they give. */
export class PageDownloader {
  constructor(
    private readonly options: {
      downloads: Pick<DownloadsManager, 'claims' | 'addFinished'>
      downloadDir: () => string
      askWhereToSave: () => boolean
      isDangerous: (url: string) => boolean
    }
  ) {}

  async run(job: PageDownloadJob, onProgress: (done: number, failed: string[]) => void, signal: AbortSignal): Promise<PageDownloadResult> {
    const { wc, zip } = job
    const pageUrl = wc.getURL()
    const target = await this.target(job)
    if (!target) return { dismissed: true, path: null, failed: [] }
    const session = wc.session
    const temp = await mkdtemp(join(tmpdir(), 'zak-ai-'))
    const archive = zip ? await ZipWriter.create(target) : null
    const names = documentNames(job.items.map((item) => item.link))
    const used = new Set<string>()
    const failed: string[] = []
    let total = 0
    let first: string | null = null
    let finished = false
    try {
      for (const [n, { index, link }] of job.items.entries()) {
        signal.throwIfAborted()
        let file: FetchedFile | null = null
        try {
          file = await this.fetchOne(wc, job.token, index, link, temp, signal)
        } catch {
          signal.throwIfAborted()
        }
        if (file && (total += file.data.length) > MAX_TOTAL_BYTES) throw new Error(t('Ces fichiers sont trop lourds pour être téléchargés ensemble.'))
        if (!file) failed.push(names[n]!)
        else {
          // « Facture.pdf » as a label: its extension is not repeated.
          const base = names[n]!.toLowerCase().endsWith(`.${file.ext}`) ? names[n]!.slice(0, -file.ext.length - 1) : names[n]!
          if (archive) {
            await archive.add(uniqueIn(used, base, file.ext), file.data)
            first = target
          } else {
            const path = uniquePath(target, `${base}.${file.ext}`)
            await writeFile(path, file.data, { flag: 'wx' })
            quarantine(path)
            this.options.downloads.addFinished(session, path, pageUrl, file.data.length)
            first ??= path
          }
        }
        onProgress(n + 1, [...failed])
      }
      if (archive && first) {
        await archive.finish()
        finished = true
        quarantine(target)
        this.options.downloads.addFinished(session, target, pageUrl, (await stat(target)).size)
      }
      return { path: first, failed }
    } finally {
      if (archive && !finished) {
        await archive.abandon()
        await unlink(target).catch(() => undefined)
      }
      await rm(temp, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** The .zip to write, or the folder of the separate files. null: the dialog was dismissed. */
  private async target(job: PageDownloadJob): Promise<string | null> {
    const dir = this.options.downloadDir()
    const zipPath = uniquePath(dir, `${job.name}.zip`)
    if (!this.options.askWhereToSave()) return job.zip ? zipPath : dir
    if (job.zip) return (await dialog.showSaveDialog(job.window, { defaultPath: zipPath })).filePath || null
    return (await dialog.showOpenDialog(job.window, { defaultPath: dir, properties: ['openDirectory', 'createDirectory'] })).filePaths[0] ?? null
  }

  private async fetchOne(wc: WebContents, token: string, index: number, link: AiPageLink, temp: string, signal: AbortSignal): Promise<FetchedFile | null> {
    if (wc.isDestroyed()) return null
    if (link.href) {
      const direct = await this.fetchRequest(wc, { url: link.href }, signal).catch(() => null)
      if (direct) return direct
      signal.throwIfAborted()
    }
    // Not the document itself (a script opens it, or the link leads to a page): click it.
    const captured = await this.click(wc, token, index, temp, signal)
    if ('path' in captured) {
      const ext = documentExtension([captured.name], captured.mime)
      if (!ext || (await stat(captured.path)).size > MAX_FILE_BYTES) return null
      return { data: await readFile(captured.path), ext }
    }
    const { request } = captured
    return request.url === link.href && !request.postBody ? null : this.fetchRequest(wc, request, signal)
  }

  /** What the page would have opened in a tab, read with the page's own session (its cookies). */
  private async fetchRequest(wc: WebContents, { url, postBody }: PageOpenRequest, stop: AbortSignal): Promise<FetchedFile | null> {
    if (!/^https?:/i.test(url) || this.options.isDangerous(url)) return null
    const signal = AbortSignal.any([stop, AbortSignal.timeout(FILE_TIMEOUT_MS)])
    const headers: Record<string, string> = {}
    // Like a link of the page: the full address to its own site only.
    const page = new URL(wc.getURL())
    const sameOrigin = page.origin === new URL(url).origin
    if (sameOrigin || page.protocol === 'http:' || url.startsWith('https:')) headers['Referer'] = sameOrigin ? page.href.split('#')[0]! : `${page.origin}/`
    let body: Buffer | undefined
    if (postBody) {
      const parts = postBody.data.map((part) => ('bytes' in part ? part.bytes : null))
      // A form that sends a file of the computer: not something to replay.
      if (parts.some((part) => part === null)) return null
      body = Buffer.concat(parts as Buffer[])
      headers['Content-Type'] = postHeaders(postBody)
      headers['Origin'] = page.origin
    }
    const response = await wc.session.fetch(url, { method: body ? 'POST' : 'GET', headers, body: body ? new Uint8Array(body) : undefined, credentials: 'include', signal })
    const mime = response.headers.get('content-type') ?? ''
    const ext = documentExtension([dispositionName(response.headers.get('content-disposition') ?? ''), pathOf(response.url || url)], mime)
    // A web page (« session expirée », a viewer…) is never saved as if it were the document.
    if (!response.ok || !response.body || !ext || /^\s*(text\/html|application\/xhtml)/i.test(mime) || this.options.isDangerous(response.url || url)) {
      await response.body?.cancel().catch(() => undefined)
      return null
    }
    const chunks: Uint8Array[] = []
    let size = 0
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length
      if (size > MAX_FILE_BYTES) return null
      chunks.push(chunk)
    }
    return size > 0 ? { data: Buffer.concat(chunks), ext } : null
  }

  /** Clicks, and catches what comes of it: a new tab, a navigation, or a download. */
  private click(wc: WebContents, token: string, index: number, temp: string, signal: AbortSignal): Promise<Captured> {
    return new Promise<Captured>((resolve, reject) => {
      const { claims } = this.options.downloads
      let item: DownloadItem | null = null
      const stop = (): void => {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        pageOpenInterceptors.delete(wc)
        claims.delete(wc)
        if (!wc.isDestroyed()) wc.off('will-navigate', onNavigate)
      }
      const done = (captured: Captured): void => {
        stop()
        resolve(captured)
      }
      const fail = (message: string): void => {
        stop()
        item?.cancel()
        reject(new Error(message))
      }
      const onAbort = (): void => fail('aborted')
      const opened = (request: PageOpenRequest): void => {
        // A document the page made itself: only the page can read it.
        if (request.url.startsWith('blob:')) wc.downloadURL(request.url)
        else done({ request })
      }
      const onNavigate = (event: Electron.Event<Electron.WebContentsWillNavigateEventParams>): void => {
        // A form sent to its own page (ASP.NET…) answers with a download: it goes on. Anywhere
        // else, the tab stays where it is, for the next documents.
        if (event.url.split('#')[0] === wc.getURL().split('#')[0]) return
        event.preventDefault()
        opened({ url: event.url })
      }
      let timer = setTimeout(() => fail('timeout'), CLICK_TIMEOUT_MS)
      signal.addEventListener('abort', onAbort, { once: true })
      pageOpenInterceptors.set(wc, opened)
      wc.on('will-navigate', onNavigate)
      claims.set(wc, (download) => {
        if (!download || item) return fail('blocked')
        item = download
        const path = join(temp, crypto.randomUUID())
        download.setSavePath(path)
        clearTimeout(timer)
        timer = setTimeout(() => fail('timeout'), FILE_TIMEOUT_MS)
        download.once('done', (_e, state) => {
          item = null
          if (state === 'completed') done({ path, name: download.getFilename(), mime: download.getMimeType() })
          else fail(state)
        })
      })
      clickPageLink(wc, token, index).then(
        (clicked) => {
          if (!clicked) fail('page changed')
        },
        () => fail('page changed')
      )
    })
  }
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname
  } catch {
    return ''
  }
}

/** Marks a file as downloaded, as Chromium does for its own downloads (macOS checks it when opened). */
function quarantine(path: string): void {
  if (process.platform !== 'darwin') return
  const time = Math.floor(Date.now() / 1000).toString(16)
  execFile('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${time};Zak;`, path], () => undefined)
}
