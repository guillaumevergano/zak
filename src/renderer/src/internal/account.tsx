import '../lib/lang'
import { StrictMode, useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { ShareAccount } from '@shared/recordings'
import { t } from '@shared/i18n'
import { callInternal } from './api'
import '../styles.css'
import { SignInForm } from '../tools/SignInForm'
import { PageHead, Success, ToolButton, ToolPage } from '../tools/ui'

/**
 * zak://account (CLAUDE.md §6.8): signing in to a Zak account, needed to record the screen. A tab
 * of its own, opened by the recording's icon and menus when signed out: the user goes to their
 * e-mails for the code and comes back to the same form (the panel over the page used to close when
 * they switched tabs). Signed in, « Enregistrer mon écran » opens the setup panel.
 */
function AccountPage(): JSX.Element {
  /** undefined: being checked; null: signed out. */
  const [account, setAccount] = useState<ShareAccount | null | undefined>(undefined)
  const [justSignedIn, setJustSignedIn] = useState(false)

  const refresh = useCallback(() => {
    callInternal('account/state', null).then(setAccount, () => setAccount(null))
  }, [])

  useEffect(() => {
    refresh()
    // Signed in or out elsewhere (zak://recordings, another window) meanwhile: read again when shown.
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') refresh()
    }
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh])

  // Signed out from zak://recordings while this tab stays open (a hidden tab isn't always told it
  // is shown again): checked now and then while signed in (a local file, no network).
  useEffect(() => {
    if (!account) return
    const timer = setInterval(refresh, 2000)
    return () => clearInterval(timer)
  }, [account, refresh])

  return (
    <ToolPage className="!max-w-[560px]">
      <PageHead
        caption={t('Compte Zak')}
        title={account ? t('Tu es connecté') : t('Crée ton compte Zak')}
        sub={t('C’est gratuit : tu enregistres ton écran et tu partages jusqu’à {count} vidéos par un lien, de {minutes} min chacune.', { count: 5, minutes: 5 })}
      />
      {account === null && (
        <section data-testid="account-sign-in" className="rounded-[12px] border border-cream-edge bg-raised p-5">
          <SignInForm
            sendCode={(email) => callInternal('account/sendCode', { email })}
            signIn={(email, code) => callInternal('account/signIn', { email, code })}
            onDone={() => {
              setJustSignedIn(true)
              refresh()
            }}
          />
          <p className="m-0 mt-4 text-[11px] leading-[1.6] text-cream-sub">
            {t('Va chercher le code dans tes e-mails puis reviens sur cet onglet : il t’attend.')}
          </p>
        </section>
      )}
      {account && (
        <section data-testid="account-signed-in" className="flex flex-col gap-4 rounded-[12px] border border-cream-edge bg-raised p-5 text-[12px]">
          {justSignedIn && <Success>{t('Connecté à ton compte Zak')}</Success>}
          <span>{t('Compte Zak : {email}', { email: account.email })}</span>
          <div className="flex flex-wrap gap-2">
            <ToolButton kind="primary" testId="account-record" onClick={() => void callInternal('account/record', null)}>
              {t('Enregistrer mon écran')}
            </ToolButton>
          </div>
        </section>
      )}
    </ToolPage>
  )
}

document.title = t('Compte Zak')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AccountPage />
  </StrictMode>
)
