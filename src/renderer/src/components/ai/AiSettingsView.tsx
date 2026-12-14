import { useState } from 'react'
import { isAiProviderId, validateProviderBaseUrl, type AiProviderConfig, type AiSettings, type AiSidebarState } from '@shared/ai'
import { t } from '@shared/i18n'
import { useAiStore } from '../../store/useAiStore'
import { ToolIcon } from '../../tools/icons'
import { IconButton, inputClass, Note, selectClass, ToolButton } from '../../tools/ui'

const fieldLabel = 'block space-y-1.5 text-[12px] font-medium'

export function AiSettingsView({ state, provider }: { state: AiSidebarState; provider: AiProviderConfig }): JSX.Element {
  return (
    <section className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
      <h2 className="mb-3 font-serif text-[21px] leading-tight">{t('Réglages de l’assistant')}</h2>
      <label className={fieldLabel}>
        <span>{t('Fournisseur')}</span>
        <select
          data-testid="ai-provider-select"
          className={selectClass + ' block w-full'}
          value={provider.id}
          onChange={(event) => {
            const id = event.currentTarget.value
            if (isAiProviderId(id)) void useAiStore.getState().setSettings({ activeProviderId: id })
          }}
        >
          {state.providers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <ProviderSettings key={provider.id} provider={provider} state={state} />
    </section>
  )
}

function ProviderSettings({ state, provider }: { state: AiSidebarState; provider: AiProviderConfig }): JSX.Element {
  const { id } = provider
  const { settings } = state
  const canEditUrl = id === 'custom' || id === 'ollama'
  const [baseUrlDraft, setBaseUrl] = useState<string | null>(null)
  const [customNameDraft, setCustomName] = useState<string | null>(null)
  const [key, setKey] = useState('')
  const [modelDraft, setModelDraft] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [urlError, setUrlError] = useState<string | null>(null)
  const [savingKey, setSavingKey] = useState(false)
  const [savingEndpoint, setSavingEndpoint] = useState(false)
  const modelListLoading = useAiStore((s) => s.modelListLoading)
  const baseUrl = baseUrlDraft ?? provider.baseUrl
  const customName = customNameDraft ?? settings.customName
  const model = settings.activeModels[id] ?? provider.defaultModels[0] ?? ''
  const models = [...new Set([...(model ? [model] : []), ...provider.models])]

  async function saveEndpoint(): Promise<void> {
    setUrlError(null)
    let url = ''
    try {
      if (baseUrl.trim()) url = validateProviderBaseUrl(baseUrl)
    } catch (error) {
      if (error instanceof Error) setUrlError(error.message)
      return
    }
    const current = useAiStore.getState().state?.settings ?? settings
    if (!canEditUrl) return
    const baseUrls = { ...current.baseUrls }
    const editable = id as 'custom' | 'ollama'
    if (url) baseUrls[editable] = url
    else delete baseUrls[editable]
    setSavingEndpoint(true)
    try {
      if (await useAiStore.getState().setSettings({ baseUrls, ...(id === 'custom' ? { customName } : {}) })) {
        setBaseUrl(null)
        setCustomName(null)
      }
    } finally {
      setSavingEndpoint(false)
    }
  }

  async function saveKey(clear = false): Promise<void> {
    setSavingKey(true)
    const { setApiKey, clearApiKey } = useAiStore.getState()
    try {
      const saved = clear ? await clearApiKey(id) : await setApiKey(id, key.trim())
      if (saved) setKey('')
    } finally {
      setSavingKey(false)
    }
  }

  async function selectModel(value: string, custom = false): Promise<void> {
    const current = useAiStore.getState().state?.settings ?? settings
    const patch: Partial<AiSettings> = { activeModels: { ...current.activeModels, [id]: value } }
    if (custom) patch.customModels = {
      ...current.customModels,
      [id]: [...new Set([value, ...(current.customModels[id] ?? [])])]
    }
    if (await useAiStore.getState().setSettings(patch) && custom) setModelDraft('')
  }

  async function refresh(): Promise<void> {
    setNotice(null)
    const found = await useAiStore.getState().listModels(id)
    if (found) setNotice(found.length ? t('Liste des modèles actualisée') : t('Aucun modèle trouvé'))
  }

  return (
    <>
      {canEditUrl && (
        <form noValidate className="mt-4 space-y-2.5 border-t border-cream-edge pt-3" onSubmit={(event) => { event.preventDefault(); void saveEndpoint() }}>
          {id === 'custom' && (
            <label className={fieldLabel}>
              <span>{t('Nom du fournisseur')}</span>
              <input className={inputClass} value={customName} maxLength={60} disabled={savingEndpoint} onChange={(event) => setCustomName(event.currentTarget.value)} />
            </label>
          )}
          <label className={fieldLabel}>
            <span>{t('Adresse du fournisseur')}</span>
            <input
              data-testid="ai-baseurl-input"
              className={inputClass + ' font-mono'}
              placeholder={id === 'ollama' ? provider.defaultBaseUrl : 'https://…'}
              type="url"
              spellCheck={false}
              value={baseUrl}
              disabled={savingEndpoint}
              aria-invalid={Boolean(urlError)}
              onChange={(event) => { setBaseUrl(event.currentTarget.value); setUrlError(null) }}
            />
          </label>
          {urlError && <p role="alert" className="text-[12px] text-pink-button">{urlError}</p>}
          <ToolButton submit testId="ai-baseurl-save" disabled={savingEndpoint || (baseUrlDraft === null && customNameDraft === null)}>{t('Enregistrer l’adresse')}</ToolButton>
        </form>
      )}

      <form className="mt-4 space-y-2.5 border-t border-cream-edge pt-3" onSubmit={(event) => { event.preventDefault(); void saveKey() }}>
        {provider.hasKey && (
          <p role="status" className="flex items-center gap-1.5 text-[12px] font-medium text-iris-text">
            <ToolIcon name="check" size={14} /> {t('Clé enregistrée')}
            <span className="font-mono">{provider.keyHint}</span>
          </p>
        )}
        {!state.keychainAvailable && <Note icon="shield-alert">{t('Le trousseau système est indisponible. Zak ne peut pas enregistrer de clé API.')}</Note>}
        <label className={fieldLabel}>
          <span>{provider.requiresApiKey ? t('Clé API') : t('Clé API (facultative)')}</span>
          <input
            data-testid="ai-apikey-input"
            className={inputClass + ' font-mono'}
            type="password"
            autoComplete="off"
            value={key}
            maxLength={1000}
            disabled={!state.keychainAvailable || savingKey}
            spellCheck={false}
            onChange={(event) => setKey(event.currentTarget.value)}
          />
        </label>
        <div className="flex flex-wrap gap-1.5">
          <ToolButton submit kind="primary" testId="ai-apikey-save" disabled={!state.keychainAvailable || !key.trim() || savingKey}>{t('Enregistrer la clé')}</ToolButton>
          {provider.hasKey && (
            <ToolButton kind="danger" testId="ai-apikey-clear" onClick={() => void saveKey(true)} disabled={savingKey}>{t('Supprimer la clé')}</ToolButton>
          )}
        </div>
      </form>

      <div className="mt-4 space-y-2.5 border-t border-cream-edge pt-3">
        <label className={fieldLabel}>
          <span>{t('Modèle')}</span>
          <select
            data-testid="ai-model-select"
            className={selectClass + ' block w-full'}
            value={model}
            onChange={(event) => void selectModel(event.currentTarget.value)}
          >
            {!model && <option value="" disabled>{t('Choisis un modèle')}</option>}
            {models.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <ToolButton
          icon="refresh-cw"
          onClick={() => void refresh()}
          testId="ai-refresh-models"
          disabled={modelListLoading || (provider.requiresApiKey && !provider.hasKey) || (canEditUrl && !provider.baseUrl)}
        >
          {modelListLoading ? t('Actualisation…') : t('Actualiser les modèles')}
        </ToolButton>
        {notice && <p role="status" className="text-[12px] text-cream-sub">{notice}</p>}
        <form className="space-y-1.5" onSubmit={(event) => { event.preventDefault(); if (modelDraft.trim()) void selectModel(modelDraft.trim(), true) }}>
          <label className={fieldLabel} htmlFor="ai-custom-model">{t('Identifiant de modèle personnalisé')}</label>
          <div className="flex items-center gap-1.5">
            <input
              id="ai-custom-model"
              data-testid="ai-custom-model-input"
              className={inputClass + ' font-mono'}
              spellCheck={false}
              maxLength={200}
              value={modelDraft}
              onChange={(event) => setModelDraft(event.currentTarget.value)}
            />
            <IconButton icon="plus" label={t('Ajouter le modèle')} disabled={!modelDraft.trim()} onClick={() => void selectModel(modelDraft.trim(), true)} />
          </div>
        </form>
      </div>
    </>
  )
}
