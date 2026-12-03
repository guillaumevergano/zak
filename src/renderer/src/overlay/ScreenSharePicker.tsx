import { useEffect, useState } from 'react'
import type { OverlayRequest, ShareSource, ShareSources } from '@shared/types'
import { t } from '@shared/i18n'
import { ToolIcon } from '../tools/icons'
import { PanelHead, panelClass, Segmented, Success, Switch, ToolButton } from '../tools/ui'

const api = window.zak

const isMac = navigator.platform.startsWith('Mac')
const isLinux = navigator.platform.startsWith('Linux')

/** The site's name as the picker shows it (« teams.microsoft.com »). */
function hostOf(origin: string): string {
  try {
    return new URL(origin).host || origin
  } catch {
    return origin
  }
}

/**
 * A page asks to share the screen (getDisplayMedia: Teams, Meet, Tella…), like Chrome's picker:
 * a screen, a window or a tab of this window, and the sound when the page asks for it.
 * Esc, « Annuler » or a click around refuse; Enter shares.
 */
export function ScreenSharePicker(props: { request: Extract<OverlayRequest, { kind: 'screen-share' }> }): JSX.Element {
  const { requestId, origin, audio: audioRequested } = props.request
  const [list, setList] = useState<ShareSources | null>(null)
  const [kind, setKind] = useState<ShareSource['kind']>('screen')
  const [sourceId, setSourceId] = useState<string | null>(null)
  const [audio, setAudio] = useState(true)

  useEffect(() => {
    void api.invoke('screenShare:sources', requestId).then((found) => {
      setList(found)
      // Without the screen permission, only tabs can be shared.
      const usable = found.sources.filter((s) => s.kind === 'tab' || found.screen === 'granted' || !isMac)
      const first = usable[0]
      if (first) {
        setKind(first.kind)
        setSourceId(first.id)
      }
    })
  }, [requestId])

  const sources = list?.sources ?? []
  const selected = sources.find((s) => s.id === sourceId) ?? null
  const screenDenied = isMac && list !== null && list.screen !== 'granted'
  const blocked = selected !== null && selected.kind !== 'tab' && screenDenied
  const canShare = selected !== null && !blocked
  // The sound of a tab, or the computer's (not on Linux).
  const audioPossible = audioRequested && selected !== null && (selected.kind === 'tab' || !isLinux)

  const cancel = (): void => void api.invoke('screenShare:answer', requestId, null)
  const share = (): void => {
    if (!canShare) return
    void api.invoke('screenShare:answer', requestId, { sourceId: selected.id, audio: audioPossible && audio })
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') cancel()
      else if (e.key === 'Enter') share()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const kinds = new Set(sources.map((s) => s.kind))
  const shown = sources.filter((s) => s.kind === kind)
  const showKind = (next: ShareSource['kind']): void => {
    setKind(next)
    const first = sources.find((s) => s.kind === next)
    if (first && selected?.kind !== next) setSourceId(first.id)
  }

  return (
    <div className="fixed inset-0 flex items-center justify-center bg-[rgb(25_15_27/0.55)] p-4" onMouseDown={(e) => e.target === e.currentTarget && cancel()}>
      <section role="dialog" aria-label={t('Partager ton écran')} data-testid="screen-share" className={`${panelClass} max-h-full w-[430px] max-w-full`}>
        <div className="flex min-h-0 flex-col p-5">
          <PanelHead icon="monitor" title={t('Partager ton écran')} onClose={cancel} className="mb-2" />
          <p className="mt-0 mb-4 text-[12px] leading-[1.6] text-cream-sub">{t('{site} veut voir le contenu de ton écran.', { site: hostOf(origin) })}</p>

          {screenDenied && kind !== 'tab' && (
            <div role="alert" className="mb-3.5 flex flex-col items-start gap-2.5 rounded-[10px] border border-cream-edge bg-raised p-3 text-[12px] leading-[1.6]">
              {t('Pour partager un écran ou une fenêtre, autorise Zak dans Réglages Système → Confidentialité et sécurité → Enregistrement de l’écran, puis relance Zak. Un onglet se partage sans cela.')}
              <ToolButton onClick={() => void api.invoke('record:openPrivacy', 'screen')}>{t('Ouvrir les Réglages')}</ToolButton>
            </div>
          )}

          {kinds.size > 1 && (
            <Segmented
              label={t('Que veux-tu partager ?')}
              value={kind}
              onChange={showKind}
              options={[
                ...(kinds.has('screen') ? [{ value: 'screen' as const, label: t('Écran'), icon: 'monitor' as const }] : []),
                ...(kinds.has('window') ? [{ value: 'window' as const, label: t('Fenêtre'), icon: 'app-window' as const }] : []),
                ...(kinds.has('tab') ? [{ value: 'tab' as const, label: t('Onglet'), icon: 'panel-top' as const }] : [])
              ]}
            />
          )}

          <div className="mt-[13px] mb-3 flex max-h-[280px] min-h-0 flex-col gap-2 overflow-y-auto" role="radiogroup" aria-label={t('Que veux-tu partager ?')}>
            {!list && <p className="m-0 py-6 text-center text-[12px] text-cream-sub">{t('Recherche des écrans et des fenêtres…')}</p>}
            {list && shown.length === 0 && <p className="m-0 py-6 text-center text-[12px] text-cream-sub">{t('Rien à partager ici.')}</p>}
            {shown.map((source) => {
              const isSelected = source.id === sourceId
              return (
                <button
                  key={source.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  data-testid="share-source"
                  onClick={() => setSourceId(source.id)}
                  onDoubleClick={share}
                  className={`flex shrink-0 cursor-pointer items-center gap-[15px] rounded-[10px] border bg-field p-3 text-left text-cream-ink ${
                    isSelected ? 'border-iris' : 'border-cream-edge hover:bg-raised'
                  }`}
                >
                  {source.kind === 'tab' ? (
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-cream-edge bg-raised">
                      {source.appIcon ? <img src={source.appIcon} alt="" className="size-4" /> : <ToolIcon name="panel-top" size={16} className="text-cream-sub" />}
                    </span>
                  ) : source.thumbnail ? (
                    <img src={source.thumbnail} alt="" className="h-[68px] w-[110px] shrink-0 rounded-md border border-cream-edge bg-raised object-contain" />
                  ) : (
                    <span className="h-[68px] w-[110px] shrink-0 rounded-md border border-cream-edge bg-raised" />
                  )}
                  <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <span className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium">
                      {source.kind === 'window' && source.appIcon && <img src={source.appIcon} alt="" className="size-4 shrink-0" />}
                      <span className="truncate">{source.name}</span>
                    </span>
                    {isSelected && source.kind !== 'tab' && <Success className="text-[10px]">{t('Sélectionné')}</Success>}
                  </span>
                </button>
              )
            })}
          </div>

          {audioPossible && (
            <div className="grid grid-cols-[20px_1fr_auto] items-center gap-2.5 border-t border-cream-edge py-[11px]">
              <ToolIcon name="volume-2" className="text-cream-sub" />
              <strong className="block min-w-0 text-[12px] font-medium">{selected.kind === 'tab' ? t('Partager aussi le son de l’onglet') : t('Partager aussi le son de l’ordinateur')}</strong>
              <Switch label={t('Partager le son')} on={audio} onChange={setAudio} />
            </div>
          )}

          <div className="mt-3 flex items-center justify-end gap-2.5">
            <ToolButton kind="ghost" onClick={cancel}>
              {t('Annuler')}
            </ToolButton>
            <ToolButton kind="primary" icon="monitor" disabled={!canShare} onClick={share} testId="share-confirm">
              {t('Partager')}
            </ToolButton>
          </div>
        </div>
      </section>
    </div>
  )
}
