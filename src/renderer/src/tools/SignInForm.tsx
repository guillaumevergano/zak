import { useState } from 'react'
import { t } from '@shared/i18n'
import { inputClass, ToolButton } from './ui'

/** The error in words: without « Error invoking remote method '…': Error: » (an invoke's error). */
const message = (err: unknown): string =>
  String(err instanceof Error ? err.message : err)
    .replace(/^Error invoking remote method '[^']*': /, '')
    .replace(/^Error: /, '')

/**
 * Signing in to a Zak account (CLAUDE.md §6.8): an e-mail, then the 6-digit code sent to it. No
 * password; the first sign-in makes the account. Used by zak://recordings and the recording's setup
 * panel, each with its own calls.
 */
export function SignInForm(props: {
  sendCode: (email: string) => Promise<unknown>
  signIn: (email: string, code: string) => Promise<unknown>
  /** Signed in. */
  onDone: () => void
  /** « Annuler » on the first step (none: no button). */
  onCancel?: () => void
  className?: string
}): JSX.Element {
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const attempt = (call: () => Promise<unknown>, next: () => void): void => {
    setBusy(true)
    setError(null)
    call()
      .then(next)
      .catch((err: unknown) => setError(message(err)))
      .finally(() => setBusy(false))
  }
  const sendCode = (): void => attempt(() => props.sendCode(email.trim()), () => setStep('code'))
  const signIn = (): void =>
    attempt(
      () => props.signIn(email.trim(), code),
      () => {
        setCode('')
        props.onDone()
      }
    )

  return (
    <form
      data-testid="sign-in-form"
      className={`flex flex-col gap-2.5 text-[12px] ${props.className ?? ''}`}
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy) (step === 'email' ? sendCode : signIn)()
      }}
    >
      {step === 'email' ? (
        <>
          <span className="leading-[1.6] text-cream-sub">{t('Tape ton adresse e-mail : tu vas recevoir un code à 6 chiffres. Pas de mot de passe.')}</span>
          <div className="flex flex-wrap gap-2">
            <input
              autoFocus
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('ton@adresse.fr')}
              aria-label={t('Adresse e-mail')}
              className={`${inputClass} !w-auto min-w-0 flex-1`}
            />
            <ToolButton kind="primary" submit disabled={busy || !email.trim()}>
              {t('Recevoir un code')}
            </ToolButton>
          </div>
        </>
      ) : (
        <>
          <span className="leading-[1.6] text-cream-sub">{t('Le code est parti à {email}. Il marche 15 minutes.', { email: email.trim() })}</span>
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
      {(step === 'code' || props.onCancel) && (
        <div>
          <ToolButton
            kind="ghost"
            onClick={() => {
              setError(null)
              if (step === 'code') setStep('email')
              else props.onCancel?.()
            }}
          >
            {step === 'code' ? t('Changer d’adresse') : t('Annuler')}
          </ToolButton>
        </div>
      )}
    </form>
  )
}
