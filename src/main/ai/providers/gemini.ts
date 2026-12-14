import { parseSse, sseJson } from './sse'
import { AiStreamError, jsonHeaders, throwForStatus, type AiProviderAdapter, type FetchFn } from './types'

interface GenerateChunk {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[]
  error?: { message?: string }
}

/** `models/gemini-2.5-flash` or `gemini-2.5-flash`: the id alone. */
const modelId = (model: string): string => model.replace(/^models\//, '')

/**
 * Google's Gemini API. The key goes in the `x-goog-api-key` header, never in the address (which
 * ends up in logs and error messages).
 */
export function createGeminiAdapter(fetchFn: FetchFn = fetch): AiProviderAdapter {
  const headers = (apiKey: string | null): Record<string, string> => jsonHeaders(apiKey ? { 'x-goog-api-key': apiKey } : {})
  return {
    id: 'gemini',
    kind: 'gemini',
    async streamChat({ baseUrl, apiKey, model, messages, maxTokens }, { onDelta }, signal) {
      const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n')
      const contents = messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }))
      const response = await fetchFn(`${baseUrl}/models/${encodeURIComponent(modelId(model))}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        headers: headers(apiKey),
        body: JSON.stringify({
          ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
          contents,
          ...(maxTokens ? { generationConfig: { maxOutputTokens: maxTokens } } : {})
        }),
        signal,
        redirect: 'error'
      })
      await throwForStatus(response)
      for await (const { data } of parseSse(response.body, signal)) {
        const chunk = sseJson<GenerateChunk>(data)
        if (!chunk) continue
        if (chunk.error) throw new AiStreamError(chunk.error.message ?? '')
        for (const part of chunk.candidates?.[0]?.content?.parts ?? []) {
          if (!part.text) continue
          if (part.thought) onDelta('', part.text)
          else onDelta(part.text)
        }
      }
    },
    async listModels({ baseUrl, apiKey }, signal) {
      const response = await fetchFn(`${baseUrl}/models?pageSize=1000`, { headers: headers(apiKey), signal, redirect: 'error' })
      await throwForStatus(response)
      const json = (await response.json()) as { models?: { name?: unknown; supportedGenerationMethods?: unknown }[] }
      return (json.models ?? [])
        .filter((m) => !Array.isArray(m.supportedGenerationMethods) || m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => m.name)
        .filter((m): m is string => typeof m === 'string')
        .map(modelId)
    }
  }
}
