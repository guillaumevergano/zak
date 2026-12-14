import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { validateProviderBaseUrl, type AiProviderConfig, type AiProviderId, type AiSettings, type AiSidebarState } from '@shared/ai'
import { t } from '@shared/i18n'
import { useAiStore } from '../../store/useAiStore'
import { ToolIcon } from '../../tools/icons'
import { IconButton, inputClass, Note, selectClass, ToolButton } from '../../tools/ui'

const fieldLabel = 'block space-y-1.5 text-[12px] font-medium'
const isMac = navigator.platform.startsWith('Mac')

export function AiSettingsView({ state, provider }: { state: AiSidebarState; provider: AiProviderConfig }): JSX.Element {
  // The account may have changed outside Zak (signed in in a terminal): read it again on opening.
  useEffect(() => {
    if (provider.authMode === 'subscription') void useAiStore.getState().refreshAuth(provider.id)
  }, [provider.id, provider.authMode])

  return (
    <section className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
      <h2 className="mb-3 font-serif text-[21px] leading-tight">{t('Réglages de l’assistant')}</h2>
      <ProviderPicker providers={state.providers} selected={provider.id} />
      {provider.authMode === 'subscription'
        ? <SubscriptionAccount key={provider.id} provider={provider} />
        : <ApiKeySettings key={provider.id} provider={provider} state={state} />}
      <ModelSettings key={'model-' + provider.id} provider={provider} settings={state.settings} />
    </section>
  )
}

/** One line per provider: the ones of today first, then the ones « Bientôt », greyed out. */
function ProviderPicker({ providers, selected }: { providers: AiProviderConfig[]; selected: AiProviderId }): JSX.Element {
  const list = useRef<HTMLDivElement>(null)
  const ordered = [...providers.filter((p) => !p.comingSoon), ...providers.filter((p) => p.comingSoon)]
  const choose = (id: AiProviderId): void => {
    if (id !== selected) void useAiStore.getState().setSettings({ activeProviderId: id })
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const enabled = ordered.filter((p) => !p.comingSoon)
    const at = enabled.findIndex((p) => p.id === selected)
    const next = enabled[(at + step + enabled.length) % enabled.length]
    if (!next) return
    choose(next.id)
    list.current?.querySelector<HTMLButtonElement>(`[data-testid="ai-provider-${next.id}"]`)?.focus()
  }

  return (
    <div className="space-y-1.5">
      <span id="ai-provider-label" className="block text-[12px] font-medium">{t('Fournisseur')}</span>
      <div ref={list} role="radiogroup" aria-labelledby="ai-provider-label" data-testid="ai-provider-list" className="space-y-1" onKeyDown={onKeyDown}>
        {ordered.map((p) => {
          const checked = p.id === selected
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-disabled={p.comingSoon || undefined}
              disabled={p.comingSoon}
              tabIndex={p.comingSoon ? -1 : checked ? 0 : -1}
              data-testid={`ai-provider-${p.id}`}
              onClick={() => choose(p.id)}
              className={`flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                p.comingSoon
                  ? 'cursor-not-allowed border-transparent opacity-50'
                  : checked
                    ? 'cursor-pointer border-iris bg-iris-bg text-iris-text'
                    : 'cursor-pointer border-cream-edge hover:bg-raised'
              }`}
            >
              <span
                aria-hidden
                className={`grid size-3.5 shrink-0 place-items-center rounded-full border ${checked ? 'border-iris' : 'border-cream-edge'}`}
              >
                {checked && <span className="size-1.5 rounded-full bg-iris" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] font-medium">{p.name}</span>
                {!p.comingSoon && p.authMode === 'subscription' && (
                  <span className="block truncate text-[11px] text-cream-sub">
                    {p.id === 'codex' ? t('Ton abonnement ChatGPT') : t('Ton compte Google')}
                  </span>
                )}
              </span>
              <ProviderBadge provider={p} />
            </button>
          )
        })}
      </div>
    </div>
  )
}

function ProviderBadge({ provider }: { provider: AiProviderConfig }): JSX.Element | null {
  const badge = 'shrink-0 rounded-[5px] px-[7px] py-[3px] text-[10px] font-medium'
  if (provider.comingSoon) return <span data-testid="ai-provider-soon" className={badge + ' bg-raised text-cream-sub'}>{t('Bientôt')}</span>
  const sub = provider.subscription
  if (!sub) return null
  if (!sub.installed) return <span className={badge + ' bg-raised text-cream-sub'}>{t('Non installé')}</span>
  return sub.signedIn
    ? <span className={badge + ' bg-iris-bg text-iris-text'}>{t('Connecté')}</span>
    : <span className={badge + ' bg-raised text-cream-sub'}>{t('Non connecté')}</span>
}

/** The provider's account: install, sign in, check, sign out. No key: the subscription is the key. */
function SubscriptionAccount({ provider }: { provider: AiProviderConfig }): JSX.Element {
  const busy = useAiStore((s) => s.authBusy)
  const sub = provider.subscription
  const codex = provider.id === 'codex'
  const install = codex ? 'npm install -g @openai/codex' : 'npm install -g @google/gemini-cli'
  const { login, logout, refreshAuth } = useAiStore.getState()

  return (
    <div data-testid="ai-account" className="mt-4 space-y-2.5 border-t border-cream-edge pt-3">
      <span className="block text-[12px] font-medium">{t('Compte')}</span>
      {!sub ? (
        <p role="status" className="text-[12px] text-cream-sub">{t('Vérification du compte…')}</p>
      ) : !sub.installed ? (
        <>
          <Note icon="info" className="items-start">
            {codex
              ? t('Codex CLI n’est pas installé sur cet ordinateur. Installe-le dans un terminal, puis vérifie à nouveau :')
              : t('Gemini CLI n’est pas installé sur cet ordinateur. Installe-le dans un terminal, puis vérifie à nouveau :')}
          </Note>
          <code data-testid="ai-install-command" className="block rounded-lg bg-field px-2.5 py-2 font-mono text-[11px] break-all select-all">{install}</code>
          <div className="flex flex-wrap gap-1.5">
            {!codex && isMac && (
              <ToolButton kind="primary" testId="ai-login" disabled={busy} onClick={() => void login(provider.id)}>{t('Installer et connecter')}</ToolButton>
            )}
            <ToolButton icon="refresh-cw" testId="ai-refresh-auth" disabled={busy} onClick={() => void refreshAuth(provider.id)}>{t('Vérifier à nouveau')}</ToolButton>
          </div>
        </>
      ) : sub.signedIn ? (
        <>
          <p role="status" data-testid="ai-account-status" className="flex min-w-0 flex-wrap items-center gap-1.5 text-[12px] font-medium text-iris-text">
            <ToolIcon name="check" size={14} /> {t('Connecté')}
            {sub.account && <span className="min-w-0 truncate font-normal text-cream-ink">{sub.account}</span>}
            {sub.plan && <span className="rounded-[5px] bg-iris-bg px-[7px] py-[2px] text-[10px] uppercase">{sub.plan}</span>}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <ToolButton icon="refresh-cw" testId="ai-refresh-auth" disabled={busy} onClick={() => void refreshAuth(provider.id)}>{t('Actualiser')}</ToolButton>
            <ToolButton kind="danger" testId="ai-logout" disabled={busy} onClick={() => void logout(provider.id)}>{t('Déconnecter')}</ToolButton>
          </div>
        </>
      ) : (
        <>
          <p data-testid="ai-account-status" className="text-[12px] text-cream-sub">
            {codex ? t('Connecte ton compte ChatGPT (Plus, Pro…) : aucune clé API n’est nécessaire.') : t('Connecte ton compte Google : aucune clé API n’est nécessaire.')}
          </p>
          <div className="flex flex-wrap gap-1.5">
            <ToolButton kind="primary" testId="ai-login" disabled={busy} onClick={() => void login(provider.id)}>
              {codex ? t('Se connecter avec ChatGPT') : t('Se connecter avec Google')}
            </ToolButton>
            <ToolButton icon="refresh-cw" testId="ai-refresh-auth" disabled={busy} onClick={() => void refreshAuth(provider.id)}>{t('Vérifier la connexion')}</ToolButton>
          </div>
          {sub.loggingIn && (
            <p role="status" data-testid="ai-login-pending" className="flex items-center gap-1.5 text-[12px] text-cream-sub">
              <span className="size-1.5 rounded-full bg-iris motion-safe:animate-pulse" aria-hidden />
              {codex ? t('Connexion en cours dans un onglet…') : t('Connexion en cours dans le Terminal…')}
            </p>
          )}
        </>
      )}
    </div>
  )
}

/** API-key providers (all « Bientôt » for now): address and key. */
function ApiKeySettings({ state, provider }: { state: AiSidebarState; provider: AiProviderConfig }): JSX.Element {
  const { id } = provider
  const { settings } = state
  const canEditUrl = id === 'custom' || id === 'ollama'
  const [baseUrlDraft, setBaseUrl] = useState<string | null>(null)
  const [customNameDraft, setCustomName] = useState<string | null>(null)
  const [key, setKey] = useState('')
  const [urlError, setUrlError] = useState<string | null>(null)
  const [savingKey, setSavingKey] = useState(false)
  const [savingEndpoint, setSavingEndpoint] = useState(false)
  const baseUrl = baseUrlDraft ?? provider.baseUrl
  const customName = customNameDraft ?? settings.customName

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

    </>
  )
}

/** The model: the provider's list (« Actualiser les modèles » where it can be read), or one typed. */
function ModelSettings({ provider, settings }: { provider: AiProviderConfig; settings: AiSettings }): JSX.Element {
  const { id } = provider
  const [modelDraft, setModelDraft] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const modelListLoading = useAiStore((s) => s.modelListLoading)
  const model = settings.activeModels[id] ?? provider.defaultModels[0] ?? ''
  const models = [...new Set([...(model ? [model] : []), ...provider.models])]
  const canEditUrl = id === 'custom' || id === 'ollama'
  // Codex lists the models of the account; Gemini CLI has no list to read.
  const canList = !modelListLoading && (provider.authMode === 'subscription'
    ? provider.kind === 'codex' && Boolean(provider.subscription?.signedIn)
    : !(provider.requiresApiKey && !provider.hasKey) && !(canEditUrl && !provider.baseUrl))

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
        disabled={!canList}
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
  )
}
