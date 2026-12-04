import { useEffect, useState } from 'react'
import type { RecordAccess, RecordSource } from '@shared/tools'
import { t } from '@shared/i18n'
import type { ShareAccount } from '@shared/recordings'
import { ToolIcon, type ToolIconName } from '../tools/icons'
import { SignInForm } from '../tools/SignInForm'
import { Note, PanelHead, panelClass, Segmented, Success, Switch, ToolButton } from '../tools/ui'

const api = window.zak

const isLinux = navigator.platform.startsWith('Linux')

/** Devices by name: their ids change from one session to the other (CLAUDE.md §6.8). */
type Devices = { cameras: string[]; mics: string[] }

/** Real devices only (Chromium adds « Default » and « Communications » aliases). */
async function listDevices(access: RecordAccess): Promise<Devices> {
  if (!access.camera && !access.mic) return { cameras: [], mics: [] }
  // Names are only given once the page has had a device: open them a moment.
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: access.camera, audio: access.mic })
    stream.getTracks().forEach((track) => track.stop())
  } catch {
    /* no device of that kind: the list says so */
  }
  const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications' && d.label)
  const names = (kind: MediaDeviceKind): string[] => [...new Set(all.filter((d) => d.kind === kind).map((d) => d.label))]
  return { cameras: access.camera ? names('videoinput') : [], mics: access.mic ? names('audioinput') : [] }
}

/**
 * Screen recording's setup (CLAUDE.md §6.8), over the dimmed page. Recording needs a Zak account:
 * signed out, the panel signs in first (an e-mail, then the code sent to it). Then the screen or
 * window to record, the camera (a round bubble in the video) and the microphone. Esc cancels,
 * Enter records.
 */
export function RecordSetup(): JSX.Element {
  /** undefined: being checked; null: signed out. */
  const [account, setAccount] = useState<ShareAccount | null | undefined>(undefined)

  useEffect(() => {
    void api.invoke('record:account').then(setAccount, () => setAccount(null))
  }, [])

  const cancel = (): void => void api.invoke('overlay:close')

  useEffect(() => {
    if (account) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') cancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [account])

  if (account) return <RecordChoices />
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-[rgb(25_15_27/0.55)] p-4" onMouseDown={(e) => e.target === e.currentTarget && cancel()}>
      <section role="dialog" aria-label={t('Enregistrer l’écran')} data-testid="record-setup" className={`${panelClass} max-h-full w-[410px] max-w-full`}>
        <div className="flex min-h-0 flex-col p-5">
          <PanelHead icon="video" title={t('Enregistrer ton écran')} onClose={cancel} />
          {account === null && (
            <div data-testid="record-sign-in" className="flex flex-col gap-3.5">
              <div className="flex flex-col gap-1.5">
                <strong className="text-[14px] font-medium">{t('Crée ton compte Zak pour enregistrer')}</strong>
                <span className="text-[12px] leading-[1.6] text-cream-sub">
                  {t('C’est gratuit : tu enregistres ton écran et tu partages jusqu’à {count} vidéos par un lien, de {minutes} min chacune.', { count: 5, minutes: 5 })}
                </span>
              </div>
              <SignInForm
                className="border-t border-cream-edge pt-3.5"
                sendCode={(email) => api.invoke('record:sendCode', email)}
                signIn={async (email, code) => {
                  const signedIn = await api.invoke('record:signIn', email, code)
                  if (!signedIn) throw new Error(t('Le partage n’a pas marché. Réessaie dans un moment.'))
                  return signedIn
                }}
                onDone={() => void api.invoke('record:account').then(setAccount)}
              />
            </div>
          )}
        </div>
      </section>
    </div>
  )
}

/** Signed in: what to record, with what. */
function RecordChoices(): JSX.Element {
  const [sources, setSources] = useState<RecordSource[] | null>(null)
  const [access, setAccess] = useState<RecordAccess | null>(null)
  const [devices, setDevices] = useState<Devices | null>(null)
  const [sourceId, setSourceId] = useState<string | null>(null)
  /** Screens or windows: the list shown. */
  const [kind, setKind] = useState<RecordSource['kind']>('screen')
  const [camera, setCamera] = useState(true)
  const [cameraLabel, setCameraLabel] = useState('')
  const [mic, setMic] = useState(true)
  const [micLabel, setMicLabel] = useState('')
  const [systemAudio, setSystemAudio] = useState(false)

  useEffect(() => {
    void api.invoke('record:settings').then((s) => {
      setCamera(s.camera)
      setCameraLabel(s.cameraLabel)
      setMic(s.mic)
      setMicLabel(s.micLabel)
      setSystemAudio(s.systemAudio)
    })
    void api.invoke('record:access', true).then(async (granted) => {
      setAccess(granted)
      setDevices(await listDevices(granted))
      const list = await api.invoke('record:sources')
      setSources(list)
      setSourceId((current) => current ?? list[0]?.id ?? null)
      if (list[0]) setKind(list[0].kind)
    })
  }, [])

  const cancel = (): void => void api.invoke('overlay:close')
  const canRecord = sourceId !== null && access?.screen !== 'denied' && access?.screen !== 'restricted'
  const useCamera = camera && (devices?.cameras.length ?? 0) > 0
  const useMic = mic && (devices?.mics.length ?? 0) > 0
  const record = (): void => {
    if (!canRecord) return
    // A device no longer there: the system's.
    const pick = (label: string, list: string[]): string => (list.includes(label) ? label : '')
    void api.invoke('record:start', {
      sourceId: sourceId!,
      camera: useCamera ? pick(cameraLabel, devices!.cameras) : null,
      mic: useMic ? pick(micLabel, devices!.mics) : null,
      systemAudio: systemAudio && !isLinux
    })
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') cancel()
      else if (e.key === 'Enter' && !(e.target instanceof HTMLSelectElement)) record()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const isMac = navigator.platform.startsWith('Mac')
  const shown = sources?.filter((s) => s.kind === kind) ?? []
  const kinds = new Set(sources?.map((s) => s.kind))
  const showKind = (next: RecordSource['kind']): void => {
    setKind(next)
    // The one recorded is always in the list shown.
    const first = sources?.find((s) => s.kind === next)
    if (first && sources?.find((s) => s.id === sourceId)?.kind !== next) setSourceId(first.id)
  }

  return (
    <div className="fixed inset-0 flex items-center justify-center bg-[rgb(25_15_27/0.55)] p-4" onMouseDown={(e) => e.target === e.currentTarget && cancel()}>
      <section role="dialog" aria-label={t('Enregistrer l’écran')} data-testid="record-setup" className={`${panelClass} max-h-full w-[410px] max-w-full`}>
        <div className="flex min-h-0 flex-col p-5">
          <PanelHead icon="video" title={t('Enregistrer ton écran')} onClose={cancel} />

          {access && access.screen !== 'granted' && isMac && (
            <div role="alert" className="mb-3.5 flex flex-col items-start gap-2.5 rounded-[10px] border border-cream-edge bg-raised p-3 text-[12px] leading-[1.6]">
              {t('Autorise Zak dans Réglages Système → Confidentialité et sécurité → Enregistrement de l’écran, puis relance Zak.')}
              <ToolButton onClick={() => void api.invoke('record:openPrivacy', 'screen')}>{t('Ouvrir les Réglages')}</ToolButton>
            </div>
          )}

          {kinds.size > 1 && (
            <Segmented
              label={t('Source de l’enregistrement')}
              value={kind}
              onChange={showKind}
              options={[
                { value: 'screen', label: t('Écran'), icon: 'monitor' },
                { value: 'window', label: t('Fenêtre'), icon: 'app-window' }
              ]}
            />
          )}

          <div className="mt-[13px] mb-4 flex max-h-[236px] min-h-0 flex-col gap-2 overflow-y-auto" role="radiogroup" aria-label={t('Que veux-tu enregistrer ?')}>
            {!sources && <p className="m-0 py-6 text-center text-[12px] text-cream-sub">{t('Recherche des écrans et des fenêtres…')}</p>}
            {sources && shown.length === 0 && <p className="m-0 py-6 text-center text-[12px] text-cream-sub">{t('Rien à enregistrer ici.')}</p>}
            {shown.map((source) => {
              const selected = source.id === sourceId
              return (
                <button
                  key={source.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid="record-source"
                  onClick={() => setSourceId(source.id)}
                  className={`flex shrink-0 cursor-pointer items-center gap-[15px] rounded-[10px] border bg-field p-3 text-left text-cream-ink ${
                    selected ? 'border-iris' : 'border-cream-edge hover:bg-raised'
                  }`}
                >
                  {source.thumbnail ? (
                    <img src={source.thumbnail} alt="" className="h-[68px] w-[110px] shrink-0 rounded-md border border-cream-edge bg-raised object-contain" />
                  ) : (
                    <span className="h-[68px] w-[110px] shrink-0 rounded-md border border-cream-edge bg-raised" />
                  )}
                  <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <span className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium">
                      {source.appIcon && <img src={source.appIcon} alt="" className="size-4 shrink-0" />}
                      <span className="truncate">{source.name}</span>
                    </span>
                    {selected && <Success className="text-[10px]">{t('Sélectionné')}</Success>}
                  </span>
                </button>
              )
            })}
          </div>

          <DeviceRow
            icon="camera"
            label={t('Caméra')}
            system={t('Caméra du système')}
            on={camera}
            onToggle={setCamera}
            names={devices?.cameras ?? null}
            value={cameraLabel}
            onChange={setCameraLabel}
            denied={access !== null && !access.camera}
            onOpenPrivacy={() => void api.invoke('record:openPrivacy', 'camera')}
          />
          <DeviceRow
            icon="mic"
            label={t('Micro')}
            system={t('Micro du système')}
            on={mic}
            onToggle={setMic}
            names={devices?.mics ?? null}
            value={micLabel}
            onChange={setMicLabel}
            denied={access !== null && !access.mic}
            onOpenPrivacy={() => void api.invoke('record:openPrivacy', 'mic')}
          />
          {!isLinux && (
            <div className="grid grid-cols-[20px_1fr_auto] items-center gap-2.5 border-t border-cream-edge py-[11px]">
              <ToolIcon name="volume-2" className="text-cream-sub" />
              <div className="min-w-0">
                <strong className="block text-[12px] font-medium">{t('Son de l’ordinateur')}</strong>
                <span className="text-[11px] text-cream-sub">{t('Vidéos et appels')}</span>
              </div>
              <Switch label={t('Son de l’ordinateur')} on={systemAudio} onChange={setSystemAudio} />
            </div>
          )}

          <div className="mt-[15px] flex flex-wrap items-center justify-between gap-2.5">
            <Note icon="hard-drive">{t('Enregistré en local')}</Note>
            <ToolButton kind="primary" icon="circle" disabled={!canRecord} onClick={record}>
              {t('Enregistrer@@record')}
            </ToolButton>
          </div>
        </div>
      </section>
    </div>
  )
}

function DeviceRow(props: {
  icon: ToolIconName
  label: string
  /** The choice that leaves it to the system. */
  system: string
  on: boolean
  onToggle: (on: boolean) => void
  names: string[] | null
  value: string
  onChange: (name: string) => void
  denied: boolean
  onOpenPrivacy: () => void
}): JSX.Element {
  const none = props.names !== null && props.names.length === 0
  return (
    <div className="grid grid-cols-[20px_1fr_auto] items-center gap-2.5 border-t border-cream-edge py-[11px]">
      <ToolIcon name={props.icon} className="text-cream-sub" />
      <div className="min-w-0">
        <strong className="block text-[12px] font-medium">{props.label}</strong>
        {props.denied ? (
          <button type="button" onClick={props.onOpenPrivacy} className="max-w-full cursor-pointer truncate border-0 bg-transparent p-0 py-[3px] text-left text-[11px] text-iris-text">
            {t('Autoriser Zak dans les Réglages')}
          </button>
        ) : none ? (
          <span className="block py-[3px] text-[11px] text-cream-sub">{t('Aucun appareil trouvé')}</span>
        ) : (
          <select
            aria-label={props.label}
            value={props.names?.includes(props.value) ? props.value : ''}
            disabled={!props.on || props.names === null}
            onChange={(e) => props.onChange(e.target.value)}
            className="max-w-full cursor-pointer appearance-none border-0 bg-transparent px-0 py-[3px] text-[11px] text-cream-sub disabled:cursor-default disabled:opacity-50"
          >
            <option value="">{props.system}</option>
            {props.names?.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        )}
      </div>
      <Switch label={props.label} on={props.on && !none} disabled={none} onChange={props.onToggle} />
    </div>
  )
}
