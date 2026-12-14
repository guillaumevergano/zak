import { parseSse, sseJson } from './sse'
import { AiStreamError, jsonHeaders, throwForStatus, type AiProviderAdapter, type FetchFn } from './types'

interface MessagesEvent {
  type?: string
  delta?: { type?: string; text?: string; thinking?: string }
  error?: { type?: string; message?: string }
}

const VERSION = '2023-06-01'

/** Anthropic's Messages API: the system prompt apart, then user / assistant turns. */
export function createAnthropicAdapter(fetchFn: FetchFn = fetch): AiProviderAdapter {
  const headers = (apiKey: string | null): Record<string, string> => jsonHeaders({ ...(apiKey ? { 'x-api-key': apiKey } : {}), 'anthropic-version': VERSION })
  return {
    id: 'anthropic',
    kind: 'anthropic',
    async streamChat({ baseUrl, apiKey, model, messages, maxTokens }, { onDelta }, signal) {
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
      const turns = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content }))
      const response = await fetchFn(`${baseUrl}/messages`, {
        method: 'POST',
        headers: headers(apiKey),
        body: JSON.stringify({ model, max_tokens: maxTokens ?? 4096, stream: true, ...(system ? { system } : {}), messages: turns }),
        signal,
        redirect: 'error'
      })
      await throwForStatus(response)
      for await (const { event, data } of parseSse(response.body, signal)) {
        const json = sseJson<MessagesEvent>(data)
        if (!json) continue
        const type = json.type ?? event
        if (type === 'error') throw new AiStreamError(json.error?.message ?? json.error?.type ?? '')
        if (type === 'message_stop') break
        if (type !== 'content_block_delta' || !json.delta) continue
        if (json.delta.type === 'text_delta' && json.delta.text) onDelta(json.delta.text)
        else if (json.delta.type === 'thinking_delta' && json.delta.thinking) onDelta('', json.delta.thinking)
      }
    },
    async listModels({ baseUrl, apiKey }, signal) {
      const response = await fetchFn(`${baseUrl}/models?limit=1000`, { headers: headers(apiKey), signal, redirect: 'error' })
      await throwForStatus(response)
      const json = (await response.json()) as { data?: { id?: unknown }[] }
      return (json.data ?? []).map((m) => m.id).filter((m): m is string => typeof m === 'string')
    }
  }
}
