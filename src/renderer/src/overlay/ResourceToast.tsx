import { useEffect, useRef, useState } from 'react'
import type { OverlayRequest } from '@shared/types'
import { normalizeTags } from '@shared/resources'
import { t } from '@shared/i18n'
import { TagField } from '../tools/TagField'
import { IconButton, inputClass, PanelHead, panelClass, ToolButton } from '../tools/ui'
import { useFitHeight } from '../tools/useFitHeight'

const api = window.zak

/** How long it stays while nobody touches it. */
const SHOWN_MS = 7000

/**
 * « Ressources » (CLAUDE.md §6.8), in the page's bottom corner without taking the focus: the page
 * is already kept, tags and a note are saved as they are given.
 */
export function ResourceToast({ request }: { request: Extract<OverlayRequest, { kind: 'resource-toast' }> }): JSX.Element {
  const { toast } = request
  const [held, setHeld] = useState(false)
  const [tags, setTags] = useState(toast.mode === 'saved' ? toast.resource.tags : [])
  const [note, setNote] = useState(toast.mode === 'saved' ? toast.resource.note : '')
  const [error, setError] = useState<string | null>(null)
  const savedNote = useRef(note)
  const card = useFitHeight<HTMLDivElement>('resource-toast')
  const frame = `${panelClass} fixed inset-x-0 top-0`
  const id = toast.mode === 'saved' ? toast.resource.id : null

  const saveNote = async (): Promise<void> => {
    if (!id || note === savedNote.current) return
    savedNote.current = note
    await api.invoke('resources:update', id, { note })
  }
  const hide = (): void => {
    // A tag half typed is added when its field loses the focus.
    ;(document.activeElement as HTMLElement | null)?.blur()
    void saveNote().then(() => api.invoke('overlay:hide', 'resource-toast'))
  }

  // Once used (a click, a key), it stays until it is closed.
  useEffect(() => {
    if (held || toast.mode === 'saving') return
    const timer = setTimeout(() => void api.invoke('overlay:hide', 'resource-toast'), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [held, toast.mode])

  // Written as it is typed: the panel can go at any time (another tab, another panel).
  useEffect(() => {
    const timer = setTimeout(() => void saveNote(), 400)
    return () => clearTimeout(timer)
  }, [note])

  if (toast.mode === 'saving') {
    return (
      <div ref={card} role="status" data-testid="resource-toast" data-mode="saving" className={`${frame} flex-row items-center gap-2.5 p-4`}>
        <span className="size-4 shrink-0 animate-spin rounded-full border-2 border-cream-edge border-t-iris motion-reduce:animate-none" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{t('Copie de {host}…', { host: toast.host })}</span>
      </div>
    )
  }
  if (toast.mode === 'error') {
    return (
      <div ref={card} role="alert" data-testid="resource-toast" data-mode="error" className={`${frame} flex-row items-start gap-2.5 p-4`}>
        <p className="m-0 min-w-0 flex-1 text-[12px] leading-[1.6]">{toast.message}</p>
        <IconButton icon="x" label={t('Fermer')} onClick={hide} small />
      </div>
    )
  }

  const { resource } = toast
  return (
    <div
      ref={card}
      role="status"
      data-testid="resource-toast"
      data-mode="saved"
      onPointerDown={() => setHeld(true)}
      onMouseEnter={() => setHeld(true)}
      onFocus={() => setHeld(true)}
      onKeyDown={(e) => e.key === 'Escape' && hide()}
      className={`${frame} gap-3.5 p-5`}
    >
      <PanelHead icon="bookmark" title={toast.existing ? t('Déjà dans tes ressources') : t('Ressource enregistrée')} onClose={hide} className="" />
      <div className="min-w-0">
        <p className="m-0 truncate text-[12px] font-medium" title={resource.title}>
          {resource.title}
        </p>
        <p className="m-0 mt-0.5 text-[11px] text-cream-sub">
          {resource.captured ? resource.host : t('{host} : seule l’adresse est gardée, la page n’a pas pu être lue.', { host: resource.host })}
        </p>
      </div>
      <TagField
        tags={tags}
        suggestions={[...new Set([...normalizeTags(toast.topics), ...toast.tags])]}
        onChange={(next) => {
          setTags(next)
          void api.invoke('resources:update', resource.id, { tags: next })
        }}
      />
      <label className="flex flex-col gap-1.5 text-[11px] text-cream-sub">
        {t('Note')}
        <textarea
          rows={2}
          value={note}
          placeholder={t('Pourquoi tu la gardes, pour quel projet…')}
          onChange={(e) => setNote(e.target.value)}
          className={`${inputClass} resize-none`}
        />
      </label>
      {error && (
        <p role="alert" className="m-0 text-[11px] text-pink-button dark:text-pink-soft">
          {error}
        </p>
      )}
      <div className="flex items-center gap-2">
        <ToolButton kind="primary" onClick={hide}>
          {t('OK')}
        </ToolButton>
        <ToolButton onClick={() => void saveNote().then(() => api.invoke('resources:open', resource.id))}>{t('Voir')}</ToolButton>
        {!toast.existing && (
          <IconButton
            icon="trash-2"
            label={t('Supprimer la ressource')}
            className="ml-auto"
            onClick={() =>
              void api
                .invoke('resources:remove', resource.id)
                .then(() => api.invoke('overlay:hide', 'resource-toast'))
                .catch(() => setError(t('La suppression n’a pas marché.')))
            }
          />
        )}
      </div>
    </div>
  )
}
