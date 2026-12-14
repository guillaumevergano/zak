import type { AiProviderId } from '@shared/ai'
import { parseSse, sseJson } from './sse'
import { AiStreamError, jsonHeaders, throwForStatus, type AiProviderAdapter, type FetchFn } from './types'

interface ChatChunk {
  choices?: { delta?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null } }[]
  error?: { message?: string } | string
}

/** OpenRouter asks apps to name themselves (its rankings, the user's activity page). */
const EXTRA_HEADERS: Partial<Record<AiProviderId, Record<string, string>>> = {
  openrouter: { 'HTTP-Referer': 'https://hellozak.com', 'X-Title': 'Zak Browser' }
}

/**
 * The Chat Completions API: OpenAI, DeepSeek (whose reasoner streams `reasoning_content`), Mistral,
 * OpenRouter and any OpenAI-compatible server (LM Studio, vLLM, llama.cpp…).
 */
export function createOpenAiCompatibleAdapter(id: AiProviderId, fetchFn: FetchFn = fetch): AiProviderAdapter {
  const headers = (apiKey: string | null): Record<string, string> =>
    jsonHeaders({ ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}), ...EXTRA_HEADERS[id] })
  return {
    id,
    kind: 'openai-compatible',
    async streamChat({ baseUrl, apiKey, model, messages, maxTokens }, { onDelta }, signal) {
      const response = await fetchFn(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: headers(apiKey),
        body: JSON.stringify({ model, messages, stream: true, ...(maxTokens ? { max_tokens: maxTokens } : {}) }),
        signal,
        redirect: 'error'
      })
      await throwForStatus(response)
      for await (const { data } of parseSse(response.body, signal)) {
        const chunk = sseJson<ChatChunk>(data)
        if (!chunk) continue
        if (chunk.error) throw new AiStreamError(typeof chunk.error === 'string' ? chunk.error : (chunk.error.message ?? ''))
        const delta = chunk.choices?.[0]?.delta
        const text = delta?.content ?? ''
        const reasoning = delta?.reasoning_content ?? delta?.reasoning ?? ''
        if (text || reasoning) onDelta(text, reasoning || undefined)
      }
    },
    async listModels({ baseUrl, apiKey }, signal) {
      const response = await fetchFn(`${baseUrl}/models`, { headers: headers(apiKey), signal, redirect: 'error' })
      await throwForStatus(response)
      const json = (await response.json()) as { data?: { id?: unknown }[] }
      return (json.data ?? []).map((m) => m.id).filter((m): m is string => typeof m === 'string').sort()
    }
  }
}
