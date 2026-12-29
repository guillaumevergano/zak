import { type AiDownloadAction } from '@shared/aiActions'
import { plural, t } from '@shared/i18n'
import { useAiStore } from '../../store/useAiStore'
import { ToolIcon } from '../../tools/icons'
import { Success, ToolButton } from '../../tools/ui'

/** The files the assistant found: nothing is downloaded before « Télécharger ». */
export function AiActionCard({ messageId, action }: { messageId: string; action: AiDownloadAction }): JSX.Element {
  const { status, files, failed, done } = action
  const act = (verb: 'run' | 'dismiss' | 'show') => () => void useAiStore.getState().runAction(messageId, verb)
  const saved = done - failed.length
  return (
    <section data-testid="ai-action" data-status={status} aria-label={t('Téléchargement proposé')} className="mt-3 rounded-xl border border-cream-edge bg-raised p-3">
      <p className="flex items-center gap-1.5 text-[12px] font-medium">
        <ToolIcon name="download" size={14} className="text-iris-text" />
        {plural(files.length, '{n} fichier à télécharger', '{n} fichiers à télécharger')}
      </p>
      <p className="mt-0.5 text-[11px] break-words text-cream-sub">{action.zip ? `${action.name}.zip · ${action.host}` : action.host}</p>
      <ul className="mt-2 max-h-[180px] space-y-1 overflow-y-auto rounded-lg bg-field px-2.5 py-2 text-[11px]">
        {files.map((file, i) => <li key={i} className="break-words">{file}</li>)}
      </ul>
      {status === 'proposed' && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <ToolButton kind="primary" icon="download" testId="ai-action-run" onClick={act('run')}>{t('Télécharger')}</ToolButton>
          <ToolButton kind="ghost" testId="ai-action-dismiss" onClick={act('dismiss')}>{t('Annuler')}</ToolButton>
        </div>
      )}
      {status === 'running' && (
        <div className="mt-2.5">
          <div role="progressbar" aria-label={t('Téléchargement en cours')} aria-valuemin={0} aria-valuemax={files.length} aria-valuenow={done} className="h-1 overflow-hidden rounded-full bg-field">
            <div className="h-full rounded-full bg-iris transition-[width]" style={{ width: `${(done / files.length) * 100}%` }} />
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <span className="text-[11px] text-cream-sub">{t('{done} sur {total}', { done, total: files.length })}</span>
            <ToolButton kind="ghost" testId="ai-action-stop" onClick={act('dismiss')}>{t('Arrêter')}</ToolButton>
          </div>
        </div>
      )}
      {status === 'done' && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2" role="status">
          <Success>{plural(saved, '{n} fichier téléchargé', '{n} fichiers téléchargés')}</Success>
          <ToolButton icon="folder-open" testId="ai-action-show" onClick={act('show')}>{t('Afficher dans le dossier')}</ToolButton>
        </div>
      )}
      {status === 'cancelled' && <p role="status" className="mt-2 text-[11px] text-cream-sub">{t('Téléchargement annulé.')}</p>}
      {status === 'expired' && <p role="status" className="mt-2 text-[11px] text-cream-sub">{t('La page n’est plus ouverte : refais ta demande.')}</p>}
      {status === 'error' && <p role="alert" className="mt-2 text-[11px] break-words text-pink-button">{action.error}</p>}
      {status === 'done' && failed.length > 0 && (
        <p role="alert" className="mt-2 text-[11px] break-words text-pink-button">{t('Non récupérés : {files}', { files: failed.join(', ') })}</p>
      )}
    </section>
  )
}
