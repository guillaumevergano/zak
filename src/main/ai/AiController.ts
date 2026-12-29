import { t } from '@shared/i18n'
import {
  AI_EDITABLE_BASE_URL_PROVIDERS,
  AI_MAX_CONTEXT_TABS,
  AI_MAX_USER_TEXT,
  AI_PROVIDER_IDS,
  AI_PROVIDERS,
  aiBaseUrlOrigin,
  aiProviderBaseUrl,
  buildPromptMessages,
  conversationTitle,
  isAiProviderId,
  isSelectableAiProvider,
  type AiMessage,
  type AiProviderConfig,
  type AiProviderId,
  type AiPromptTab,
  type AiSendMessageInput,
  type AiSettings,
  type AiSidebarState,
  type AiStreamEvent,
  type AiSubscriptionStatus,
  type AiTabContextRef
} from '@shared/ai'
import { documentNames, parseDownloadBlock, visibleAnswer, type AiDownloadAction } from '@shared/aiActions'
import type { EventChannels } from '@shared/ipc'
import type { ClearPeriod, TabId } from '@shared/types'
import { periodStart } from '../store/history'
import type { BrowserWindowHandle } from '../windows/WindowManager'
import type { AiKeyStore } from './AiKeyStore'
import { MemoryAiConversationStore, type AiChatRepository } from './AiConversationStore'
import { extractTabContent, hostOf } from './pageContext'
import type { PageDownloader } from './PageDownloader'
import { readPageLinks, type PageLinks } from './pageLinks'
import { AiProviderError, type ProviderRegistry } from './providers/registry'

/** What the controller needs of the window manager (an interface: unit tests give a fake). */
export interface AiWindows {
  all(): BrowserWindowHandle[]
  send<C extends 'ai:state' | 'ai:stream'>(handle: BrowserWindowHandle, channel: C, payload: EventChannels[C]): void
}

export interface AiControllerDeps {
  windows: AiWindows
  settings: { getAi(): AiSettings; setAi(patch: Partial<AiSettings>): AiSettings }
  keys: AiKeyStore
  /** Normal windows' conversations (SQLite). */
  persistent: AiChatRepository
  registry: ProviderRegistry
  keychainAvailable: () => boolean
  extract?: typeof extractTabContent
  /** What can be clicked on an attached page; without it (and `downloader`), the assistant only answers. */
  readLinks?: typeof readPageLinks
  downloader?: Pick<PageDownloader, 'run'>
  /** Shows a downloaded file in its folder. */
  showFile?: (path: string) => void
}

/** A download proposed under an answer, while its page may still be there. */
interface PendingAction {
  handle: BrowserWindowHandle
  repo: AiChatRepository
  conversationId: string
  tabId: TabId
  token: string
  items: { index: number; link: PageLinks['links'][number] }[]
  action: AiDownloadAction
  /** Set while it runs. */
  controller: AbortController | null
}

/** What the model is told of its own earlier proposals (their block is never kept in the text). */
const actionNote = (action: AiDownloadAction): string =>
  `[Zak: download of ${action.files.length} file(s) from ${action.host}, ${action.zip ? 'as one zip' : 'as separate files'}: ${action.status}]`

interface ActiveStream {
  controller: AbortController
  conversationId: string
  messageId: string
}

/** Pieces of an answer are sent to the sidebar at most this often (fewer IPC messages). */
const FLUSH_MS = 40
const LIST_MODELS_TIMEOUT_MS = 15_000

/**
 * The AI assistant sidebar (main side): settings, keys, conversations of each window (private
 * ones in memory only), reading the attached tabs, and streaming the answer to the window that
 * asked. One answer at a time per window; closing the window stops it.
 */
export class AiController {
  private readonly privateStores = new Map<number, MemoryAiConversationStore>()
  /** The conversation each window shows (null: a new one). */
  private readonly selected = new Map<number, string | null>()
  private readonly active = new Map<number, ActiveStream>()
  /** By message. Gone at quit: the store then says « expired ». */
  private readonly actions = new Map<string, PendingAction>()
  private readonly extract: typeof extractTabContent
  /** The settings as last sent to the windows. */
  private shownSettings = ''
  /**
   * « Share the tab shown » of each private window: off until turned on there, and never written to
   * the shared setting (a private window does not share a page unless asked to, in that window).
   */
  private readonly privateSharing = new Map<number, boolean>()
  /** The last known account of each subscription provider (never a token). */
  private readonly authStatus = new Map<AiProviderId, AiSubscriptionStatus>()
  private readonly authRefreshing = new Map<AiProviderId, Promise<AiSubscriptionStatus | null>>()
  /** Asked again while a read was running: read once more when it ends (a change is never lost). */
  private readonly authRefreshAgain = new Set<AiProviderId>()
  /** The providers whose account was read once already (read when a sidebar first shows them). */
  private readonly authRequested = new Set<AiProviderId>()
  private readonly offAuthChanged: () => void

  constructor(private readonly deps: AiControllerDeps) {
    this.extract = deps.extract ?? extractTabContent
    // Answers cut by a quit or a crash: not « streaming » forever.
    deps.persistent.markInterrupted()
    // A sign-in finished (in a Zak tab, in the Terminal) or a sign-out: every sidebar follows.
    this.offAuthChanged = deps.registry.onAuthChanged((id) => void this.refreshAuthStatus(id))
  }

  /** The subscription providers that can be used today. */
  private subscriptionIds(): AiProviderId[] {
    return AI_PROVIDER_IDS.filter((id) => AI_PROVIDERS[id].authMode === 'subscription' && !AI_PROVIDERS[id].comingSoon)
  }

  /** Reads a subscription provider's account again; the windows get it if it changed. */
  refreshAuthStatus(id: AiProviderId): Promise<AiSubscriptionStatus | null> {
    this.authRequested.add(id)
    const running = this.authRefreshing.get(id)
    if (running) {
      // The account may have changed after the running read started: it reads once more.
      this.authRefreshAgain.add(id)
      return running
    }
    const job = (async () => {
      let status: AiSubscriptionStatus | null
      do {
        this.authRefreshAgain.delete(id)
        status = await this.readAuthStatus(id)
      } while (this.authRefreshAgain.has(id))
      return status
    })().finally(() => this.authRefreshing.delete(id))
    this.authRefreshing.set(id, job)
    return job
  }

  private async readAuthStatus(id: AiProviderId): Promise<AiSubscriptionStatus | null> {
    let status: AiSubscriptionStatus | null
    try {
      status = await this.deps.registry.getSubscriptionStatus(id)
    } catch {
      // The CLI is there but did not answer: not signed in, as far as Zak can tell.
      const before = this.authStatus.get(id)
      status = { installed: before?.installed ?? true, signedIn: false, account: null, plan: null, loggingIn: false }
    }
    if (!status) return null
    const before = JSON.stringify(this.authStatus.get(id) ?? null)
    this.authStatus.set(id, status)
    if (JSON.stringify(status) !== before) this.broadcast()
    return status
  }

  /** Every subscription provider's account, read again (in the background). */
  refreshAllAuth(): Promise<void> {
    return Promise.all(this.subscriptionIds().map((id) => this.refreshAuthStatus(id))).then(() => undefined)
  }

  /**
   * The account of the provider the sidebar uses, read again: only that one, so opening the
   * assistant with Gemini chosen never starts `codex app-server` (the others are read when the
   * settings show them).
   */
  private refreshActiveAuth(settings: AiSettings): void {
    const id = settings.activeProviderId
    if (this.subscriptionIds().includes(id)) void this.refreshAuthStatus(id)
  }

  private subscriptionProvider(providerId: AiProviderId): AiProviderId {
    if (!isAiProviderId(providerId) || AI_PROVIDERS[providerId].authMode !== 'subscription' || AI_PROVIDERS[providerId].comingSoon) {
      throw new Error(t('Fournisseur inconnu.'))
    }
    return providerId
  }

  /** Starts the provider's own sign-in: ChatGPT's page opens in a new tab of this window. */
  async login(handle: BrowserWindowHandle, providerId: AiProviderId): Promise<AiSidebarState> {
    const id = this.subscriptionProvider(providerId)
    const status = await this.deps.registry.startLogin(id, (url) => {
      if (/^https:\/\//i.test(url) && !handle.window.isDestroyed()) handle.tabs.create(url)
    })
    this.authStatus.set(id, status)
    this.broadcast()
    return this.state(handle)
  }

  async logout(handle: BrowserWindowHandle, providerId: AiProviderId): Promise<AiSidebarState> {
    const id = this.subscriptionProvider(providerId)
    const status = await this.deps.registry.logout(id)
    this.authStatus.set(id, status)
    this.broadcast()
    return this.state(handle)
  }

  /** Asked by the settings (opened, « Check again »): this provider, and the others shown beside it. */
  async refreshAuth(handle: BrowserWindowHandle, providerId: AiProviderId): Promise<AiSidebarState> {
    const id = this.subscriptionProvider(providerId)
    for (const other of this.subscriptionIds()) if (other !== id) void this.refreshAuthStatus(other)
    await this.refreshAuthStatus(id)
    return this.state(handle)
  }

  /** Quitting: the CLIs running in the background stop. */
  dispose(): void {
    this.offAuthChanged()
    this.deps.registry.dispose()
  }

  private repo(handle: BrowserWindowHandle): AiChatRepository {
    if (!handle.private) return this.deps.persistent
    let store = this.privateStores.get(handle.window.id)
    if (!store) {
      store = new MemoryAiConversationStore()
      this.privateStores.set(handle.window.id, store)
    }
    return store
  }

  private providerName(id: AiProviderId, settings: AiSettings): string {
    return id === 'custom' ? settings.customName || t('Personnalisé (compatible OpenAI)') : AI_PROVIDERS[id].name
  }

  /** The origin the provider's key is sent to, with these settings. */
  private origin(settings: AiSettings, id: AiProviderId): string {
    return aiBaseUrlOrigin(aiProviderBaseUrl(settings, id))
  }

  private providers(settings: AiSettings): AiProviderConfig[] {
    const status = this.deps.keys.listStatus((id) => this.origin(settings, id))
    return AI_PROVIDER_IDS.map((id) => {
      const meta = AI_PROVIDERS[id]
      const key = status.get(id)
      return {
        id,
        name: this.providerName(id, settings),
        kind: meta.kind,
        authMode: meta.authMode,
        comingSoon: meta.comingSoon,
        subscription: meta.authMode === 'subscription' ? (this.authStatus.get(id) ?? null) : null,
        baseUrl: aiProviderBaseUrl(settings, id),
        defaultBaseUrl: meta.defaultBaseUrl,
        requiresApiKey: meta.requiresApiKey,
        hasKey: key?.hasKey ?? false,
        keyHint: key?.hint ?? null,
        defaultModels: [...meta.defaultModels],
        models: [...new Set([...meta.defaultModels, ...(settings.customModels[id] ?? [])])]
      }
    })
  }

  /** The settings as this window sees them (a private window has its own « share the tab shown »). */
  private windowSettings(handle: BrowserWindowHandle): AiSettings {
    const settings = this.deps.settings.getAi()
    return handle.private ? { ...settings, includeCurrentTab: this.privateSharing.get(handle.window.id) ?? false } : settings
  }

  state(handle: BrowserWindowHandle): AiSidebarState {
    const settings = this.windowSettings(handle)
    // The accounts are read the first time a sidebar shows (not at launch: nothing runs for
    // someone who never opens the assistant).
    if (settings.open && !this.authRequested.has(settings.activeProviderId)) this.refreshActiveAuth(settings)
    const repo = this.repo(handle)
    const id = this.selected.get(handle.window.id) ?? null
    const conversation = id ? repo.getConversation(id) : null
    if (id && !conversation) this.selected.set(handle.window.id, null)
    const active = this.active.get(handle.window.id)
    return {
      settings,
      providers: this.providers(settings),
      conversations: repo.listConversations(),
      conversation,
      streaming: active ? { conversationId: active.conversationId, messageId: active.messageId } : null,
      private: handle.private,
      keychainAvailable: this.deps.keychainAvailable()
    }
  }

  /** Every window gets its state again (settings and keys are shared; normal windows share their conversations). */
  broadcast(): void {
    this.shownSettings = JSON.stringify(this.deps.settings.getAi())
    for (const handle of this.deps.windows.all()) this.deps.windows.send(handle, 'ai:state', this.state(handle))
  }

  /** config.json changed (maybe outside Zak: by hand, by an agent): the sidebars follow. */
  settingsChanged(): void {
    if (JSON.stringify(this.deps.settings.getAi()) !== this.shownSettings) this.broadcast()
  }

  /** The windows that show the same conversations as `handle`: all normal ones, or this private one. */
  private broadcastLike(handle: BrowserWindowHandle): void {
    if (handle.private) this.deps.windows.send(handle, 'ai:state', this.state(handle))
    else for (const other of this.deps.windows.all()) if (!other.private) this.deps.windows.send(other, 'ai:state', this.state(other))
  }

  setSettings(handle: BrowserWindowHandle, patch: Partial<AiSettings>): AiSidebarState {
    const rest: Partial<AiSettings> = { ...patch }
    // A provider still « Bientôt » cannot be chosen: the current one stays.
    if ('activeProviderId' in rest && !isSelectableAiProvider(rest.activeProviderId)) delete rest.activeProviderId
    // Opening the sidebar reads the accounts again (a sign-in may have happened outside Zak).
    if (rest.open === true) this.refreshActiveAuth({ ...this.deps.settings.getAi(), ...rest })
    if (handle.private && typeof patch?.includeCurrentTab === 'boolean') {
      // Only this private window: the shared setting stays as it is.
      this.privateSharing.set(handle.window.id, patch.includeCurrentTab)
      delete rest.includeCurrentTab
      this.deps.windows.send(handle, 'ai:state', this.state(handle))
    }
    if (Object.keys(rest).length === 0) return this.state(handle)
    const before = this.deps.settings.getAi()
    const after = this.deps.settings.setAi(rest)
    let keysChanged = false
    for (const id of AI_EDITABLE_BASE_URL_PROVIDERS) {
      const was = this.origin(before, id)
      const now = this.origin(after, id)
      if (was === now) continue
      // The key was given for another server: it is not sent to this one. A custom server that had
      // no address yet takes the key saved meanwhile.
      if (was === '' && now !== '') this.deps.keys.rebind(id, now)
      else this.deps.keys.clearKey(id)
      keysChanged = true
    }
    // config.json's change listener has usually broadcast already: only once more if needed.
    if (keysChanged) this.broadcast()
    else this.settingsChanged()
    return this.state(handle)
  }

  setApiKey(handle: BrowserWindowHandle, providerId: AiProviderId, key: string): AiSidebarState {
    if (!isAiProviderId(providerId)) throw new Error(t('Fournisseur inconnu.'))
    this.deps.keys.setKey(providerId, key, this.origin(this.deps.settings.getAi(), providerId))
    this.broadcast()
    return this.state(handle)
  }

  clearApiKey(handle: BrowserWindowHandle, providerId: AiProviderId): AiSidebarState {
    if (!isAiProviderId(providerId)) throw new Error(t('Fournisseur inconnu.'))
    this.deps.keys.clearKey(providerId)
    this.broadcast()
    return this.state(handle)
  }

  /** Asks the provider which models it has (Ollama: the installed ones); they join its list. */
  async listModels(providerId: AiProviderId): Promise<string[]> {
    if (!isAiProviderId(providerId)) throw new Error(t('Fournisseur inconnu.'))
    const settings = this.deps.settings.getAi()
    const signal = AbortSignal.timeout(LIST_MODELS_TIMEOUT_MS)
    const models = await this.deps.registry.listModels(
      {
        providerId,
        providerName: this.providerName(providerId, settings),
        baseUrl: aiProviderBaseUrl(settings, providerId),
        apiKey: this.deps.keys.getKey(providerId, this.origin(settings, providerId))
      },
      signal
    )
    if (models.length > 0) {
      this.deps.settings.setAi({ customModels: { ...settings.customModels, [providerId]: models } })
      this.broadcast()
    }
    return models
  }

  newConversation(handle: BrowserWindowHandle): AiSidebarState {
    this.selected.set(handle.window.id, null)
    return this.state(handle)
  }

  selectConversation(handle: BrowserWindowHandle, id: string): AiSidebarState {
    this.selected.set(handle.window.id, this.repo(handle).getConversation(id) ? id : null)
    return this.state(handle)
  }

  deleteConversation(handle: BrowserWindowHandle, id: string): AiSidebarState {
    const repo = this.repo(handle)
    for (const [windowId, stream] of this.active) {
      if (stream.conversationId === id && this.sameRepo(windowId, repo)) stream.controller.abort()
    }
    repo.deleteConversation(id)
    for (const [windowId, shown] of this.selected) if (shown === id) this.selected.set(windowId, null)
    this.broadcastLike(handle)
    return this.state(handle)
  }

  clearHistory(handle: BrowserWindowHandle): AiSidebarState {
    const repo = this.repo(handle)
    for (const [windowId, stream] of this.active) if (this.sameRepo(windowId, repo)) stream.controller.abort()
    repo.clearAll()
    for (const other of this.deps.windows.all()) if (this.repo(other) === repo) this.selected.set(other.window.id, null)
    this.broadcastLike(handle)
    return this.state(handle)
  }

  /**
   * « Effacer les données » cleared the browsing history: the normal windows' conversations of
   * that period go too (they hold tab titles, addresses and what was said of the pages).
   */
  clearPersistentHistory(period: ClearPeriod, now = Date.now()): void {
    const repo = this.deps.persistent
    const since = periodStart(period, now)
    for (const [windowId, stream] of this.active) if (this.sameRepo(windowId, repo)) stream.controller.abort()
    repo.clearSince(since)
    for (const other of this.deps.windows.all()) {
      const shown = this.selected.get(other.window.id)
      if (!other.private && shown && !repo.getConversation(shown)) this.selected.set(other.window.id, null)
    }
    for (const other of this.deps.windows.all()) if (!other.private) this.deps.windows.send(other, 'ai:state', this.state(other))
  }

  private sameRepo(windowId: number, repo: AiChatRepository): boolean {
    const handle = this.deps.windows.all().find((h) => h.window.id === windowId)
    return handle !== undefined && this.repo(handle) === repo
  }

  cancel(handle: BrowserWindowHandle): void {
    this.active.get(handle.window.id)?.controller.abort()
  }

  /** The user's answer to a proposed download: start it, turn it down (or stop it), show its file. */
  async runAction(handle: BrowserWindowHandle, messageId: string, verb: 'run' | 'dismiss' | 'show'): Promise<void> {
    if (verb === 'show') {
      const shown = this.selected.get(handle.window.id)
      const message = shown ? this.repo(handle).getConversation(shown)?.messages.find((m) => m.id === messageId) : undefined
      if (message?.action?.path) this.deps.showFile?.(message.action.path)
      return
    }
    const pending = this.actions.get(messageId)
    // Normal windows share their conversations, not their tabs: it runs in the window that asked.
    if (!pending || pending.repo !== this.repo(handle)) return
    if (verb === 'dismiss') {
      if (pending.controller) pending.controller.abort()
      else if (pending.action.status === 'proposed') this.setAction(messageId, pending, { status: 'cancelled' })
      return
    }
    if (pending.controller || pending.action.status !== 'proposed' || !this.deps.downloader) return
    const wc = pending.handle.window.isDestroyed() ? undefined : pending.handle.tabs.get(pending.tabId)
    if (!wc) return this.setAction(messageId, pending, { status: 'expired' })
    // One at a time on a page: two would catch each other's files.
    if ([...this.actions.values()].some((other) => other.controller && other.tabId === pending.tabId)) {
      throw new Error(t('Un téléchargement est déjà en cours sur cette page.'))
    }
    const controller = new AbortController()
    pending.controller = controller
    this.setAction(messageId, pending, { status: 'running', done: 0, failed: [], error: null })
    let end: Partial<AiDownloadAction>
    try {
      const { zip, name } = pending.action
      const result = await this.deps.downloader.run(
        { window: pending.handle.window, wc, token: pending.token, items: pending.items, zip, name },
        (done, failed) => this.setAction(messageId, pending, { done, failed }),
        controller.signal
      )
      if (result.dismissed) end = { status: 'proposed' }
      else if (result.path) end = { status: 'done', failed: result.failed, path: result.path }
      else end = { status: 'error', failed: result.failed, error: t('Aucun fichier n’a pu être récupéré. La page a peut-être changé, ou ta session a expiré.') }
    } catch (err) {
      end = controller.signal.aborted ? { status: 'cancelled' } : { status: 'error', error: err instanceof Error ? err.message : t('Le téléchargement n’a pas marché.') }
    }
    pending.controller = null
    this.setAction(messageId, pending, end)
  }

  private setAction(messageId: string, pending: PendingAction, patch: Partial<AiDownloadAction>): void {
    pending.action = { ...pending.action, ...patch }
    const { action, repo, conversationId } = pending
    if (action.status !== 'proposed' && action.status !== 'running') this.actions.delete(messageId)
    // The conversation may have been deleted meanwhile (or its private window closed).
    if (!repo.getConversation(conversationId)) return
    repo.updateMessage(messageId, { action })
    for (const other of this.deps.windows.all()) {
      if (this.repo(other) === repo) this.emit(other, { type: 'action', conversationId, messageId, action })
    }
  }

  /** The window closes: its answer stops; a private window's conversations are gone. */
  windowClosing(handle: BrowserWindowHandle): void {
    const id = handle.window.id
    this.active.get(id)?.controller.abort()
    this.active.delete(id)
    this.selected.delete(id)
    this.privateSharing.delete(id)
    for (const [messageId, pending] of [...this.actions]) {
      if (pending.handle !== handle) continue
      if (pending.controller) pending.controller.abort()
      else this.setAction(messageId, pending, { status: 'expired' })
    }
    if (handle.private) {
      this.privateStores.get(id)?.clearAll()
      this.privateStores.delete(id)
    }
  }

  /** The tabs of this window to attach: the ones asked, the one shown if wanted, at most 8. */
  private contextTabs(handle: BrowserWindowHandle, input: AiSendMessageInput, settings: AiSettings): TabId[] {
    const ids: TabId[] = []
    const add = (id: TabId | null): void => {
      // Only this window's tabs: a renderer cannot read another window's (a private one's) pages.
      if (id !== null && Number.isInteger(id) && !ids.includes(id) && handle.tabs.get(id)) ids.push(id)
    }
    // A private window shares the tab shown only once asked to, in that window.
    const shareShown = handle.private ? (this.privateSharing.get(handle.window.id) ?? false) : settings.includeCurrentTab
    if (input.includeActiveTab ?? shareShown) add(handle.tabs.getActiveId())
    for (const id of Array.isArray(input.tabIds) ? input.tabIds : []) add(id)
    return ids.slice(0, AI_MAX_CONTEXT_TABS)
  }

  /**
   * Starts an answer: the question and an empty answer are saved at once (`start`), then the tabs
   * are read (`context`), then the answer streams (`delta`) until `end`. Resolves once started.
   */
  sendMessage(handle: BrowserWindowHandle, input: AiSendMessageInput): { conversationId: string; userMessageId: string; assistantMessageId: string } {
    const text = typeof input?.text === 'string' ? input.text.trim().slice(0, AI_MAX_USER_TEXT) : ''
    if (text === '') throw new Error(t('Écris une question.'))
    const settings = this.deps.settings.getAi()
    const providerId = isAiProviderId(input.providerId) ? input.providerId : settings.activeProviderId
    if (AI_PROVIDERS[providerId].comingSoon) throw new Error(t('{provider} sera bientôt disponible.', { provider: this.providerName(providerId, settings) }))
    const model = (typeof input.model === 'string' && input.model.trim()) || settings.activeModels[providerId] || AI_PROVIDERS[providerId].defaultModels[0] || ''
    const windowId = handle.window.id
    this.active.get(windowId)?.controller.abort()

    const repo = this.repo(handle)
    const existing = input.conversationId ? repo.getConversation(input.conversationId) : null
    const conversation = existing ?? repo.createConversation(providerId, model, conversationTitle(text))
    if (existing && (existing.providerId !== providerId || existing.model !== model)) repo.updateConversationMeta(existing.id, { providerId, model })
    const history = (existing?.messages ?? [])
      .filter((m) => (m.status === 'done' || m.status === 'cancelled') && (m.content.trim() !== '' || m.action))
      .map((m) => ({ role: m.role, content: [m.content, m.action ? actionNote(m.action) : ''].filter(Boolean).join('\n\n') }))
    this.selected.set(windowId, conversation.id)

    const tabIds = this.contextTabs(handle, input, settings)
    const pending: AiTabContextRef[] = tabIds.map((tabId) => {
      const info = handle.tabs.snapshot(tabId)
      return { tabId, title: info?.title ?? '', url: info?.url ?? '', host: hostOf(info?.url ?? ''), favicon: info?.favicon ?? null, charCount: 0, truncated: false }
    })
    const now = Date.now()
    const userMessage: AiMessage = {
      id: crypto.randomUUID(),
      conversationId: conversation.id,
      role: 'user',
      content: text,
      reasoning: null,
      contextTabs: pending,
      providerId,
      model,
      status: 'done',
      error: null,
      createdAt: now
    }
    const assistantMessage: AiMessage = {
      ...userMessage,
      id: crypto.randomUUID(),
      role: 'assistant',
      content: '',
      contextTabs: [],
      status: 'streaming',
      createdAt: now + 1
    }
    repo.addMessage(userMessage)
    repo.addMessage(assistantMessage)

    const controller = new AbortController()
    this.active.set(windowId, { controller, conversationId: conversation.id, messageId: assistantMessage.id })
    this.emit(handle, { type: 'start', conversationId: conversation.id, userMessage, assistantMessage })
    this.broadcastLike(handle)
    void this.run(handle, repo, { conversationId: conversation.id, userMessage, assistantMessage, history, tabIds, providerId, model, settings }, controller)
    return { conversationId: conversation.id, userMessageId: userMessage.id, assistantMessageId: assistantMessage.id }
  }

  private emit(handle: BrowserWindowHandle, event: AiStreamEvent): void {
    if (!handle.window.isDestroyed()) this.deps.windows.send(handle, 'ai:stream', event)
  }

  private async run(
    handle: BrowserWindowHandle,
    repo: AiChatRepository,
    job: {
      conversationId: string
      userMessage: AiMessage
      assistantMessage: AiMessage
      history: { role: 'user' | 'assistant'; content: string }[]
      tabIds: TabId[]
      providerId: AiProviderId
      model: string
      settings: AiSettings
    },
    controller: AbortController
  ): Promise<void> {
    const { conversationId, assistantMessage, providerId } = job
    const { signal } = controller
    let content = ''
    let reasoning = ''
    let pendingText = ''
    let pendingReasoning = ''
    let timer: ReturnType<typeof setTimeout> | null = null
    const flush = (): void => {
      if (timer) clearTimeout(timer)
      timer = null
      if (pendingText === '' && pendingReasoning === '') return
      this.emit(handle, { type: 'delta', conversationId, messageId: assistantMessage.id, text: pendingText, ...(pendingReasoning ? { reasoning: pendingReasoning } : {}) })
      pendingText = ''
      pendingReasoning = ''
    }
    let status: AiMessage['status'] = 'done'
    let error: string | null = null
    let linkCounts = new Map<TabId, number>()
    const pages = new Map<TabId, PageLinks>()
    try {
      const tabs = await this.readTabs(handle, job.tabIds, signal, pages)
      const prompt = buildPromptMessages({ history: job.history, userText: job.userMessage.content, tabs })
      linkCounts = prompt.linkCounts
      repo.updateMessage(job.userMessage.id, { contextTabs: prompt.tabs })
      this.emit(handle, { type: 'context', conversationId, messageId: job.userMessage.id, tabs: prompt.tabs })
      if (signal.aborted) throw new AiProviderError('cancelled', t('Réponse arrêtée.'))
      await this.deps.registry.streamChat(
        {
          providerId,
          providerName: this.providerName(providerId, job.settings),
          baseUrl: aiProviderBaseUrl(job.settings, providerId),
          apiKey: this.deps.keys.getKey(providerId, this.origin(job.settings, providerId)),
          model: job.model,
          messages: prompt.messages
        },
        {
          onDelta: (text, thought) => {
            if (signal.aborted) return
            content += text
            pendingText += text
            if (thought) {
              reasoning += thought
              pendingReasoning += thought
            }
            if (!timer) timer = setTimeout(flush, FLUSH_MS)
          }
        },
        signal
      )
    } catch (err) {
      if (signal.aborted || (err instanceof AiProviderError && err.kind === 'cancelled')) status = 'cancelled'
      else {
        status = 'error'
        error = err instanceof AiProviderError ? err.message : t('L’assistant n’a pas pu répondre.')
      }
    }
    flush()
    const request = status === 'done' && this.deps.downloader ? parseDownloadBlock(content, linkCounts) : null
    content = visibleAnswer(content)
    if (request === 'invalid') content = [content, t('Je n’ai pas réussi à retrouver ces fichiers dans la page. Reformule ta demande, ou recharge la page.')].filter(Boolean).join('\n\n')
    let action: AiDownloadAction | null = null
    const page = request && request !== 'invalid' ? pages.get(request.tabId) : undefined
    if (request && request !== 'invalid' && page && !handle.window.isDestroyed()) {
      const items = request.items.map((index) => ({ index, link: page.links[index]! }))
      const files = documentNames(items.map((item) => item.link))
      const host = hostOf(handle.tabs.snapshot(request.tabId)?.url ?? '')
      action = { kind: 'download', zip: request.zip, name: request.name, host, files, status: 'proposed', done: 0, failed: [], error: null, path: null }
      this.actions.set(assistantMessage.id, { handle, repo, conversationId, tabId: request.tabId, token: page.token, items, action, controller: null })
    }
    const final: AiMessage = { ...assistantMessage, content, reasoning: reasoning || null, status, error, action }
    // The conversation may have been deleted meanwhile: nothing to save then.
    if (repo.getConversation(conversationId)) {
      repo.updateMessage(assistantMessage.id, { content: final.content, reasoning: final.reasoning, status, error, ...(action ? { action } : {}) })
      repo.updateConversationMeta(conversationId, { updatedAt: Date.now() })
    }
    const active = this.active.get(handle.window.id)
    if (active?.controller === controller) this.active.delete(handle.window.id)
    this.emit(handle, { type: 'end', conversationId, message: final })
    if (!handle.window.isDestroyed()) this.broadcastLike(handle)
  }

  /** The attached tabs, read side by side (each one 3 s at most). */
  private async readTabs(handle: BrowserWindowHandle, tabIds: TabId[], signal: AbortSignal, pages: Map<TabId, PageLinks>): Promise<AiPromptTab[]> {
    return Promise.all(
      tabIds.map(async (tabId) => {
        const wc = handle.tabs.get(tabId)
        const info = handle.tabs.snapshot(tabId) ?? { title: '', url: '', favicon: null }
        if (!wc) return { ref: { tabId, title: info.title, url: info.url, host: hostOf(info.url), favicon: info.favicon, charCount: 0, truncated: false, blocked: true }, text: '' }
        const [page, links] = await Promise.all([
          this.extract(wc, tabId, info, { signal }),
          this.deps.downloader && this.deps.readLinks ? this.deps.readLinks(wc) : null
        ])
        if (!links || page.ref.blocked) return page
        pages.set(tabId, links)
        return { ...page, links: links.links }
      })
    )
  }
}
