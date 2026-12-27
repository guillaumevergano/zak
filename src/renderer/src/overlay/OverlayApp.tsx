import { useEffect, useState, type FormEvent } from 'react'
import type { FolderInfo, OverlayRequest } from '@shared/types'
import { Actions, Field, inputClass, Popover } from './Popover'
import { EmojiField } from './EmojiField'
import { Suggestions } from './Suggestions'
import { FindBar } from './FindBar'
import { PermissionPrompt } from './PermissionPrompt'
import { SavePasswordPrompt } from './SavePasswordPrompt'
import { HttpAuthPrompt } from './HttpAuthPrompt'
import { PasskeyNotice } from './PasskeyNotice'
import { Launcher } from './Launcher'
import { SpacesMenu } from './SpacesMenu'
import { DownloadsPanel } from './DownloadsPanel'
import { TranslationBubble } from './TranslationBubble'
import { ScreenshotPicker } from './ScreenshotPicker'
import { ScreenshotToast } from './ScreenshotToast'
import { RecordSetup } from './RecordSetup'
import { ScreenSharePicker } from './ScreenSharePicker'
import { ColorsToast } from './ColorsToast'
import { ResourceToast } from './ResourceToast'
import { t } from '@shared/i18n'

const api = window.zak

/**
 * Root of the overlay view (`#overlay`): a transparent layer over the whole window that shows one
 * popover at a time. A click outside it, or Esc, closes it.
 */
export function OverlayApp(): JSX.Element {
  const [request, setRequest] = useState<OverlayRequest | null>(null)
  // Bumped on each request so the form starts fresh.
  const [serial, setSerial] = useState(0)
  const [folders, setFolders] = useState<FolderInfo[]>([])

  useEffect(
    () =>
      api.on('overlay:show', (next) => {
        setRequest(next)
        // Suggestions update while typing: keep the same component.
        if (next?.kind !== 'suggestions') setSerial((n) => n + 1)
        if (next?.kind === 'favorite-editor') void api.invoke('sidebar:getState').then((s) => setFolders(s.folders))
      }),
    []
  )

  const close = (): void => {
    setRequest(null)
    void api.invoke('overlay:close')
  }

  useEffect(() => {
    // The permission prompt answers Esc itself (dismissed, not hidden: it would come back).
    const own = ['permission', 'http-auth', 'passkey', 'save-password', 'suggestions', 'translation', 'screenshot', 'screenshot-done', 'record-setup', 'screen-share', 'colors-toast', 'resource-toast']
    if (!request || own.includes(request.kind)) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [request])

  if (!request) return <div className="fixed inset-0" onMouseDown={close} />

  // Framed panels: the view is exactly their size, nothing around to click.
  if (request.kind === 'suggestions') return <Suggestions request={request} />
  if (request.kind === 'find') return <FindBar key={serial} request={request} />
  if (request.kind === 'permission') return <PermissionPrompt key={serial} request={request} />
  if (request.kind === 'http-auth') return <HttpAuthPrompt key={serial} request={request} />
  if (request.kind === 'passkey') return <PasskeyNotice key={serial} request={request} />
  if (request.kind === 'save-password') return <SavePasswordPrompt key={serial} request={request} />
  if (request.kind === 'translation') return <TranslationBubble key={serial} request={request} />
  if (request.kind === 'screenshot') return <ScreenshotPicker key={serial} />
  if (request.kind === 'screenshot-done') return <ScreenshotToast key={serial} request={request} />
  if (request.kind === 'record-setup') return <RecordSetup key={serial} />
  if (request.kind === 'screen-share') return <ScreenSharePicker key={serial} request={request} />
  if (request.kind === 'resource-toast') return <ResourceToast key={serial} request={request} />
  if (request.kind === 'colors-toast') return <ColorsToast key={serial} request={request} />

  return (
    <div className="fixed inset-0" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      {/* Key: a new request starts from a fresh form. */}
      {request.kind === 'favorite-editor' ? (
        <FavoriteEditor key={serial} request={request} folders={folders} onDone={close} />
      ) : request.kind === 'folder-editor' ? (
        <FolderEditor key={serial} request={request} onDone={close} />
      ) : request.kind === 'launcher' ? (
        <Launcher key={serial} />
      ) : request.kind === 'spaces' ? (
        <SpacesMenu key={serial} request={request} />
      ) : (
        <DownloadsPanel key={serial} request={request} />
      )}
    </div>
  )
}

/** Adds http(s) when missing, like the omnibox. */
function normalizeUrl(input: string): string {
  const text = input.trim()
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return text
  return `https://${text}`
}

function FavoriteEditor(props: {
  request: Extract<OverlayRequest, { kind: 'favorite-editor' }>
  folders: FolderInfo[]
  onDone: () => void
}): JSX.Element {
  const { favoriteId, draft, anchor } = props.request
  const [emoji, setEmoji] = useState(draft.emoji)
  const [image, setImage] = useState(draft.image ?? null)
  const [favicon, setFavicon] = useState(draft.favicon ?? null)
  const [title, setTitle] = useState(draft.title)
  const [url, setUrl] = useState(draft.url)
  const [folderId, setFolderId] = useState(draft.folderId)

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    if (!url.trim()) return
    // Added from a row's « + »: that row (unless filed in a folder instead).
    const input = { title: title.trim() || url.trim(), url: normalizeUrl(url), emoji, image, folderId, favicon, row: folderId === null ? draft.row : undefined }
    void (favoriteId ? api.invoke('favorites:update', favoriteId, input) : api.invoke('favorites:add', input)).then(props.onDone)
  }

  return (
    <Popover anchor={anchor}>
      <form className="flex flex-col gap-3" onSubmit={submit} data-testid="favorite-editor">
        <span className="text-[15px] font-bold text-title">{favoriteId ? t('Modifier le favori') : t('Ajouter aux favoris')}</span>
        <EmojiField
          emoji={emoji}
          favicon={favicon}
          allowNone
          onChange={(next) => {
            setEmoji(next)
            setImage(null)
          }}
          sources={{
            url: url.trim() ? normalizeUrl(url) : '',
            image,
            onSiteIcon: (icon) => {
              setFavicon(icon)
              setEmoji(null)
              setImage(null)
            },
            onImage: (picked) => {
              setImage(picked)
              setEmoji(null)
            }
          }}
        />
        <Field label={t('Titre')}>
          <input
            autoFocus
            data-testid="favorite-title"
            className={inputClass}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onFocus={(e) => e.target.select()}
          />
        </Field>
        <Field label={t('Adresse')}>
          <input
            data-testid="favorite-url"
            className={`${inputClass} font-mono text-[12px]`}
            value={url}
            placeholder={t('exemple.com')}
            onChange={(e) => setUrl(e.target.value)}
            spellCheck={false}
          />
        </Field>
        <Field label={t('Dossier')}>
          <select
            className={inputClass}
            value={folderId ?? ''}
            onChange={(e) => setFolderId(e.target.value === '' ? null : e.target.value)}
          >
            <option value="">{t('Aucun (racine)')}</option>
            {props.folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.emoji ? `${f.emoji} ` : ''}
                {f.name}
              </option>
            ))}
          </select>
        </Field>
        <Actions
          submitLabel={favoriteId ? t('Enregistrer') : t('Ajouter')}
          onCancel={props.onDone}
          onDelete={favoriteId ? () => void api.invoke('favorites:remove', favoriteId).then(props.onDone) : undefined}
        />
      </form>
    </Popover>
  )
}

function FolderEditor(props: { request: Extract<OverlayRequest, { kind: 'folder-editor' }>; onDone: () => void }): JSX.Element {
  const { folderId, draft, anchor } = props.request
  const [emoji, setEmoji] = useState(draft.emoji)
  const [name, setName] = useState(draft.name)

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    if (!name.trim()) return
    const input = { name: name.trim(), emoji }
    void (folderId ? api.invoke('folders:update', folderId, input) : api.invoke('folders:add', input)).then(props.onDone)
  }

  return (
    <Popover anchor={anchor}>
      <form className="flex flex-col gap-3" onSubmit={submit} data-testid="folder-editor">
        <span className="text-[15px] font-bold text-title">{folderId ? t('Modifier le dossier') : t('Nouveau dossier')}</span>
        <EmojiField emoji={emoji} allowNone={false} onChange={setEmoji} />
        <Field label={t('Nom')}>
          <input
            autoFocus
            data-testid="folder-name"
            className={inputClass}
            value={name}
            placeholder={t('Travail, À lire…')}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Actions submitLabel={folderId ? t('Enregistrer') : t('Créer')} onCancel={props.onDone} />
      </form>
    </Popover>
  )
}
