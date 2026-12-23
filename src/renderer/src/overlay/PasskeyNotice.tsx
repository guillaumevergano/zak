import type { OverlayRequest } from '@shared/types'
import { t } from '@shared/i18n'
import { fillNodes } from '../lib/i18n'
import { useFitHeight } from '../tools/useFitHeight'

const api = window.zak

/** A site asks for a passkey, which Zak can't give (main/auth/Passkeys.ts): why, and the way out. */
export function PasskeyNotice({ request }: { request: Extract<OverlayRequest, { kind: 'passkey' }> }): JSX.Element {
  const ref = useFitHeight<HTMLDivElement>('passkey')
  const answer = (): void => void api.invoke('passkey:answer', request.requestId)
  const title = request.waiting ? t('Clé d’accès demandée') : t('Clé d’accès indisponible')

  return (
    <div ref={ref} className="px-1 pt-1 pb-2">
      <div
        role="alertdialog"
        aria-label={title}
        data-testid="passkey-notice"
        onKeyDown={(e) => e.key === 'Escape' && answer()}
        className="flex flex-col gap-2.5 rounded-[16px] border border-title/12 bg-white p-4 text-ink shadow-[0_2px_8px_rgb(0_0_0/0.16)]"
      >
        <p className="m-0 text-[15px] font-bold text-title">{title}</p>
        <p className="m-0 text-[13px] leading-snug text-sub">
          {fillNodes(
            request.waiting
              ? t('{host} attend une clé d’accès. Zak n’accepte pas encore Touch ID ni le téléphone. Si tu as une clé de sécurité USB, branche-la et touche-la. Sinon, annule pour choisir une autre méthode.')
              : t('{host} demande une clé d’accès (Touch ID ou téléphone), que Zak n’accepte pas encore. Choisis une autre méthode sur la page, comme un mot de passe ou un code.'),
            { host: <strong className="font-mono text-[12.5px] text-title">{request.host}</strong> }
          )}
        </p>
        <div className="flex justify-end">
          <button type="button" data-testid="passkey-answer" onClick={answer} className="h-9 rounded-xl bg-pink-button px-4 font-bold text-white hover:bg-pink">
            {request.waiting ? t('Annuler la demande') : t('Compris')}
          </button>
        </div>
      </div>
    </div>
  )
}
