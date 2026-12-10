import { existsSync, statSync } from 'node:fs'
import { clipboard, nativeImage, shell } from 'electron'
import { t } from '@shared/i18n'
import { ACCOUNT_PAGE_URL, RECORDINGS_PAGE_URL } from '@shared/ipc'
import { NO_SHARE, type RecordingInfo, type RecordingShare, type RecordingsPageState, type ShareAccount } from '@shared/recordings'
import type { ZakShare } from '../share/ZakShare'
import type { RecordingRow, RecordingsStore } from '../store/recordings'
import type { BrowserWindowHandle, WindowManager } from '../windows/WindowManager'

/**
 * The screen recordings (CLAUDE.md §6.8): the library of zak://recordings, and sharing one by a
 * link (hellozak.com/v/…, ZakShare). An upload's progress goes to every window's thumbnail as it
 * happens; once done the link is copied.
 */
export class Recordings {
  /** Uploads under way or failed (shared ones are in the store). */
  private uploads = new Map<string, RecordingShare>()

  constructor(
    private readonly store: RecordingsStore,
    private readonly sharing: ZakShare,
    private readonly windows: WindowManager
  ) {}

  /** A recording just saved: on the list. */
  add(path: string, duration: number, thumbnail: string | null): RecordingInfo {
    const name = path.split(/[/\\]/).pop() ?? path
    return this.info(this.store.add(path, name, duration, thumbnail))
  }

  info(row: RecordingRow): RecordingInfo {
    const exists = existsSync(row.path)
    const share: RecordingShare =
      this.uploads.get(row.id) ?? (row.shareLink ? { state: 'done', progress: 1, link: row.shareLink, views: row.shareViews, error: null } : NO_SHARE)
    return {
      id: row.id,
      path: row.path,
      name: row.name,
      createdAt: row.createdAt,
      duration: row.duration,
      size: exists ? statSync(row.path).size : 0,
      exists,
      thumbnail: row.thumbnail,
      share
    }
  }

  /**
   * The page, with the views of the shared ones read again, and those no longer shared at all
   * forgotten (a video of the account, after signing out, is still shared: it keeps its link).
   */
  async page(): Promise<RecordingsPageState> {
    const rows = this.store.list()
    const shared = rows.filter((row) => row.shareId)
    let quota = null
    if (shared.length) {
      const remote = await this.sharing.videos(shared.map((row) => row.shareId!))
      if (remote) {
        quota = remote.quota
        const views = new Map(remote.videos.map((video) => [video.id, video.views]))
        const gone = remote.gone ? new Set(remote.gone) : null
        for (const row of shared) {
          const count = views.get(row.shareId!)
          if (count !== undefined) {
            if (count !== row.shareViews) this.store.setViews(row.id, count)
          } else if (gone ? gone.has(row.shareId!) : true) this.store.setShared(row.id, null, null)
        }
      }
    } else quota = await this.sharing.quota()
    return { recordings: this.store.list().map((row) => this.info(row)), quota }
  }

  /** The Zak account this installation is signed in to (needed to record and share), or null. */
  account(): Promise<ShareAccount | null> {
    return this.sharing.account()
  }

  /** Signed in, as far as this computer knows (no network). */
  signedIn(): boolean {
    return this.sharing.knownAccount() !== null
  }

  /** Sends a sign-in code to the address. */
  async sendCode(email: string): Promise<void> {
    await this.sharing.sendCode(email.trim())
  }

  /** Signs in with the code received; this computer's shared videos go to the account. */
  async signIn(email: string, code: string): Promise<ShareAccount | null> {
    return (await this.sharing.verify(email.trim(), code)).account ?? null
  }

  async signOut(): Promise<void> {
    await this.sharing.signOut()
  }

  /** Shares a recording by a link, copied once uploaded. Already shared: the link is copied again. */
  async share(id: string): Promise<void> {
    const row = this.store.get(id)
    if (!row || this.uploads.get(id)?.state === 'uploading') return
    if (row.shareLink) {
      clipboard.writeText(row.shareLink)
      this.publish(id, { state: 'done', progress: 1, link: row.shareLink, views: row.shareViews, error: null })
      return
    }
    this.publish(id, { state: 'uploading', progress: 0, link: null, views: 0, error: null })
    try {
      if (!existsSync(row.path)) throw new Error(t('Le fichier n’est plus là.'))
      const image = row.thumbnail ? nativeImage.createFromDataURL(row.thumbnail) : null
      const poster = image && !image.isEmpty() ? image.toJPEG(80) : null
      let last = 0
      const video = await this.sharing.upload(row.path, row.name.replace(/\.[a-z0-9]+$/i, ''), row.duration, poster, (progress) => {
        // A few updates a second at most.
        if (progress - last < 0.01 && progress < 1) return
        last = progress
        this.publish(id, { state: 'uploading', progress, link: null, views: 0, error: null })
      })
      this.store.setShared(id, video.id, video.url)
      this.uploads.delete(id)
      clipboard.writeText(video.url)
      this.publish(id, { state: 'done', progress: 1, link: video.url, views: 0, error: null })
    } catch (err) {
      const share: RecordingShare = { state: 'error', progress: 0, link: null, views: 0, error: err instanceof Error ? err.message : String(err) }
      this.uploads.set(id, share)
      this.publish(id, share)
    }
  }

  copyLink(id: string): void {
    const link = this.store.get(id)?.shareLink
    if (link) clipboard.writeText(link)
  }

  openLink(id: string, handle: BrowserWindowHandle): void {
    const link = this.store.get(id)?.shareLink
    if (link) handle.tabs.create(link)
  }

  /** No longer shared: the video is deleted from hellozak.com, the recording stays on the list. */
  async unshare(id: string): Promise<void> {
    const row = this.store.get(id)
    if (!row?.shareId) return
    await this.sharing.remove(row.shareId)
    this.store.setShared(id, null, null)
    this.publish(id, NO_SHARE)
  }

  reveal(id: string): void {
    const row = this.store.get(id)
    if (row && existsSync(row.path)) shell.showItemInFolder(row.path)
  }

  async play(id: string): Promise<void> {
    const row = this.store.get(id)
    if (row && existsSync(row.path)) await shell.openPath(row.path)
  }

  /** Off the list, and no longer shared (its place is freed). The file stays. */
  async remove(id: string): Promise<void> {
    await this.unshare(id)
    this.store.remove(id)
    this.uploads.delete(id)
  }

  openPage(handle: BrowserWindowHandle): void {
    handle.tabs.create(RECORDINGS_PAGE_URL)
  }

  /**
   * zak://account, to sign in before recording: a tab of its own, not the panel over the page,
   * which closes as soon as the user switches tabs to read the code in their e-mails. The tab
   * already open is brought back, with what was typed in it.
   */
  openAccount(handle: BrowserWindowHandle): void {
    const open = handle.tabs.webContentsList().find((wc) => wc.getURL().startsWith(ACCOUNT_PAGE_URL))
    if (open) handle.tabs.activate(open.id)
    else handle.tabs.create(ACCOUNT_PAGE_URL)
  }

  private publish(id: string, share: RecordingShare): void {
    if (share.state === 'uploading') this.uploads.set(id, share)
    for (const handle of this.windows.all()) handle.overlay.send('recordings:upload', { id, share })
  }
}
