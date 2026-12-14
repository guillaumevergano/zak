import { useState } from 'react'
import type { AiSidebarState } from '@shared/ai'
import { locale, t } from '@shared/i18n'
import { useAiStore } from '../../store/useAiStore'
import { ToolIcon } from '../../tools/icons'
import { IconButton, ToolButton } from '../../tools/ui'

export function AiHistoryView({ state, busy }: { state: AiSidebarState; busy: boolean }): JSX.Element {
  const [confirmClear, setConfirmClear] = useState(false)
  const date = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium' })

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 px-4 pt-4 pb-2">
        <h2 className="font-serif text-[21px] leading-tight">{t('Historique des échanges')}</h2>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-1">
        {state.conversations.length === 0 && <p className="px-1 py-3 text-[13px] text-cream-sub">{t('Aucun échange pour le moment.')}</p>}
        <ul className="divide-y divide-cream-edge">
          {state.conversations.map((conversation) => {
            const provider = state.providers.find(({ id }) => id === conversation.providerId)
            const when = new Date(conversation.updatedAt)
            const selected = state.conversation?.id === conversation.id
            return (
              <li key={conversation.id} className="flex items-center gap-1 py-1.5">
                <button
                  type="button"
                  aria-current={selected ? 'true' : undefined}
                  disabled={busy}
                  onClick={() => void useAiStore.getState().selectConversation(conversation.id)}
                  className={'min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left transition-colors disabled:opacity-65 ' + (selected ? 'bg-iris-bg text-iris-text' : 'enabled:hover:bg-raised')}
                >
                  <span className="block truncate text-[13px] font-semibold">{conversation.title}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-cream-sub">
                    <span className="max-w-full truncate rounded-full bg-field px-2 py-0.5">{[provider?.name, conversation.model].filter(Boolean).join(' · ')}</span>
                    <time dateTime={when.toISOString()}>{date.format(when)}</time>
                  </span>
                </button>
                <IconButton
                  icon="trash-2"
                  label={t('Supprimer l’échange {title}', { title: conversation.title })}
                  disabled={busy}
                  onClick={() => void useAiStore.getState().deleteConversation(conversation.id)}
                />
              </li>
            )
          })}
        </ul>
      </div>
      {state.conversations.length > 0 && (
        <div className="shrink-0 border-t border-cream-edge p-3">
          {confirmClear ? (
            <div className="space-y-2">
              <p className="flex items-start gap-1.5 text-[12px] text-cream-sub">
                <ToolIcon name="triangle-alert" size={14} className="mt-0.5" />
                {t('Effacer tous les échanges ?')}
              </p>
              <div className="flex flex-wrap gap-1.5">
                <ToolButton onClick={() => setConfirmClear(false)}>{t('Annuler')}</ToolButton>
                <ToolButton kind="danger" disabled={busy} onClick={async () => {
                  if (await useAiStore.getState().clearHistory()) setConfirmClear(false)
                }}>{t('Effacer l’historique')}</ToolButton>
              </div>
            </div>
          ) : (
            <ToolButton icon="trash-2" kind="ghost" disabled={busy} onClick={() => setConfirmClear(true)}>{t('Effacer l’historique')}</ToolButton>
          )}
        </div>
      )}
    </section>
  )
}
