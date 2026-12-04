import '../lib/lang'
import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { formatDuration, quotaFull, tooLongFor, type RecordingInfo, type RecordingsPageState, type ShareQuota } from '@shared/recordings'
import { callInternal } from './api'
import '../styles.css'
import { locale, t } from '@shared/i18n'
import { ToolIcon } from '../tools/icons'
import { Empty, IconButton, inputClass, Note, Notice, PageHead, Pill, SectionHead, ToolButton, ToolPage } from '../tools/ui'

const isMac = navigator.platform.startsWith('Mac')

const sizeOf = (bytes: number): string => {
  const [value, unit] = bytes >= 1e9 ? [bytes / 1e9, 'gigabyte'] : bytes >= 1e6 ? [bytes / 1e6, 'megabyte'] : [Math.max(1, bytes / 1e3), 'kilobyte']
  return new Intl.NumberFormat(locale(), { style: 'unit', unit, maximumFractionDigits: 1 }).format(value)
}

const timeOf = (time: number): string => new Date(time).toLocaleString(locale(), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })

const startOfDay = (time: number): number => new Date(time).setHours(0, 0, 0, 0)

/** « Aujourd’hui », « Hier », or the date. */
function dayName(day: number): string {
  const today = startOfDay(Date.now())
  if (day === today) return t('Aujourd’hui')
  if (day === startOfDay(today - 1)) return t('Hier')
  return new Date(day).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

/** The recordings by day, the latest first (as they come). */
function byDay(recordings: RecordingInfo[]): { day: number; items: RecordingInfo[] }[] {
  const days: { day: number; items: RecordingInfo[] }[] = []
  for (const rec of recordings) {
    const day = startOfDay(rec.createdAt)
    const last = days.at(-1)
    if (last?.day === day) last.items.push(rec)
    else days.push({ day, items: [rec] })
  }
  return days
}

type Run = (promise: Promise<unknown>, done?: string) => void

/**
 * zak://recordings (CLAUDE.md §6.8): the screen recordings made with Zak: watch one, show it in
 * the Finder, take it off the list. They stay on the computer.
 */
function RecordingsPage(): JSX.Element {
  const [state, setState] = useState<RecordingsPageState | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const fail = (err: unknown): void => setError(String(err instanceof Error ? err.message : err).replace(/^Error: /, ''))

  const refresh = useCallback(() => {
    callInternal('recordings/state', null).then(setState).catch(fail)
  }, [])

  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  // An upload under way: followed until it is done.
  const uploading = !!state?.recordings.some((rec) => rec.share.state === 'uploading')
  useEffect(() => {
    if (!uploading) return
    const timer = setInterval(refresh, 700)
    return () => clearInterval(timer)
  }, [uploading, refresh])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 3000)
    return () => clearTimeout(timer)
  }, [notice])

  const run: Run = (promise, done) => {
    setError(null)
    promise
      .then(() => {
        if (done) setNotice(done)
        refresh()
      })
      .catch(fail)
  }
  return (
    <ToolPage>
      <PageHead caption={t('Ta bibliothèque')} title={t('Enregistrements')} sub={t('Tes vidéos, au même endroit.')}>
        <ToolButton kind="primary" icon="plus" title={isMac ? '⌘⇧E' : t('Ctrl+Maj+E')} onClick={() => run(callInternal('recordings/record', null))}>
          {t('Nouvelle vidéo')}
        </ToolButton>
      </PageHead>

      <Notice notice={notice} error={error} />

      {state?.quota && <AccountCard quota={state.quota} run={run} />}
      {state?.quota && <QuotaLine quota={state.quota} />}

      {state && state.recordings.length === 0 && (
        <Empty icon="clapperboard">
          <p className="m-0 max-w-[420px] leading-[1.6]">{t('Aucune vidéo pour l’instant. Enregistre ton écran, avec ta caméra et ta voix.')}</p>
        </Empty>
      )}

      {state &&
        byDay(state.recordings).map(({ day, items }, index) => (
          <section key={day} aria-labelledby={`day-${day}`}>
            <SectionHead
              id={`day-${day}`}
              title={
                <>
                  {dayName(day)} <Pill>{items.length}</Pill>
                </>
              }
            >
              {index === 0 && <Note icon="hard-drive">{t('Sur ton ordinateur')}</Note>}
            </SectionHead>
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {items.map((rec) => (
                <RecordingRow key={rec.id} rec={rec} run={run} quota={state.quota} />
              ))}
            </ul>
          </section>
        ))}

      <Note icon="lock-keyhole" className="mt-4">
        {t('Tes vidéos restent sur ton ordinateur. Celles que tu partages sont aussi gardées sur hellozak.com, jusqu’à ce que tu arrêtes de les partager.')}
      </Note>
    </ToolPage>
  )
}

/**
 * The Zak account (optional): signed out, an e-mail then the code sent to it; signed in, the
 * address, the plan and « Se déconnecter ».
 */
function AccountCard({ quota, run }: { quota: ShareQuota; run: Run }): JSX.Element {
  const account = quota.account ?? null
  const [step, setStep] = useState<'closed' | 'email' | 'code'>('closed')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const attempt = (call: Promise<unknown>, next: () => void): void => {
    setBusy(true)
    setError(null)
    call
      .then(next)
      .catch((err: unknown) => setError(String(err instanceof Error ? err.message : err).replace(/^Error: /, '')))
      .finally(() => setBusy(false))
  }
  const sendCode = (): void => attempt(callInternal('recordings/sendCode', { email }), () => setStep('code'))
  const signIn = (): void =>
    attempt(callInternal('recordings/signIn', { email, code }), () => {
      setStep('closed')
      setCode('')
      run(Promise.resolve(), t('Connecté à ton compte Zak'))
    })

  if (account) {
    const premium = account.plan === 'premium'
    return (
      <div data-testid="share-account" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[9px] border border-cream-edge px-3.5 py-[9px] text-[12px]">
        <ToolIcon name="cloud" size={14} />
        <span className="min-w-0 truncate">{t('Compte Zak : {email}', { email: account.email })}</span>
        <span data-testid="share-plan" className={`rounded-full px-2 py-[2px] text-[11px] font-medium ${premium ? 'bg-iris text-iris-ink' : 'bg-field text-cream-sub'}`}>
          {premium ? t('Premium') : t('Gratuit')}
        </span>
        <ToolButton kind="ghost" className="ml-auto" onClick={() => run(callInternal('recordings/signOut', null), t('Déconnecté'))}>
          {t('Se déconnecter')}
        </ToolButton>
      </div>
    )
  }

  if (step === 'closed') {
    return (
      <div data-testid="share-account" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[9px] border border-cream-edge px-3.5 py-[9px] text-[12px]">
        <ToolIcon name="cloud" size={14} />
        <span className="min-w-0 flex-1 text-cream-sub">{t('Avec un compte Zak, tu retrouves tes vidéos partagées sur tous tes ordinateurs.')}</span>
        <ToolButton onClick={() => setStep('email')} testId="account-sign-in">
          {t('Se connecter')}
        </ToolButton>
      </div>
    )
  }

  return (
    <form
      data-testid="share-account"
      className="mb-2 flex flex-col gap-2.5 rounded-[9px] border border-cream-edge px-3.5 py-3 text-[12px]"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy) (step === 'email' ? sendCode : signIn)()
      }}
    >
      <span className="flex items-center gap-2 font-medium">
        <ToolIcon name="cloud" size={14} />
        {t('Se connecter à Zak')}
      </span>
      {step === 'email' ? (
        <>
          <span className="text-cream-sub">{t('Tape ton adresse e-mail : tu vas recevoir un code à 6 chiffres. Pas de mot de passe.')}</span>
          <div className="flex flex-wrap gap-2">
            <input
              autoFocus
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('ton@adresse.fr')}
              aria-label={t('Adresse e-mail')}
              className={`${inputClass} !w-auto flex-1`}
            />
            <ToolButton kind="primary" submit disabled={busy || !email.trim()}>
              {t('Recevoir un code')}
            </ToolButton>
          </div>
        </>
      ) : (
        <>
          <span className="text-cream-sub">{t('Le code est parti à {email}. Il marche 15 minutes.', { email: email.trim() })}</span>
          <div className="flex flex-wrap gap-2">
            <input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="123456"
              aria-label={t('Code reçu par e-mail')}
              className={`${inputClass} !w-[120px] font-mono tracking-[0.2em]`}
            />
            <ToolButton kind="primary" submit disabled={busy || code.length !== 6}>
              {t('Se connecter')}
            </ToolButton>
            <ToolButton kind="ghost" disabled={busy} onClick={sendCode}>
              {t('Renvoyer le code')}
            </ToolButton>
          </div>
        </>
      )}
      {error && (
        <p className="m-0 text-[11px] text-pink-button dark:text-pink-soft" role="alert">
          {error}
        </p>
      )}
      <div>
        <ToolButton
          kind="ghost"
          onClick={() => {
            setError(null)
            if (step === 'code') setStep('email')
            else setStep('closed')
          }}
        >
          {step === 'code' ? t('Changer d’adresse') : t('Annuler')}
        </ToolButton>
      </div>
    </form>
  )
}

/** « 2 / 5 vidéos partagées »: the plan, and what to do once it is full. */
function QuotaLine({ quota }: { quota: ShareQuota }): JSX.Element {
  if (quota.limit == null) {
    return (
      <div data-testid="share-quota" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[9px] border border-cream-edge px-3.5 py-[9px] text-[12px]">
        <span className="flex items-center gap-1.5">
          <ToolIcon name="link" size={13} />
          {quota.used === 1 ? t('1 vidéo partagée') : t('{count} vidéos partagées', { count: quota.used })}
        </span>
        <span className="text-cream-sub">{t('Premium : sans limite de nombre ni de durée.')}</span>
      </div>
    )
  }
  const full = quotaFull(quota)
  return (
    <div data-testid="share-quota" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[9px] border border-cream-edge px-3.5 py-[9px] text-[12px]">
      <span className="flex items-center gap-1.5">
        <ToolIcon name="link" size={13} />
        {t('{used} / {limit} vidéos partagées', { used: quota.used, limit: quota.limit })}
      </span>
      <span className="text-cream-sub">
        {full
          ? t('C’est le maximum gratuit : arrête d’en partager une pour en partager une autre.')
          : t('Gratuit, {minutes} min au plus par vidéo.', { minutes: Math.round((quota.maxSeconds ?? 300) / 60) })}
      </span>
    </div>
  )
}

/** Sharing a recording: the button, the upload as it goes, or the link with its views. */
function ShareLine({ rec, run, quota }: { rec: RecordingInfo; run: Run; quota: ShareQuota | null }): JSX.Element | null {
  const [confirming, setConfirming] = useState(false)
  const share = rec.share
  if (share.state === 'uploading') {
    const percent = Math.round(share.progress * 100)
    return (
      <div className="flex w-full items-center gap-2" role="status" data-testid="recording-upload">
        <span className="text-[11px] text-cream-sub">{t('Envoi de la vidéo…')}</span>
        <span className="h-1 flex-1 overflow-hidden rounded-full bg-field">
          <span className="block h-full rounded-full bg-iris transition-[width]" style={{ width: `${percent}%` }} />
        </span>
        <span className="w-9 text-right font-mono text-[10px] text-cream-sub">{percent} %</span>
      </div>
    )
  }
  if (share.state === 'done' && share.link) {
    return (
      <div className="flex w-full flex-col gap-2" data-testid="recording-link">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => run(callInternal('recordings/openLink', { id: rec.id }))}
            title={t('Ouvrir le lien')}
            className="min-w-0 cursor-pointer truncate rounded-[6px] bg-field px-2 py-1 font-mono text-[11px] text-iris-text hover:underline"
          >
            {share.link.replace(/^https?:\/\//, '')}
          </button>
          <IconButton icon="copy" label={t('Copier le lien')} small onClick={() => run(callInternal('recordings/copyLink', { id: rec.id }), t('Lien copié'))} />
          <span className="ml-auto flex shrink-0 items-center gap-1 text-[11px] text-cream-sub" data-testid="recording-views">
            <ToolIcon name="eye" size={13} />
            {share.views === 1 ? t('1 vue') : t('{count} vues', { count: share.views })}
          </span>
        </div>
        {confirming ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-full text-[12px]">{t('Ne plus partager cette vidéo ? Le lien cessera de marcher.')}</span>
            <ToolButton kind="danger" onClick={() => run(callInternal('recordings/unshare', { id: rec.id }), t('Vidéo retirée de hellozak.com'))}>
              {t('Ne plus partager')}
            </ToolButton>
            <ToolButton kind="ghost" onClick={() => setConfirming(false)}>
              {t('Annuler')}
            </ToolButton>
          </div>
        ) : (
          <div>
            <ToolButton kind="ghost" onClick={() => setConfirming(true)}>
              {t('Ne plus partager')}
            </ToolButton>
          </div>
        )}
      </div>
    )
  }
  if (!rec.exists) return null
  const tooLong = tooLongFor(quota, rec.duration)
  const full = quotaFull(quota)
  return (
    <div className="flex w-full flex-col items-start gap-1.5">
      {/* The reason it can't be shared is said below: not twice. */}
      {share.state === 'error' && !tooLong && !full && (
        <p className="m-0 text-[11px] text-pink-button dark:text-pink-soft" role="alert">
          {share.error}
        </p>
      )}
      <ToolButton kind="primary" icon="link" disabled={tooLong || full} onClick={() => run(callInternal('recordings/share', { id: rec.id }))}>
        {share.state === 'error' && !tooLong && !full ? t('Réessayer') : t('Partager un lien')}
      </ToolButton>
      {tooLong && (
        <span className="text-[11px] text-cream-sub">
          {t('Une vidéo partagée dure {minutes} min au plus.', { minutes: Math.round((quota?.maxSeconds ?? 300) / 60) })}{' '}
          {!quota?.account && t('Connecte-toi à un compte premium pour la partager.')}
        </span>
      )}
      {!tooLong && full && <span className="text-[11px] text-cream-sub">{t('Arrête de partager une autre vidéo pour partager celle-ci.')}</span>}
    </div>
  )
}

function RecordingRow({ rec, run, quota }: { rec: RecordingInfo; run: Run; quota: ShareQuota | null }): JSX.Element {
  const [confirming, setConfirming] = useState(false)
  const title = rec.name.replace(/\.[a-z0-9]+$/i, '')
  const format = rec.name.split('.').pop()?.toUpperCase() ?? ''
  const reveal = isMac ? t('Afficher dans le Finder') : t('Afficher dans le dossier')
  return (
    <li data-testid="recording" className="grid overflow-hidden rounded-2xl border border-cream-edge bg-raised sm:grid-cols-[43%_1fr]">
      <div className="relative grid min-h-[160px] place-items-center overflow-hidden bg-frame sm:min-h-[195px]">
        {rec.thumbnail && <img src={rec.thumbnail} alt="" className={`absolute inset-0 size-full object-cover ${rec.exists ? '' : 'opacity-40'}`} />}
        {rec.exists && (
          <button
            type="button"
            onClick={() => run(callInternal('recordings/play', { id: rec.id }))}
            aria-label={t('Regarder {name}', { name: title })}
            title={t('Regarder')}
            className="absolute bottom-3 left-3 grid size-8 cursor-pointer place-items-center rounded-full border border-[#F3EDEA]/50 bg-[#1C131C]/50 text-[#F3EDEA] hover:bg-[#1C131C]/75"
          >
            <ToolIcon name="play" size={15} />
          </button>
        )}
        <small className="absolute right-3 bottom-3 rounded-[5px] bg-[#1C131C]/70 px-[7px] py-1 font-mono text-[10px] text-[#F3EDEA]">{formatDuration(rec.duration)}</small>
      </div>

      <div className="flex min-w-0 flex-col items-start gap-2.5 p-[22px]">
        <h3 className="m-0 max-w-full truncate text-[16px] font-medium" title={rec.name}>
          {title}
        </h3>
        <p className="m-0 text-[11px] text-cream-sub">
          {timeOf(rec.createdAt)}
          <br />
          {rec.exists ? `${format} · ${sizeOf(rec.size)}` : t('Fichier supprimé')}
        </p>

        <ShareLine rec={rec} run={run} quota={quota} />

        <div className="mt-auto flex flex-wrap items-center gap-2.5 pt-1">
          {confirming ? (
            <>
              <span className="w-full text-[12px]">
                {rec.share.link
                  ? t('Retirer cette vidéo de la liste ? Elle ne sera plus partagée. Le fichier reste sur ton ordinateur.')
                  : t('Retirer cette vidéo de la liste ? Le fichier reste sur ton ordinateur.')}
              </span>
              <ToolButton onClick={() => run(callInternal('recordings/remove', { id: rec.id }))}>{t('Retirer de la liste')}</ToolButton>
              <ToolButton kind="ghost" onClick={() => setConfirming(false)}>
                {t('Annuler')}
              </ToolButton>
            </>
          ) : (
            <>
              {rec.exists && <IconButton icon="folder-open" label={reveal} onClick={() => run(callInternal('recordings/reveal', { id: rec.id }))} />}
              <IconButton icon="trash-2" label={t('Retirer la vidéo')} onClick={() => setConfirming(true)} />
            </>
          )}
        </div>
      </div>
    </li>
  )
}

document.title = t('Enregistrements')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RecordingsPage />
  </StrictMode>
)
