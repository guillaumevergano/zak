import { t } from '@shared/i18n'
import { compareVersions, type ReleaseNote, type UpdateStatus, type UpdatesState } from '@shared/updates'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app, dialog, net } from 'electron'
import { autoUpdater } from 'electron-updater'

const CHECK_EVERY_MS = 6 * 3_600_000
const REPO = 'guillaumevergano/zak'
/** The releases' notes; e2e tests point it at a local file. */
const RELEASES_API = process.env['ZAK_RELEASES_API'] ?? `https://api.github.com/repos/${REPO}/releases?per_page=30`
const NOTES_TTL_MS = 10 * 60_000

/**
 * Updates through GitHub Releases (CLAUDE.md §6.7, electron-updater). Only in a packaged build
 * published with a `publish` config (electron-builder writes `app-update.yml`); otherwise the menu
 * item explains why there is nothing to check. Updates are downloaded in the background, then a
 * restart is offered. Each release must be VMP-signed like any build (docs/RELEASE.md).
 */
export class Updater {
  private readonly enabled = app.isPackaged && existsSync(join(process.resourcesPath, 'app-update.yml'))
  private offered = false
  private status: UpdateStatus = { state: this.enabled ? 'idle' : 'unavailable' }
  private notes: { at: number; releases: ReleaseNote[] } | null = null

  /** `openNotes` shows zak://updates in a tab. */
  constructor(private readonly openNotes: () => void) {
    if (!this.enabled) return
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.logger = console
    autoUpdater.on('update-available', (info) => {
      if (this.status.state !== 'ready') this.status = { state: 'downloading', version: info.version, percent: null }
    })
    autoUpdater.on('download-progress', (progress) => {
      if (this.status.state === 'downloading') this.status = { ...this.status, percent: Math.round(progress.percent) }
    })
    autoUpdater.on('update-downloaded', (info) => {
      this.status = { state: 'ready', version: info.version }
      void this.offerRestart(info.version)
    })
    autoUpdater.on('error', (err) => console.warn('[updates]', err.message))
    setTimeout(() => void this.check(), 15_000)
    setInterval(() => void this.check(), CHECK_EVERY_MS)
  }

  /** « Rechercher les mises à jour… » in the app menu. */
  async checkFromMenu(): Promise<void> {
    if (!this.enabled) {
      await dialog.showMessageBox({
        type: 'info',
        message: t('Mises à jour automatiques indisponibles'),
        detail: app.isPackaged
          ? t("Cette version n'a pas été publiée sur GitHub Releases (voir docs/RELEASE.md).")
          : t('Les mises à jour ne concernent que l’application installée, pas le mode développement.')
      })
      return
    }
    try {
      const result = await autoUpdater.checkForUpdates()
      const latest = result?.updateInfo.version
      if (!latest || latest === app.getVersion()) {
        await dialog.showMessageBox({ type: 'info', message: t('Zak est à jour'), detail: t('Version {version}.', { version: app.getVersion() }) })
      } else {
        const { response } = await dialog.showMessageBox({
          type: 'info',
          buttons: [t('Fermer'), t('Voir les nouveautés')],
          defaultId: 0,
          cancelId: 0,
          message: t('La version {version} se télécharge', { version: latest }),
          detail: t('Vous pourrez redémarrer Zak une fois le téléchargement terminé.')
        })
        if (response === 1) this.openNotes()
      }
    } catch (err) {
      await dialog.showMessageBox({ type: 'error', message: t('Impossible de vérifier les mises à jour'), detail: String(err) })
    }
  }

  private async check(): Promise<void> {
    try {
      await autoUpdater.checkForUpdates()
    } catch {
      // Offline, rate limit…: try again later.
    }
  }

  private async offerRestart(version: string): Promise<void> {
    if (this.offered) return
    this.offered = true
    const { response } = await dialog.showMessageBox({
      type: 'info',
      buttons: [t('Redémarrer maintenant'), t('Voir les nouveautés'), t('Plus tard')],
      defaultId: 0,
      cancelId: 2,
      message: t('Zak {version} est prêt', { version }),
      detail: t('Redémarrez pour l’installer. Sinon, elle s’installera à la prochaine fermeture.')
    })
    if (response === 0) autoUpdater.quitAndInstall()
    else if (response === 1) this.openNotes()
  }

  /** Aide → « Nouveautés de Zak ». */
  showNotes(): void {
    this.openNotes()
  }

  /** zak://updates: the update's state and the notes of every version it brings. */
  async state(): Promise<UpdatesState> {
    const current = app.getVersion()
    const all = await this.releases()
    const upTo = this.status.state === 'downloading' || this.status.state === 'ready' ? this.status.version : null
    let releases = all
    if (all) {
      const newer = all.filter((r) => compareVersions(r.version, current) > 0 && (!upTo || compareVersions(r.version, upTo) <= 0))
      // Nothing waiting: what the installed version brought.
      releases = newer.length ? newer : all.filter((r) => compareVersions(r.version, current) === 0)
    }
    return { current, status: this.status, releases, allUrl: `https://github.com/${REPO}/releases` }
  }

  /** « Redémarrer pour installer » on zak://updates. */
  install(): void {
    if (this.status.state === 'ready') autoUpdater.quitAndInstall()
  }

  /** Published releases (no drafts, no pre-releases), newest first; null when GitHub can't be reached. */
  private async releases(): Promise<ReleaseNote[] | null> {
    if (this.notes && Date.now() - this.notes.at < NOTES_TTL_MS) return this.notes.releases
    try {
      const res = await net.fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' } })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const list = (await res.json()) as { tag_name?: string; body?: string | null; html_url?: string; published_at?: string | null; draft?: boolean; prerelease?: boolean }[]
      const releases = list
        .filter((r) => !r.draft && !r.prerelease && typeof r.tag_name === 'string')
        .map((r) => ({ version: r.tag_name!.replace(/^v/, ''), date: r.published_at ?? null, body: r.body ?? '', url: r.html_url ?? `https://github.com/${REPO}/releases` }))
        .sort((a, b) => compareVersions(b.version, a.version))
      this.notes = { at: Date.now(), releases }
      return releases
    } catch (err) {
      console.warn('[updates] release notes', err instanceof Error ? err.message : err)
      return this.notes?.releases ?? null
    }
  }
}
