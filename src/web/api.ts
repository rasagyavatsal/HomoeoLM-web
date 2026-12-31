/** Streaming chat client for the HomoeoLM API. */

import { z } from 'zod'

import { type ChatMode, type ChatTurn, type Citation, SavedChatSchema, SavedMessageSchema, type WebChatResponse } from './contracts.ts'
import { ApiError, FALLBACK_DETAIL, INTERRUPTED_DETAIL, apiUrl, failure } from './http.ts'

export {
  ApiError,
  FALLBACK_DETAIL,
  INTERRUPTED_DETAIL,
  ShownError,
  apiUrl,
  errorMessage,
  failure,
  getJson,
  warmup,
} from './http.ts'

export interface ChatQuestion {
  message: string
  history: readonly ChatTurn[]
  summary?: string | undefined
  mode?: ChatMode | undefined
}

export interface StreamHandlers {
  /** Receives each stage label while HomoeoLM-1 retrieves and prepares the answer. */
  onProgress?: (stage: string) => void
  /** Receives the citation list (empty for HomoeoLM-1) before any answer text. */
  onSources?: (sources: Citation[]) => void
  /** Receives each piece of the answer as it is generated. */
  onText?: (text: string) => void
}

// Validate a completion before the workspace clears its retry state or saves the next history.
const sourcesSchema = SavedMessageSchema.shape.sources.unwrap()
const responseSchema = z.object({
  answer: z.string().refine((answer) => answer.trim().length > 0),
  corpusVersion: z.string(),
  model: z.string(),
  sources: sourcesSchema,
  history: SavedChatSchema.shape.history,
  summary: SavedChatSchema.shape.summary,
})

function parsePayload(raw: string, status: number): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    throw new ApiError(INTERRUPTED_DETAIL, status)
  }
}

function completion(payload: unknown, status: number): WebChatResponse {
  const result = responseSchema.safeParse(payload)
  if (!result.success) throw new ApiError(INTERRUPTED_DETAIL, status)
  return result.data
}

/** Ask a question and stream the answer; resolves with the complete response. */
export async function streamChat(
  question: ChatQuestion,
  { onProgress, onSources, onText }: StreamHandlers = {},
  signal?: AbortSignal,
  token?: string | null,
): Promise<WebChatResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  }
  if (token) headers.Authorization = `Bearer ${token}`
  const response = await fetch(apiUrl('/api/chat'), {
    method: 'POST',
    headers,
    body: JSON.stringify(question),
    signal,
  })
  if (!response.ok) throw await failure(response)
  const type = response.headers.get('Content-Type')?.toLowerCase() ?? ''
  if (type && !type.includes('text/event-stream')) {
    return completion(parsePayload(await response.text(), response.status), response.status)
  }
  if (!response.body) throw new ApiError(INTERRUPTED_DETAIL, response.status)

  for await (const { event, data } of readEvents(response.body)) {
    const payload = parsePayload(data, response.status)
    const fields = payload as Record<string, unknown> | null
    switch (event) {
      case 'progress':
        if (typeof fields?.stage === 'string') onProgress?.(fields.stage)
        break
      case 'sources': {
        const sources = sourcesSchema.safeParse(payload)
        if (!sources.success) throw new ApiError(INTERRUPTED_DETAIL, response.status)
        onSources?.(sources.data)
        break
      }
      case 'text':
        if (typeof fields?.text !== 'string') throw new ApiError(INTERRUPTED_DETAIL, response.status)
        onText?.(fields.text)
        break
      case 'done':
        return completion(payload, response.status)
      case 'error':
        throw new ApiError(typeof fields?.detail === 'string' && fields.detail ? fields.detail : FALLBACK_DETAIL, response.status)
    }
  }
  throw new ApiError(INTERRUPTED_DETAIL, response.status)
}

export interface ServerEvent {
  event: string
  data: string
}

/** Parse a server-sent event stream. */
export async function* readEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<ServerEvent> {
  // TypeScript's DOM types reject the decoder's BufferSource input for a byte stream.
  const reader = body.pipeThrough(new TextDecoderStream() as ReadableWritablePair<string, Uint8Array>).getReader()
  let buffer = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += value
      // An event ends at a blank line. Hold back a trailing \r: its \n may be in the next chunk.
      const usable = buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer
      const blocks = usable.replace(/\r\n?/g, '\n').split('\n\n')
      buffer = (blocks.pop() ?? '') + buffer.slice(usable.length)
      for (const block of blocks) {
        const parsed = parseEvent(block)
        if (parsed) yield parsed
      }
    }
    const last = parseEvent(buffer.replace(/\r\n?/g, '\n'))
    if (last) yield last
  } finally {
    await reader.cancel().catch(() => {})
  }
}

function parseEvent(block: string): ServerEvent | undefined {
  let event = 'message'
  const data: string[] = []
  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) continue
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '')
    if (field === 'event') event = value
    else if (field === 'data') data.push(value)
  }
  return data.length ? { event, data: data.join('\n') } : undefined
}
