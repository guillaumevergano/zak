/**
 * Readers for streamed responses: Server-Sent Events (OpenAI-compatible, Anthropic, Gemini) and
 * newline-delimited JSON (Ollama). Chunks may cut lines, and UTF-8 characters, anywhere.
 */

const abortError = (): Error => Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })

/** The body's lines, decoded across chunk boundaries; stops (AbortError) when `signal` aborts. */
export async function* readLines(body: ReadableStream<Uint8Array> | null, signal?: AbortSignal): AsyncGenerator<string> {
  if (!body) return
  if (signal?.aborted) throw abortError()
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8')
  // A pending read() resolves (done) as soon as the reader is cancelled.
  const onAbort = (): void => void reader.cancel().catch(() => {})
  signal?.addEventListener('abort', onAbort, { once: true })
  let buffer = ''
  let finished = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (signal?.aborted) throw abortError()
      if (done) {
        finished = true
        break
      }
      buffer += decoder.decode(value, { stream: true })
      let newline: number
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        yield line.endsWith('\r') ? line.slice(0, -1) : line
      }
    }
    buffer += decoder.decode()
    if (buffer !== '') yield buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer
  } finally {
    signal?.removeEventListener('abort', onAbort)
    // Left early (the answer ended with `message_stop` / `done`, or an error): the connection is
    // closed rather than left open until the server hangs up.
    if (!finished) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export interface SseEvent {
  /** `event:` field, if the server named the event. */
  event: string | null
  /** The `data:` lines, joined by newlines. */
  data: string
}

/** Server-Sent Events of a response body (an event ends at a blank line). */
export async function* parseSse(body: ReadableStream<Uint8Array> | null, signal?: AbortSignal): AsyncGenerator<SseEvent> {
  let event: string | null = null
  let data: string[] = []
  for await (const line of readLines(body, signal)) {
    if (line === '') {
      if (data.length > 0) yield { event, data: data.join('\n') }
      event = null
      data = []
      continue
    }
    if (line.startsWith(':')) continue // comment (keep-alive)
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'data') data.push(value)
    else if (field === 'event') event = value
  }
  if (data.length > 0) yield { event, data: data.join('\n') }
}

/** JSON values of a newline-delimited JSON body; a line that isn't JSON is skipped. */
export async function* parseNdjson<T = unknown>(body: ReadableStream<Uint8Array> | null, signal?: AbortSignal): AsyncGenerator<T> {
  for await (const line of readLines(body, signal)) {
    const text = line.trim()
    if (text === '') continue
    try {
      yield JSON.parse(text) as T
    } catch {
      // A partial or garbled line: nothing to show from it.
    }
  }
}

/** The JSON of an SSE event's data, or null (`[DONE]`, not JSON). */
export function sseJson<T = unknown>(data: string): T | null {
  if (data === '[DONE]') return null
  try {
    return JSON.parse(data) as T
  } catch {
    return null
  }
}
