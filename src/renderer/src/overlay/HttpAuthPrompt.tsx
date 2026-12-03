import { useState } from 'react'
import type { OverlayRequest } from '@shared/types'
import { t } from '@shared/i18n'
import { fillNodes } from '../lib/i18n'

const api = window.zak

/** A page (or a proxy) protected by an HTTP login: its user name and password, under the omnibox. */
export function HttpAuthPrompt({ request }: { request: Extract<OverlayRequest, { kind: 'http-auth' }> }): JSX.Element {
  // Asked again: the name stays, the password was wrong.
  const [username, setUsername] = useState(request.retry ?? '')
  const [password, setPassword] = useState('')
  const answer = (credentials: { username: string; password: string } | null): void =>
    void api.invoke('httpAuth:answer', request.requestId, credentials)
  const field = 'h-9 w-full rounded-xl border-[1.5px] border-track bg-white px-3 text-[14px] text-ink outline-none focus:border-pink focus:shadow-[0_0_0_3px_rgb(255_0_130/0.15)]'

  return (
    <form
      role="dialog"
      aria-label={t('Connexion requise')}
      data-testid="http-auth-prompt"
      onKeyDown={(e) => e.key === 'Escape' && answer(null)}
      onSubmit={(e) => {
        e.preventDefault()
        answer({ username, password })
      }}
      className="fixed inset-x-1 top-1 bottom-2 flex flex-col gap-2.5 rounded-[16px] border border-title/12 bg-white p-4 text-ink shadow-[0_2px_8px_rgb(0_0_0/0.16)]"
    >
      <p className="m-0 text-[15px] font-bold text-title">{t('Connexion requise')}</p>
      <p className="m-0 text-[13px] leading-snug text-sub">
        {fillNodes(request.proxy ? t('Le proxy {host} demande un identifiant et un mot de passe.') : t('{host} demande un identifiant et un mot de passe.'), {
          host: <strong className="font-mono text-[12.5px] text-title">{request.host}</strong>
        })}
        {request.insecure && <span className="mt-1 block text-pink-button">{t('Connexion non chiffrée : le mot de passe circulera en clair.')}</span>}
        {request.retry !== null && (
          <span data-testid="http-auth-retry" className="mt-1 block font-semibold text-pink-button">
            {t('Identifiant ou mot de passe incorrect.')}
          </span>
        )}
      </p>
      <input
        autoFocus={request.retry === null}
        data-testid="http-auth-username"
        aria-label={t('Identifiant')}
        placeholder={t('Identifiant')}
        autoComplete="username"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        className={field}
      />
      <input
        type="password"
        autoFocus={request.retry !== null}
        data-testid="http-auth-password"
        aria-label={t('Mot de passe')}
        placeholder={t('Mot de passe')}
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        className={field}
      />
      <div className="mt-auto flex justify-end gap-2">
        <button type="button" onClick={() => answer(null)} className="h-9 rounded-xl border border-track px-4 font-semibold text-sub hover:bg-violet/8">
          {t('Annuler')}
        </button>
        <button type="submit" data-testid="http-auth-submit" className="h-9 rounded-xl bg-pink-button px-4 font-bold text-white hover:bg-pink">
          {t('Se connecter')}
        </button>
      </div>
    </form>
  )
}
