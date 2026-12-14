import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_AI_SETTINGS, isAiProviderReady, type AiMessage, type AiProviderConfig, type AiSidebarState, type AiTabContextRef } from '../../src/shared/ai'
import { findMentionTrigger, filterMentionTabs, removeMentionTrigger } from '../../src/shared/aiMentions'
import { parseMarkdown } from '../../src/shared/markdown'
import type { TabInfo } from '../../src/shared/types'
import { applyAiStreamEvent, mergeAiSnapshot, useAiStore } from '../../src/renderer/src/store/useAiStore'

const text = (value: string): { type: 'text'; text: string } => ({ type: 'text', text: value })

describe('assistant Markdown', () => {
  it('parses headings, paragraphs, ordered and unordered lists, and rules', () => {
    const source = '# One\n## Two\n### Three\n#### Four ###\n\nText\non two lines\n\n- Item\n* Another\n\n7. First\n8. Next\n\n---'
    expect(parseMarkdown(source)).toEqual([
      { type: 'heading', level: 1, content: [text('One')] },
      { type: 'heading', level: 2, content: [text('Two')] },
      { type: 'heading', level: 3, content: [text('Three')] },
      { type: 'heading', level: 4, content: [text('Four')] },
      { type: 'paragraph', content: [text('Text\non two lines')] },
      { type: 'list', ordered: false, start: 1, items: [[text('Item')], [text('Another')]] },
      { type: 'list', ordered: true, start: 7, items: [[text('First')], [text('Next')]] },
      { type: 'rule' }
    ])
  })

  it('parses blockquotes, pipe tables and inline formatting inside cells', () => {
    const source = '> Quote\n>\n> **Next paragraph**\n\n| Plan | Price |\n| :--- | ---: |\n| Alpha | $29 |\n| B\\|B | **$49** |'
    expect(parseMarkdown(source)).toEqual([
      { type: 'blockquote', blocks: [
        { type: 'paragraph', content: [text('Quote')] },
        { type: 'paragraph', content: [{ type: 'bold', children: [text('Next paragraph')] }] }
      ] },
      { type: 'table', headers: [[text('Plan')], [text('Price')]], rows: [
        [[text('Alpha')], [text('$29')]],
        [[text('B|B')], [{ type: 'bold', children: [text('$49')] }]]
      ] }
    ])
  })

  it('keeps fenced code literal and renders incomplete streaming fences', () => {
    const fence = '```'
    const partial = fence + 'ts\r\n  const bold = "**";\r\n\r\n# literal'
    const code = { type: 'code', language: 'ts', code: '  const bold = "**";\n\n# literal' }
    expect(parseMarkdown(partial)).toEqual([code])
    expect(parseMarkdown(partial + '\r\n' + fence + '\r\n\r\nAfter')).toEqual([
      code,
      { type: 'paragraph', content: [text('After')] }
    ])
    expect(parseMarkdown('~~~~\n~~~\n~~~~')).toEqual([{ type: 'code', language: '', code: '~~~' }])
  })

  it('renders inline formatting and leaves unfinished spans readable', () => {
    expect(parseMarkdown('**bold** and *italic*, ~~gone~~, `**raw**` and **unfinished')).toEqual([{
      type: 'paragraph',
      content: [
        { type: 'bold', children: [text('bold')] },
        text(' and '),
        { type: 'italic', children: [text('italic')] },
        text(', '),
        { type: 'strike', children: [text('gone')] },
        text(', '),
        { type: 'code', text: '**raw**' },
        text(' and **unfinished')
      ]
    }])
  })

  it('keeps underscores inside words literal, while _real italic_ stays italic', () => {
    expect(parseMarkdown('Set MAX_TOKENS_PER_REQUEST in my_file_name.py')).toEqual([
      { type: 'paragraph', content: [text('Set MAX_TOKENS_PER_REQUEST in my_file_name.py')] }
    ])
    expect(parseMarkdown('A _real italic_ and __strong__ (_x_), snake_case_name.')).toEqual([{
      type: 'paragraph',
      content: [
        text('A '),
        { type: 'italic', children: [text('real italic')] },
        text(' and '),
        { type: 'bold', children: [text('strong')] },
        text(' ('),
        { type: 'italic', children: [text('x')] },
        text('), snake_case_name.')
      ]
    }])
    // An intraword underscore doesn't swallow the formatting after it.
    expect(parseMarkdown('a_b **bold** c_d')).toEqual([{
      type: 'paragraph',
      content: [text('a_b '), { type: 'bold', children: [text('bold')] }, text(' c_d')]
    }])
  })

  it('keeps intraword double underscores literal and renders underscore emphasis cleanly', () => {
    expect(parseMarkdown('foo__bar__ baz')).toEqual([{ type: 'paragraph', content: [text('foo__bar__ baz')] }])
    expect(parseMarkdown('_italic_')).toEqual([{ type: 'paragraph', content: [{ type: 'italic', children: [text('italic')] }] }])
    expect(parseMarkdown('__bold__')).toEqual([{ type: 'paragraph', content: [{ type: 'bold', children: [text('bold')] }] }])
    expect(parseMarkdown('___bold italic___')).toEqual([{
      type: 'paragraph',
      content: [{ type: 'bold', children: [{ type: 'italic', children: [text('bold italic')] }] }]
    }])
    expect(parseMarkdown('(_paren_)')).toEqual([{
      type: 'paragraph',
      content: [text('('), { type: 'italic', children: [text('paren')] }, text(')')]
    }])
    expect(parseMarkdown('__a_b__')).toEqual([{
      type: 'paragraph',
      content: [{ type: 'bold', children: [text('a_b')] }]
    }])
  })

  it('parses a long run of underscores in linear time', () => {
    const source = '_'.repeat(60_000) + 'word'
    const started = performance.now()
    const blocks = parseMarkdown(source)
    const elapsed = performance.now() - started
    expect(elapsed).toBeLessThan(200)
    expect(blocks).toEqual([{ type: 'paragraph', content: [text(source)] }])
  })

  it('only emits HTTP(S) links and renders HTML and images as text', () => {
    expect(parseMarkdown('[**Docs**](https://example.com/a_(b)) [Local](http://127.0.0.1:8080/)')).toEqual([{
      type: 'paragraph',
      content: [
        { type: 'link', href: 'https://example.com/a_(b)', children: [{ type: 'bold', children: [text('Docs')] }] },
        text(' '),
        { type: 'link', href: 'http://127.0.0.1:8080/', children: [text('Local')] }
      ]
    }])
    const plain = '[Here](javascript:alert(1)) [File](file:///tmp/x) [Zak](zak://settings) [Data](data:text/html,test) ' +
      '[Relative](//example.com) [Invalid](https://) [Creds](https://user:pass@example.com) ' +
      '![Tracking](https://example.com/pixel) <script>test</script>'
    expect(parseMarkdown(plain)).toEqual([{ type: 'paragraph', content: [text(plain)] }])
  })
})

function tab(id: number, title: string, url: string): TabInfo {
  return {
    id, title, url, favicon: null, audible: false, muted: false, loading: false, pinned: false, canGoBack: false, canGoForward: false,
    zoom: 100, asleep: false, groupId: null, favoriteId: null
  }
}

describe('assistant tab mentions', () => {
  it('finds a mention at the start, after whitespace, or partway through its token', () => {
    expect(findMentionTrigger('@alpha', 6)).toEqual({ start: 0, end: 6, query: 'alpha' })
    expect(findMentionTrigger('Read @beta next', 10)).toEqual({ start: 5, end: 10, query: 'beta' })
    expect(findMentionTrigger('Read\n@beta next', 8)).toEqual({ start: 5, end: 10, query: 'be' })
    expect(findMentionTrigger('Read @', 6)).toEqual({ start: 5, end: 6, query: '' })
  })

  it('ignores email addresses, other embedded at signs, and inactive mentions', () => {
    expect(findMentionTrigger('foo@bar.com', 11)).toBeNull()
    expect(findMentionTrigger('word@alpha', 10)).toBeNull()
    expect(findMentionTrigger('@foo@bar.com', 4)).toBeNull()
    expect(findMentionTrigger('@alpha text', 11)).toBeNull()
  })

  it('matches title, hostname and URL case-insensitively, ranking web matches and excluding attached IDs', () => {
    const internal = tab(1, 'Alpha settings', 'zak://settings')
    const onTitle = tab(2, 'Alpha Pricing', 'https://prices.example.com')
    const onHost = tab(3, 'Plans', 'http://alpha.example.com')
    const onPath = tab(4, 'Product', 'https://example.com/products/alpha')
    const unrelated = tab(5, 'Home', 'https://example.com')
    const tabs = [internal, onTitle, onHost, onPath, unrelated]
    expect(filterMentionTabs(tabs, 'ALPHA', new Set([2]))).toEqual([onHost, onPath, internal])
    expect(filterMentionTabs(tabs, 'prices', new Set())).toEqual([onTitle])
    expect(filterMentionTabs(tabs, 'products/', new Set())).toEqual([onPath])
    expect(filterMentionTabs([onHost, onTitle, internal], '', new Set())).toEqual([onHost, onTitle, internal])
  })

  it('removes the whole mention and restores the caret without doubling adjacent spaces', () => {
    expect(removeMentionTrigger('@alpha hello', { start: 0, end: 6 })).toEqual({ text: 'hello', caret: 0 })
    expect(removeMentionTrigger('Read @beta next', { start: 5, end: 10 })).toEqual({ text: 'Read next', caret: 5 })
    expect(removeMentionTrigger('Read\n@beta\nnext', { start: 5, end: 10 })).toEqual({ text: 'Read\n\nnext', caret: 5 })
  })
})

const initial: AiSidebarState = {
  settings: DEFAULT_AI_SETTINGS,
  providers: [],
  conversations: [],
  conversation: null,
  streaming: null,
  private: false,
  keychainAvailable: true
}

const question: AiMessage = {
  id: 'question', conversationId: 'conversation', role: 'user', content: 'Compare prices',
  reasoning: null, contextTabs: [], providerId: 'custom', model: 'mock-model', status: 'done', error: null, createdAt: 1
}
const reply: AiMessage = { ...question, id: 'reply', role: 'assistant', content: '', status: 'streaming', createdAt: 2 }

describe('assistant stream state', () => {
  it('keeps the transcript and tab audit through a state broadcast, then accepts the final response', () => {
    const conversationId = question.conversationId
    const started = applyAiStreamEvent(initial, { type: 'start', conversationId, userMessage: question, assistantMessage: reply })
    const tab: AiTabContextRef = { tabId: 1, title: 'Alpha', url: 'https://example.com', host: 'example.com', favicon: null, charCount: 37, truncated: true }
    const withContext = applyAiStreamEvent(started, { type: 'context', conversationId, messageId: question.id, tabs: [tab] })
    const streamed = applyAiStreamEvent(withContext, { type: 'delta', conversationId, messageId: reply.id, text: 'Alpha', reasoning: 'Comparing prices' })
    const broadcast = mergeAiSnapshot(streamed, { ...started, settings: { ...started.settings, width: 440 } })
    expect(broadcast.settings.width).toBe(440)
    expect(broadcast.conversation?.messages).toEqual([
      { ...question, contextTabs: [tab] },
      { ...reply, content: 'Alpha', reasoning: 'Comparing prices' }
    ])

    const final: AiMessage = { ...reply, content: 'Alpha costs $29', status: 'cancelled' }
    const ended = applyAiStreamEvent(broadcast, { type: 'end', conversationId, message: final })
    expect(ended.streaming).toBeNull()
    expect(ended.conversation?.messages[1]).toEqual(final)
    expect(applyAiStreamEvent(ended, { type: 'delta', conversationId, messageId: reply.id, text: ' late chunk' }).conversation?.messages[1]).toEqual(final)
  })

  it('uses one IPC update for a completed resize and removes listeners on teardown', async () => {
    const offs = [vi.fn(), vi.fn(), vi.fn()]
    const on = vi.fn().mockReturnValueOnce(offs[0]).mockReturnValueOnce(offs[1]).mockReturnValueOnce(offs[2])
    const invoke = vi.fn().mockResolvedValue(initial)
    vi.stubGlobal('window', { zak: { invoke, on } })
    const store = useAiStore.getState()
    const cleanup = store.init()
    try {
      await vi.waitFor(() => expect(useAiStore.getState().state).toEqual(initial))
      store.setWidth(390, false)
      store.setWidth(410, false)
      expect(useAiStore.getState().localWidth).toBe(410)
      expect(invoke.mock.calls).toEqual([['ai:getState']])
      store.setWidth(700, true)
      expect(useAiStore.getState().localWidth).toBe(620)
      await vi.waitFor(() => expect(useAiStore.getState().localWidth).toBeNull())
      expect(invoke.mock.calls).toEqual([['ai:getState'], ['ai:setSettings', { width: 620 }]])
    } finally {
      cleanup()
      vi.unstubAllGlobals()
    }
    expect(on.mock.calls.map(([channel]) => channel)).toEqual(['ai:state', 'ai:stream', 'ai:toggle'])
    for (const off of offs) expect(off).toHaveBeenCalledOnce()
  })
})

describe('assistant readiness', () => {
  const base: AiProviderConfig = {
    id: 'codex', name: 'ChatGPT / Codex', kind: 'codex', authMode: 'subscription', comingSoon: false, subscription: null,
    baseUrl: '', defaultBaseUrl: '', requiresApiKey: false, hasKey: false, keyHint: null, defaultModels: ['gpt-6.2-sol'], models: ['gpt-6.2-sol']
  }
  const sub = { installed: true, signedIn: true, account: 'moi@example.test', plan: 'plus', loggingIn: false }

  it('needs a signed-in subscription, a model, and never a provider still « Bientôt »', () => {
    expect(isAiProviderReady(base, 'gpt-6.2-sol')).toBe(false)
    expect(isAiProviderReady({ ...base, subscription: { ...sub, signedIn: false } }, 'gpt-6.2-sol')).toBe(false)
    expect(isAiProviderReady({ ...base, subscription: { ...sub, installed: false } }, 'gpt-6.2-sol')).toBe(false)
    expect(isAiProviderReady({ ...base, subscription: sub }, 'gpt-6.2-sol')).toBe(true)
    expect(isAiProviderReady({ ...base, subscription: sub }, '')).toBe(false)
    const openai = { ...base, id: 'openai' as const, kind: 'openai-compatible' as const, authMode: 'api-key' as const, comingSoon: true, requiresApiKey: true, hasKey: true }
    expect(isAiProviderReady(openai, 'gpt-4.1')).toBe(false)
    expect(isAiProviderReady({ ...openai, comingSoon: false }, 'gpt-4.1')).toBe(true)
  })
})
