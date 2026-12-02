import { useEffect, useRef, useState } from 'react'
import type { OverlayRequest } from '@shared/types'
import type { RecordingShare } from '@shared/recordings'
import { t } from '@shared/i18n'
import { IconButton, panelClass, Success, ToolButton } from '../tools/ui'
import { useFitHeight } from '../tools/useFitHeight'

const api = window.zak

/** How long the thumbnail stays (the pointer over it holds it). */
const SHOWN_MS = 6000

/**
 * The screenshot just taken, or the recording just made (CLAUDE.md §6.8), in the page's bottom corner: copied, saved, and
 * draggable into a message or the Finder. It goes away by itself.
 */
export function ScreenshotToast({ request }: { request: Extract<OverlayRequest, { kind: 'screenshot-done' }> }): JSX.Element {
  const [hovered, setHovered] = useState(false)
  const recording = request.recording
  const [share, setShare] = useState<RecordingShare | null>(recording?.share ?? null)
  /** Copied again from here: said only once it is done. */
  const [recopied, setRecopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const card = useFitHeight<HTMLDivElement>('screenshot-done')
  const hide = (): void => void api.invoke('overlay:hide', 'screenshot-done')

  // The recording's upload, as it goes.
  useEffect(() => {
    if (!recording) return
    return api.on('recordings:upload', (upload) => {
      if (upload.id === recording.id) setShare(upload.share)
    })
  }, [recording?.id])

  useEffect(() => {
    // Stays while it uploads (and a little longer once the link is copied).
    if (hovered || share?.state === 'uploading') return
    timer.current = setTimeout(hide, share?.state === 'done' || share?.state === 'error' ? SHOWN_MS * 2 : SHOWN_MS)
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [hovered, share?.state])

  const isMac = navigator.platform.startsWith('Mac')
  const reveal = isMac ? t('Afficher dans le Finder') : t('Afficher dans le dossier')
  const extension = request.name.split('.').pop()?.toUpperCase() ?? ''
  return (
    <div
      ref={card}
      role="status"
      data-testid="screenshot-toast"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`${panelClass} fixed inset-x-0 top-0 gap-3.5 p-4`}
    >
      <div className="flex items-center gap-2.5">
        <img
          // A recording without a picture: an empty frame to drag.
          src={request.preview.length > 40 ? request.preview : undefined}
          alt=""
          title={request.video ? t('Glisse la vidéo dans un message ou un dossier') : t('Glisse l’image dans un message ou un dossier')}
          draggable
          onDragStart={(e) => {
            e.preventDefault()
            api.send('tools:screenshotDrag', null)
          }}
          className="h-[52px] w-[66px] shrink-0 cursor-grab rounded-lg bg-field object-cover"
        />
        <div className="min-w-0 flex-1">
          <Success>{request.video ? t('Vidéo enregistrée') : recopied ? t('Capture copiée à nouveau') : t('Capture copiée')}</Success>
          <h3 className="m-0 mt-[5px] mb-0.5 truncate text-[13px] font-medium" title={request.name}>
            {request.name}
          </h3>
          <p className="m-0 text-[11px] text-cream-sub">{request.video ? t('{format} · Dans tes téléchargements', { format: extension }) : t('Dans tes téléchargements')}</p>
        </div>
        <IconButton icon="x" label={t('Fermer')} onClick={hide} small className="self-start" />
      </div>

      {recording ? (
        <div className="flex flex-col gap-3.5" data-testid="recording-share" data-state={share?.state ?? 'none'}>
          {share && share.state !== 'none' && <ShareStatus id={recording.id} share={share} />}
          <div className="flex flex-wrap items-center gap-2.5">
            {share && (share.state === 'none' || share.state === 'error') && (
              <ToolButton kind="primary" icon="link" onClick={() => void api.invoke('recordings:share', recording.id)}>
                {share.state === 'error' ? t('Réessayer') : t('Partager un lien')}
              </ToolButton>
            )}
            <ToolButton icon="clapperboard" onClick={() => void api.invoke('recordings:open').then(hide)}>
              {t('Mes vidéos')}
            </ToolButton>
            <IconButton icon="folder-open" label={reveal} onClick={() => void api.invoke('tools:screenshotReveal').then(hide)} />
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <ToolButton icon="folder-open" onClick={() => void api.invoke('tools:screenshotReveal').then(hide)}>
            {reveal}
          </ToolButton>
          {!request.video && (
            <IconButton
              icon="copy"
              label={t('Copier la capture')}
              onClick={() => void api.invoke('tools:screenshotCopy').then((done) => setRecopied(done))}
            />
          )}
        </div>
      )}
    </div>
  )
}

/** A recording's link: its upload as it goes, the link once there, or what went wrong. */
function ShareStatus({ id, share }: { id: string; share: RecordingShare }): JSX.Element {
  if (share.state === 'uploading') {
    return (
      <div className="flex items-center gap-2" role="status">
        <span className="text-[11px] text-cream-sub">{t('Envoi de la vidéo…')}</span>
        <span className="h-1 flex-1 overflow-hidden rounded-full bg-field">
          <span className="block h-full rounded-full bg-iris transition-[width]" style={{ width: `${Math.round(share.progress * 100)}%` }} />
        </span>
        <span className="w-9 text-right font-mono text-[10px] text-cream-sub">{Math.round(share.progress * 100)} %</span>
      </div>
    )
  }
  if (share.state === 'done') {
    return (
      <div className="flex items-center gap-2">
        <Success className="min-w-0 flex-1">{t('Lien copié')}</Success>
        <ToolButton icon="copy" onClick={() => void api.invoke('recordings:copyLink', id)}>
          {t('Copier le lien')}
        </ToolButton>
      </div>
    )
  }
  return (
    <p className="m-0 line-clamp-3 text-[11px] text-pink-button dark:text-pink-soft" role="alert">
      {share.error}
    </p>
  )
}
