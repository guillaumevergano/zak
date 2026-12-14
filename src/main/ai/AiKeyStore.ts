import { t } from '@shared/i18n'
import { AI_PROVIDERS, aiBaseUrlOrigin, isAiProviderId, maskApiKey, type AiProviderId } from '@shared/ai'
import type { Db } from '../store/db'
import type { Cipher } from '../passwords/PasswordStore'

interface Row {
  provider_id: string
  api_key: Buffer
  hint: string | null
  updated_at: number
  /** The origin the key was saved for (null: saved before keys were bound, the provider's own). */
  base_origin: string | null
}

/** The origin of the provider's own address ('' for the custom server, which has none). */
const defaultOrigin = (providerId: AiProviderId): string => aiBaseUrlOrigin(AI_PROVIDERS[providerId].defaultBaseUrl)

const MAX_KEY_LENGTH = 1_000

/**
 * Provider API keys, encrypted with the OS keychain (`Cipher`, as the saved passwords). The plain
 * key only exists in the main process, just long enough to call the provider: the chrome UI only
 * ever gets `hasKey` and a masked hint.
 */
export class AiKeyStore {
  private readonly select
  private readonly upsert
  private readonly remove
  private readonly all
  private readonly rebindStmt

  constructor(
    db: Db,
    private readonly cipher: Cipher,
    /** False on Linux without a keyring (safeStorage's `basic_text`): keys would be readable from the profile. */
    private readonly isSafe: () => boolean
  ) {
    this.select = db.prepare<[string], Pick<Row, 'api_key' | 'base_origin'>>('SELECT api_key, base_origin FROM ai_provider_keys WHERE provider_id = ?')
    this.upsert = db.prepare<[string, Buffer, string, number, string]>(
      `INSERT INTO ai_provider_keys (provider_id, api_key, hint, updated_at, base_origin) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(provider_id) DO UPDATE SET api_key = excluded.api_key, hint = excluded.hint, updated_at = excluded.updated_at,
         base_origin = excluded.base_origin`
    )
    this.remove = db.prepare<[string]>('DELETE FROM ai_provider_keys WHERE provider_id = ?')
    this.all = db.prepare<[], Pick<Row, 'provider_id' | 'hint' | 'base_origin'>>('SELECT provider_id, hint, base_origin FROM ai_provider_keys')
    // Only a key saved while the provider had no address: one bound to a server stays bound to it.
    this.rebindStmt = db.prepare<[string, string]>("UPDATE ai_provider_keys SET base_origin = ? WHERE provider_id = ? AND COALESCE(base_origin, '') = ''")
  }

  /**
   * Saves (or replaces) the provider's key, for the origin it will be sent to (`origin`: the
   * provider's own by default). Returns its masked hint.
   */
  setKey(providerId: AiProviderId, rawKey: string, origin?: string, now = Date.now()): { hint: string } {
    if (!isAiProviderId(providerId)) throw new Error(t('Fournisseur inconnu.'))
    if (!this.isSafe()) throw new Error(t('Le trousseau du système n’est pas disponible : Zak n’enregistre pas de clé API.'))
    const key = rawKey.trim()
    if (key === '') throw new Error(t('La clé API est vide.'))
    // A key goes into an HTTP header: printable ASCII only, no space or line break that could
    // smuggle another header (nor a character fetch can't encode).
    if (key.length > MAX_KEY_LENGTH || !/^[\x21-\x7e]+$/.test(key)) throw new Error(t('Cette clé API n’a pas un format valide.'))
    const hint = maskApiKey(key)
    this.upsert.run(providerId, this.cipher.encrypt(key), hint, now, origin ?? defaultOrigin(providerId))
    return { hint }
  }

  /** A key saved without an address now belongs to `origin` (the user gave the custom server its first one). */
  rebind(providerId: AiProviderId, origin: string): void {
    this.rebindStmt.run(origin, providerId)
  }

  clearKey(providerId: AiProviderId): void {
    this.remove.run(providerId)
  }

  /**
   * The plain key, for the provider call only (never sent to a renderer, never logged). Null when
   * it was saved for another origin than `origin` (config.json moved the server elsewhere): a key
   * is never sent to an address it wasn't given for.
   */
  getKey(providerId: AiProviderId, origin = defaultOrigin(providerId)): string | null {
    const row = this.select.get(providerId)
    if (!row || (row.base_origin ?? defaultOrigin(providerId)) !== origin) return null
    try {
      return this.cipher.decrypt(row.api_key)
    } catch {
      // Encrypted by another keychain (profile copied to another computer): as if there were none.
      return null
    }
  }

  /**
   * Which providers have a key usable at their current origin (`originOf`), and its hint: what the
   * chrome UI may know.
   */
  listStatus(originOf: (providerId: AiProviderId) => string = defaultOrigin): Map<AiProviderId, { hasKey: boolean; hint: string | null }> {
    const status = new Map<AiProviderId, { hasKey: boolean; hint: string | null }>()
    for (const row of this.all.all()) {
      if (!isAiProviderId(row.provider_id)) continue
      if ((row.base_origin ?? defaultOrigin(row.provider_id)) !== originOf(row.provider_id)) continue
      status.set(row.provider_id, { hasKey: true, hint: row.hint ?? '••••' })
    }
    return status
  }
}
