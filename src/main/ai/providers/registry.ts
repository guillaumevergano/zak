import { t } from '@shared/i18n'
import { AI_PROVIDERS, hasEditableBaseUrl, validateProviderBaseUrl, type AiProviderId } from '@shared/ai'
import { createAnthropicAdapter } from './anthropic'
import { createGeminiAdapter } from './gemini'
import { createOllamaAdapter } from './ollama'
import { createOpenAiCompatibleAdapter } from './openaiCompatible'
import { AiHttpError, AiStreamError, type AiChatTurn, type AiProviderAdapter, type AiStreamCallbacks, type FetchFn } from './types'

export type AiErrorKind = 'auth' | 'rate_limit' | 'not_found' | 'network' | 'bad_request' | 'server' | 'stream' | 'config' | 'cancelled'

/** An error ready for the user: its message names the provider and what to do, never a key. */
export class AiProviderError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message: string,
    readonly status?: number
  ) {
    super(message)
    this.name = 'AiProviderError'
  }
}

export const isAbortError = (err: unknown): boolean =>
  err instanceof Error && (err.name === 'AbortError' || (err as { code?: string }).code === 'ABORT_ERR')

/** The secrets of a call, and anything shaped like an API key, out of a provider's message. */
export function redactSecrets(text: string, secrets: (string | null | undefined)[] = []): string {
  let clean = text
  for (const secret of secrets) if (secret && secret.length >= 4) clean = clean.split(secret).join('••••')
  return clean
    .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, '••••')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, '••••')
    .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ••••')
}

const NETWORK_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'])

function isNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const cause = (err as { cause?: { code?: string } }).cause
  const code = (err as { code?: string }).code ?? cause?.code
  return (code !== undefined && NETWORK_CODES.has(code)) || (err.name === 'TypeError' && /fetch failed|network/i.test(err.message))
}

/** Turns whatever a call threw into an `AiProviderError` with a clear, key-free message. */
export function normalizeProviderError(err: unknown, providerId: AiProviderId, providerName: string, apiKey: string | null): AiProviderError {
  if (err instanceof AiProviderError) return err
  if (isAbortError(err)) return new AiProviderError('cancelled', t('Réponse arrêtée.'))
  const detail = (text: string): string => redactSecrets(text, [apiKey]).replace(/\s+/g, ' ').trim().slice(0, 300)
  if (err instanceof AiHttpError) {
    const { status } = err
    if (status === 401 || status === 403) {
      return new AiProviderError('auth', t('{provider} refuse la clé API. Vérifie-la dans les réglages de l’assistant.', { provider: providerName }), status)
    }
    if (status === 429) return new AiProviderError('rate_limit', t('{provider} limite les requêtes pour le moment. Réessaie dans un moment.', { provider: providerName }), status)
    if (status === 404) return new AiProviderError('not_found', t('Modèle ou adresse introuvable chez {provider}.', { provider: providerName }), status)
    if (status >= 500) {
      return new AiProviderError('server', t('{provider} ne répond pas correctement (erreur {status}). Réessaie dans un moment.', { provider: providerName, status }), status)
    }
    const said = detail(err.detail)
    return new AiProviderError(
      'bad_request',
      said ? t('{provider} a refusé la requête : {detail}', { provider: providerName, detail: said }) : t('{provider} a refusé la requête (erreur {status}).', { provider: providerName, status }),
      status
    )
  }
  if (err instanceof AiStreamError) {
    const said = detail(err.detail)
    return new AiProviderError('stream', said ? t('{provider} a interrompu la réponse : {detail}', { provider: providerName, detail: said }) : t('{provider} a interrompu la réponse.', { provider: providerName }))
  }
  if (isNetworkError(err)) {
    return new AiProviderError(
      'network',
      providerId === 'ollama'
        ? t('Impossible de joindre Ollama. Vérifie qu’il est lancé sur cet ordinateur.')
        : t('Impossible de joindre {provider}. Vérifie ta connexion et l’adresse du fournisseur.', { provider: providerName })
    )
  }
  // Anything else (a body that isn't what the protocol says): no internal message, which could
  // carry request details.
  return new AiProviderError('server', t('{provider} a renvoyé une réponse inattendue.', { provider: providerName }))
}

export interface AiCallTarget {
  providerId: AiProviderId
  /** As shown to the user (the custom provider's own name). */
  providerName: string
  baseUrl: string
  apiKey: string | null
}

/**
 * The provider adapters by id. Every call goes through here: the base URL is validated again
 * (config.json can be edited by hand), a missing key is caught before anything is sent, and errors
 * come out normalized.
 */
export class ProviderRegistry {
  private readonly adapters: Record<AiProviderId, AiProviderAdapter>

  constructor(fetchFn: FetchFn = (input, init) => fetch(input, init), overrides: Partial<Record<AiProviderId, AiProviderAdapter>> = {}) {
    this.adapters = {
      openai: createOpenAiCompatibleAdapter('openai', fetchFn),
      deepseek: createOpenAiCompatibleAdapter('deepseek', fetchFn),
      mistral: createOpenAiCompatibleAdapter('mistral', fetchFn),
      openrouter: createOpenAiCompatibleAdapter('openrouter', fetchFn),
      custom: createOpenAiCompatibleAdapter('custom', fetchFn),
      anthropic: createAnthropicAdapter(fetchFn),
      gemini: createGeminiAdapter(fetchFn),
      ollama: createOllamaAdapter(fetchFn),
      ...overrides
    }
  }

  adapter(id: AiProviderId): AiProviderAdapter {
    return this.adapters[id]
  }

  /**
   * Checks what can be checked before calling: address, key, model. A cloud provider is always
   * called at its own address, whatever the target says (only Ollama and the custom server move).
   */
  private prepare(target: AiCallTarget): string {
    if (!hasEditableBaseUrl(target.providerId)) target = { ...target, baseUrl: AI_PROVIDERS[target.providerId].defaultBaseUrl }
    if (target.baseUrl.trim() === '') throw new AiProviderError('config', t('Indique l’adresse de {provider} dans les réglages de l’assistant.', { provider: target.providerName }))
    let baseUrl: string
    try {
      baseUrl = validateProviderBaseUrl(target.baseUrl)
    } catch (err) {
      throw new AiProviderError('config', (err as Error).message)
    }
    if (AI_PROVIDERS[target.providerId].requiresApiKey && !target.apiKey) {
      throw new AiProviderError('config', t('Ajoute une clé API pour {provider} dans les réglages de l’assistant.', { provider: target.providerName }))
    }
    return baseUrl
  }

  async streamChat(target: AiCallTarget & { model: string; messages: AiChatTurn[]; maxTokens?: number }, callbacks: AiStreamCallbacks, signal: AbortSignal): Promise<void> {
    const baseUrl = this.prepare(target)
    if (target.model.trim() === '') throw new AiProviderError('config', t('Choisis un modèle pour {provider}.', { provider: target.providerName }))
    try {
      await this.adapters[target.providerId].streamChat(
        { baseUrl, apiKey: target.apiKey, model: target.model.trim(), messages: target.messages, maxTokens: target.maxTokens },
        callbacks,
        signal
      )
    } catch (err) {
      throw normalizeProviderError(err, target.providerId, target.providerName, target.apiKey)
    }
    if (signal.aborted) throw new AiProviderError('cancelled', t('Réponse arrêtée.'))
  }

  /** The models the provider offers (installed ones for Ollama), sorted, without duplicates. */
  async listModels(target: AiCallTarget, signal: AbortSignal): Promise<string[]> {
    const baseUrl = this.prepare(target)
    const adapter = this.adapters[target.providerId]
    if (!adapter.listModels) return []
    try {
      const models = await adapter.listModels({ baseUrl, apiKey: target.apiKey }, signal)
      return [...new Set(models.map((m) => m.trim()).filter((m) => m !== ''))]
    } catch (err) {
      throw normalizeProviderError(err, target.providerId, target.providerName, target.apiKey)
    }
  }
}
