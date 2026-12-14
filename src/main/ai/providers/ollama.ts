import { parseNdjson } from './sse'
import { AiStreamError, jsonHeaders, throwForStatus, type AiProviderAdapter, type FetchFn } from './types'

interface ChatLine {
  message?: { content?: string; thinking?: string }
  done?: boolean
  error?: string
}

/** Ollama on this computer: `/api/chat` streams one JSON object per line. */
export function createOllamaAdapter(fetchFn: FetchFn = fetch): AiProviderAdapter {
  const headers = (apiKey: string | null): Record<string, string> => jsonHeaders(apiKey ? { authorization: `Bearer ${apiKey}` } : {})
  return {
    id: 'ollama',
    kind: 'ollama',
    async streamChat({ baseUrl, apiKey, model, messages, maxTokens }, { onDelta }, signal) {
      const response = await fetchFn(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: headers(apiKey),
        body: JSON.stringify({ model, messages, stream: true, ...(maxTokens ? { options: { num_predict: maxTokens } } : {}) }),
        signal,
        redirect: 'error'
      })
      await throwForStatus(response)
      for await (const line of parseNdjson<ChatLine>(response.body, signal)) {
        if (line.error) throw new AiStreamError(line.error)
        const text = line.message?.content ?? ''
        const thinking = line.message?.thinking ?? ''
        if (text || thinking) onDelta(text, thinking || undefined)
        if (line.done) break
      }
    },
    /** The models installed (`ollama pull …`). */
    async listModels({ baseUrl, apiKey }, signal) {
      const response = await fetchFn(`${baseUrl}/api/tags`, { headers: headers(apiKey), signal, redirect: 'error' })
      await throwForStatus(response)
      const json = (await response.json()) as { models?: { name?: unknown; model?: unknown }[] }
      return (json.models ?? []).map((m) => m.name ?? m.model).filter((m): m is string => typeof m === 'string')
    }
  }
}
