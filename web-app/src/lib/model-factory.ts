/**
 * Model Factory
 *
 * This factory provides a unified interface for creating language models from various providers.
 * It handles the complexity of initializing different AI SDK providers with their specific
 * configurations and returns a standard LanguageModel interface.
 *
 * Supported Providers:
 * - llamacpp: Local models via llama.cpp (requires running session)
 * - mlx: Local models via MLX-Swift on Apple Silicon (requires running session)
 * - anthropic: Claude models via Anthropic API (@ai-sdk/anthropic v2.0)
 * - google/gemini: Gemini models via Google Generative AI API (@ai-sdk/google v2.0)
 * - openai: OpenAI models via OpenAI API (@ai-sdk/openai)
 * - OpenAI-compatible: Azure, Groq, Together, Fireworks, DeepSeek, Mistral, Cohere, etc.
 *
 * Usage:
 * ```typescript
 * const model = await ModelFactory.createModel(modelId, provider, parameters)
 * ```
 *
 * The factory automatically:
 * - Handles provider-specific authentication and headers
 * - Manages llamacpp session discovery and connection
 * - Configures custom headers for each provider
 * - Returns a unified LanguageModel interface compatible with Vercel AI SDK
 */

/**
 * Inference parameters for customizing model behavior
 */
export interface ModelParameters {
  temperature?: number
  top_k?: number
  top_p?: number
  repeat_penalty?: number
  max_output_tokens?: number
  presence_penalty?: number
  frequency_penalty?: number
  stop_sequences?: string[]
}

/**
 * Audio attachment payload delivered to omni/audio-capable models as an
 * OpenAI-style `input_audio` content part. `data` is base64 (no data-URL
 * prefix) and `format` is the short codec name (mp3/wav/ogg/flac).
 */
export interface AudioInputPart {
  data: string
  format: string
}

import {
  extractReasoningMiddleware,
  wrapLanguageModel,
  type LanguageModel,
} from 'ai'
import { createOpenAI } from '@ai-sdk/openai'
import {
  createOpenAICompatible,
  MetadataExtractor,
  OpenAICompatibleChatLanguageModel,
} from '@ai-sdk/openai-compatible'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createXai } from '@ai-sdk/xai'
import { invoke, Channel } from '@tauri-apps/api/core'
import { isContextLimitError } from '@/utils/error'
import {
  FORCE_CONTEXT_OVERFLOW,
  withForcedContextOverflow,
} from '@/lib/dev/force-context-overflow'
import { SessionInfo } from '@janhq/core'
import { fetch as httpFetch } from '@tauri-apps/plugin-http'
import { useLocalApiServer } from '@/hooks/useLocalApiServer'
import { useAppState, type PromptProgress } from '@/hooks/useAppState'
import { ttftPreBegin } from '@/lib/ttft-timing'
import { extractModelErrorMessage } from '@/lib/modelErrorMessage'
import {
  isManagedProvider,
  managedEngine,
  type ManagedEngine,
} from '@/lib/managed-engines'
import {
  asksForStructuredOutput,
  createEngineErrorFetch,
  managedRequestBody,
} from '@/lib/managed-engine/request'
import { foundryLocalRequestBody } from '@/lib/foundry-local/request'
import { liteRtLmRequestBody } from '@/lib/litert-lm/request'
import { geniexRequestBody } from '@/lib/geniex/request'
import { textToolCallMiddleware } from '@/lib/text-tool-call-middleware'
import {
  cloudModelReasoningControls,
  shapeCloudReasoningOverride,
} from '@/lib/reasoning-effort'
import {
  holdModel,
  holdModelUntilFirstRequest,
  pendingModelStart,
  shareModelStart,
  type ModelHold,
} from '@/lib/model-lifecycle'

/**
 * Inactivity budget (seconds) handed to `stream_local_http` on this generic
 * local-provider path, which has no access to a provider's own `timeout`
 * setting (the llama.cpp / MLX extensions pass theirs instead).
 *
 * This bounds the wait for response headers and the gap between consecutive
 * SSE chunks — NOT total generation time. A model that keeps emitting tokens
 * streams for as long as it needs; only a stream that goes silent this long
 * is treated as dead.
 *
 * Matches `STREAM_IDLE_TIMEOUT_FLOOR_SECS` in src-tauri/src/core/http.rs, which
 * floors this value anyway — kept in sync so reading either side gives the
 * same answer.
 */
const LOCAL_STREAM_IDLE_TIMEOUT_SECS = 1800

/**
 * How long a new model object holds its model before it sends anything. Covers
 * the pre-flight between `createModel` and the first request (prompt measuring,
 * a context grow); a model object that never sends lets go after this.
 */
const FIRST_REQUEST_HOLD_MS = 15_000

/** Statuses whose responses may not carry a body (`new Response` refuses one). */
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304])

/** Release `hold` once `response`'s body has been read to the end, failed or been cancelled. */
function releaseWhenRead(response: Response, hold: ModelHold): Response {
  const body = response?.body
  if (!body || NULL_BODY_STATUSES.has(response.status)) {
    hold.release()
    return response
  }
  const reader = body.getReader()
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          hold.release()
          controller.close()
          return
        }
        hold.touch()
        controller.enqueue(value)
      } catch (error) {
        hold.release()
        controller.error(error)
      }
    },
    cancel(reason) {
      hold.release()
      return reader.cancel(reason)
    },
  })
  return new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
}

/**
 * A fetch that holds `providerName/modelId` (see `lib/model-lifecycle.ts`)
 * from the moment the model object is built until each of its requests has
 * been answered, so a model switch neither stops the engine nor restarts the
 * Local API Server under the request.
 */
export function createHoldingFetch(
  providerName: string,
  modelId: string,
  inner: typeof httpFetch
): typeof httpFetch {
  if (FORCE_CONTEXT_OVERFLOW)
    inner = withForcedContextOverflow(providerName, modelId, inner)
  let releaseFirstRequestHold: (() => void) | null = holdModelUntilFirstRequest(
    providerName,
    modelId,
    FIRST_REQUEST_HOLD_MS
  )
  return async (input, init) => {
    const hold = holdModel(
      providerName,
      modelId,
      LOCAL_STREAM_IDLE_TIMEOUT_SECS * 1000
    )
    releaseFirstRequestHold?.()
    releaseFirstRequestHold = null
    init?.signal?.addEventListener('abort', hold.release, { once: true })
    try {
      return releaseWhenRead(await inner(input, init), hold)
    } catch (error) {
      hold.release()
      throw error
    }
  }
}

/**
 * Legacy llama.cpp / dflash timings structure (kept for backward
 * compatibility while users still have the old binary on disk).
 */
interface LlamaCppTimings {
  prompt_n?: number
  // Prompt tokens reused from the slot's KV cache (not re-processed). The
  // context the request occupies is prompt_n + cache_n.
  cache_n?: number
  predicted_n?: number
  predicted_per_second?: number
  prompt_per_second?: number
  // Speculative decoding (draft model / MTP): total drafted and accepted
  // tokens, emitted by llama.cpp when a draft mechanism is active.
  draft_n?: number
  draft_n_accepted?: number
}

/**
 * mlx-vlm OpenAI-compatible `usage` block; emitted on every streaming
 * chunk and on the final non-streaming response. See
 * `mlx_vlm.server.UsageStats` upstream.
 */
interface MlxVlmUsage {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
  prompt_tps?: number
  generation_tps?: number
  peak_memory?: number
}

interface ProviderMetricsChunk {
  usage?: MlxVlmUsage
  timings?: LlamaCppTimings
}

interface NormalizedMetrics {
  promptTokens: number | null
  completionTokens: number | null
  tokensPerSecond: number | null
  promptPerSecond: number | null
  draftTokensTotal: number | null
  draftTokensAccepted: number | null
}

const buildFromUsage = (usage: MlxVlmUsage): NormalizedMetrics => ({
  promptTokens: usage.prompt_tokens ?? null,
  completionTokens: usage.completion_tokens ?? null,
  tokensPerSecond: usage.generation_tps ?? null,
  promptPerSecond: usage.prompt_tps ?? null,
  draftTokensTotal: null,
  draftTokensAccepted: null,
})

const buildFromTimings = (timings: LlamaCppTimings): NormalizedMetrics => ({
  promptTokens:
    timings.prompt_n == null && timings.cache_n == null
      ? null
      : (timings.prompt_n ?? 0) + (timings.cache_n ?? 0),
  completionTokens: timings.predicted_n ?? null,
  tokensPerSecond: timings.predicted_per_second ?? null,
  promptPerSecond: timings.prompt_per_second ?? null,
  draftTokensTotal: timings.draft_n ?? null,
  draftTokensAccepted: timings.draft_n_accepted ?? null,
})

const hasAnyMetric = (m: NormalizedMetrics): boolean =>
  m.promptTokens != null ||
  m.completionTokens != null ||
  m.tokensPerSecond != null ||
  m.promptPerSecond != null

/**
 * Merge `usage` (mlx-vlm shape) and `timings` (llama.cpp / dflash shape)
 * into a single normalized view. Usage takes priority for token counts
 * unconditionally, but for TPS fields we only let usage override timings
 * when the usage value is *positive* — otherwise a server that emits
 * `usage` with token counts only (the dflash case: it ships
 * `predicted_per_second` exclusively in `timings`) would clobber a
 * perfectly valid TPS reading with `null`.
 */
const mergeMetrics = (
  usage: MlxVlmUsage | undefined,
  timings: LlamaCppTimings | undefined
): NormalizedMetrics | null => {
  if (!usage && !timings) return null
  const u = usage ? buildFromUsage(usage) : null
  const t = timings ? buildFromTimings(timings) : null

  const pickCount = (
    a: number | null | undefined,
    b: number | null | undefined
  ): number | null => (a != null ? a : (b ?? null))

  const pickRate = (
    a: number | null | undefined,
    b: number | null | undefined
  ): number | null => {
    if (a != null && a > 0) return a
    if (b != null && b > 0) return b
    return a ?? b ?? null
  }

  const merged: NormalizedMetrics = {
    promptTokens: pickCount(u?.promptTokens, t?.promptTokens),
    completionTokens: pickCount(u?.completionTokens, t?.completionTokens),
    tokensPerSecond: pickRate(u?.tokensPerSecond, t?.tokensPerSecond),
    promptPerSecond: pickRate(u?.promptPerSecond, t?.promptPerSecond),
    draftTokensTotal: pickCount(u?.draftTokensTotal, t?.draftTokensTotal),
    draftTokensAccepted: pickCount(
      u?.draftTokensAccepted,
      t?.draftTokensAccepted
    ),
  }
  return hasAnyMetric(merged) ? merged : null
}

/**
 * Custom metadata extractor for MLX that pulls token / TPS metrics from
 * both the OpenAI-compatible `usage` block emitted by mlx-vlm and the
 * legacy `timings.*` shape used by llama.cpp / dflash. The two shapes
 * are merged (usage-first, timings-fallback per field) so a server that
 * only fills one of the two channels still produces a complete metric.
 */
const providerMetadataExtractor: MetadataExtractor = {
  extractMetadata: async ({ parsedBody }: { parsedBody: unknown }) => {
    const body = parsedBody as ProviderMetricsChunk
    const merged = mergeMetrics(body?.usage, body?.timings)
    if (!merged) return undefined
    return { providerMetadata: { ...merged } }
  },
  createStreamExtractor: () => {
    let lastUsage: MlxVlmUsage | undefined
    let lastTimings: LlamaCppTimings | undefined

    return {
      processChunk: (parsedChunk: unknown) => {
        const chunk = parsedChunk as ProviderMetricsChunk
        // Each mlx-vlm streaming chunk carries the full running usage; keep
        // the most recent one so the final metadata reflects end-of-stream
        // counts and TPS.
        if (chunk?.usage) {
          lastUsage = chunk.usage
        }
        if (chunk?.timings) {
          lastTimings = chunk.timings
        }
      },
      buildMetadata: () => {
        const merged = mergeMetrics(lastUsage, lastTimings)
        if (!merged) return undefined
        return { providerMetadata: { ...merged } }
      },
    }
  },
}

/**
 * llama-server's report of how far it has read the prompt, sent on the stream's chunks before the
 * first token when the request asks for it (`return_progress: true`). Those chunks carry
 * `choices[0].delta` with `content: null`, which the OpenAI-compatible client parses as an empty
 * delta. `processed` counts the part reused from the KV cache too.
 */
type LlamaPromptProgress = {
  total?: unknown
  cache?: unknown
  processed?: unknown
  time_ms?: unknown
}

/** The `prompt_progress` of a parsed stream chunk, when it carries a usable one. */
export function readPromptProgress(chunk: unknown): PromptProgress | undefined {
  const raw = (chunk as { prompt_progress?: LlamaPromptProgress } | null)
    ?.prompt_progress
  if (!raw || typeof raw !== 'object') return undefined
  const total = Number(raw.total)
  const processed = Number(raw.processed)
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(processed)) {
    return undefined
  }
  return {
    total,
    processed,
    cache: Number(raw.cache) || 0,
    time_ms: Number(raw.time_ms) || 0,
  }
}

/** Whether a parsed stream chunk starts the answer: text, reasoning, a tool call or the finish. */
function chunkStartsAnswer(chunk: unknown): boolean {
  const choice = (
    chunk as {
      choices?: Array<{
        delta?: Record<string, unknown> | null
        finish_reason?: unknown
      }>
    } | null
  )?.choices?.[0]
  if (!choice) return false
  if (choice.finish_reason != null) return true
  const delta = choice.delta
  if (!delta) return false
  return Boolean(
    delta.content ||
      delta.reasoning_content ||
      delta.reasoning ||
      (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0)
  )
}

/**
 * `inner`, plus each stream's `prompt_progress` handed to `report` — the reading progress the chat
 * shows before the first token — and taken back (`undefined`) once the answer starts or the stream
 * finishes. A stream that reported nothing takes nothing back, so it leaves another's progress
 * alone. A failed or aborted stream ends without a finish; the chat transport clears it then.
 */
export function withPromptProgress(
  inner: MetadataExtractor,
  report: (progress: PromptProgress | undefined) => void = (progress) =>
    useAppState.getState().updatePromptProgress(progress)
): MetadataExtractor {
  return {
    extractMetadata: (args) => inner.extractMetadata(args),
    createStreamExtractor: () => {
      const stream = inner.createStreamExtractor()
      let reading = false
      const stopReading = () => {
        if (!reading) return
        reading = false
        report(undefined)
      }
      return {
        processChunk: (parsedChunk: unknown) => {
          stream.processChunk(parsedChunk)
          if (chunkStartsAnswer(parsedChunk)) {
            stopReading()
            return
          }
          const progress = readPromptProgress(parsedChunk)
          if (progress) {
            reading = true
            report(progress)
          }
        },
        buildMetadata: () => {
          stopReading()
          return stream.buildMetadata()
        },
      }
    },
  }
}

/** A streamed llama.cpp chat request asks the server to report its prompt reading. */
export function withReturnProgress(
  body: Record<string, unknown>
): Record<string, unknown> {
  return body.stream === true ? { ...body, return_progress: true } : body
}

/**
 * Create a custom fetch function that injects additional parameters into the request body
 */
function createCustomFetch(
  baseFetch: typeof httpFetch,
  parameters: Record<string, unknown>
): typeof httpFetch {
  return async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    // Only transform POST requests with JSON body
    if (init?.method === 'POST' || !init?.method) {
      const body = init?.body ? JSON.parse(init.body as string) : {}

      // Merge parameters into the request body
      const mergedBody = { ...body, ...parameters }

      init = {
        ...init,
        body: JSON.stringify(mergedBody),
      }
    }

    return baseFetch(input, init)
  }
}

/**
 * Wrap a fetch so it injects `input_audio` content parts into the latest user
 * message of an outgoing chat-completions request body.
 *
 * Why this exists: the `@ai-sdk/openai-compatible` message converter only
 * understands `image/*` file parts and throws on audio, so audio can't ride the
 * normal message path. We therefore strip audio upstream and re-attach it here,
 * directly on the JSON the local chat server receives. The audio is
 * appended to the last `role: 'user'` message so it stays attached to the
 * user's turn across tool-call round-trips.
 */
function createAudioInjectingFetch(
  baseFetch: typeof httpFetch,
  audioParts: AudioInputPart[]
): typeof httpFetch {
  if (audioParts.length === 0) return baseFetch

  return async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const isPost = !init?.method || init.method.toUpperCase() === 'POST'

    if (isPost && typeof init?.body === 'string') {
      try {
        const body = JSON.parse(init.body)

        if (Array.isArray(body?.messages)) {
          for (let i = body.messages.length - 1; i >= 0; i--) {
            const msg = body.messages[i]
            if (msg?.role !== 'user') continue

            let content = msg.content
            if (typeof content === 'string') {
              content = content ? [{ type: 'text', text: content }] : []
            }

            if (!Array.isArray(content)) content = []
            for (const audio of audioParts) {
              content.push({
                type: 'input_audio',
                input_audio: { data: audio.data, format: audio.format },
              })
            }
            msg.content = content
            break
          }
          init = { ...init, body: JSON.stringify(body) }
        }
      } catch {
        /* non-JSON or unexpected shape — forward unchanged */
      }
    }
    return baseFetch(input, init)
  }
}

/**
 * One Mistral content chunk. Reasoning models answer with a list of these
 * instead of a string: `thinking` chunks carry the trace as a list of text
 * chunks, `text` chunks carry the answer.
 * https://docs.mistral.ai/studio/conversations/reasoning
 */
type MistralContentChunk = {
  type?: unknown
  text?: unknown
  thinking?: unknown
}

/** The answer text and the thinking text of a Mistral content-chunk list. */
export function splitMistralContentChunks(chunks: unknown[]): {
  text: string
  thinking: string
} {
  let text = ''
  let thinking = ''
  for (const chunk of chunks as MistralContentChunk[]) {
    if (chunk?.type === 'text' && typeof chunk.text === 'string') {
      text += chunk.text
    } else if (chunk?.type === 'thinking') {
      const parts: unknown[] = Array.isArray(chunk.thinking)
        ? chunk.thinking
        : [chunk.thinking]
      for (const part of parts) {
        const partText =
          typeof part === 'string' ? part : (part as MistralContentChunk)?.text
        if (typeof partText === 'string') thinking += partText
      }
    }
  }
  return { text, thinking }
}

/**
 * Rewrite a chunk-list `content` (a non-streaming `message` or a streamed
 * `delta`) into the string `content` plus `reasoning_content` the
 * OpenAI-compatible client reads. Returns whether anything changed.
 */
function flattenMistralContent(target: unknown): boolean {
  const message = target as
    | { content?: unknown; reasoning_content?: unknown }
    | null
    | undefined
  if (!message || !Array.isArray(message.content)) return false
  const { text, thinking } = splitMistralContentChunks(message.content)
  message.content = text
  if (thinking) {
    const earlier =
      typeof message.reasoning_content === 'string'
        ? message.reasoning_content
        : ''
    message.reasoning_content = earlier + thinking
  }
  return true
}

/** Flatten every choice of one chat-completions body; returns whether any changed. */
export function normalizeMistralChatPayload(
  payload: unknown,
  key: 'message' | 'delta'
): boolean {
  const choices = (payload as { choices?: unknown } | null)?.choices
  if (!Array.isArray(choices)) return false
  let changed = false
  for (const choice of choices) {
    if (flattenMistralContent((choice as Record<string, unknown>)?.[key])) {
      changed = true
    }
  }
  return changed
}

/** Matches a streamed delta whose `content` is a chunk list. */
const MISTRAL_CHUNK_LIST_CONTENT = /"content"\s*:\s*\[/

/** Rewrite one SSE line; anything that is not a chunk-list delta passes untouched. */
function normalizeMistralSseLine(line: string): string {
  const match = /^data:\s?(.*?)(\r?)$/.exec(line)
  if (!match || !MISTRAL_CHUNK_LIST_CONTENT.test(match[1])) return line
  try {
    const payload = JSON.parse(match[1])
    return normalizeMistralChatPayload(payload, 'delta')
      ? `data: ${JSON.stringify(payload)}${match[2]}`
      : line
  } catch {
    return line
  }
}

function normalizeMistralStream(response: Response): Response {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let pending = ''
  const rewrite = new TransformStream<Uint8Array, Uint8Array>({
    transform(bytes, controller) {
      pending += decoder.decode(bytes, { stream: true })
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      if (lines.length) {
        controller.enqueue(
          encoder.encode(lines.map(normalizeMistralSseLine).join('\n') + '\n')
        )
      }
    },
    flush(controller) {
      pending += decoder.decode()
      if (pending)
        controller.enqueue(encoder.encode(normalizeMistralSseLine(pending)))
    },
  })
  return new Response(response.body!.pipeThrough(rewrite), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
}

async function normalizeMistralJson(response: Response): Promise<Response> {
  const raw = await response.text()
  let body = raw
  try {
    const payload = JSON.parse(raw)
    if (normalizeMistralChatPayload(payload, 'message')) {
      body = JSON.stringify(payload)
    }
  } catch {
    /* not JSON — hand it on unchanged */
  }
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
}

/**
 * Models whose earlier thinking goes back to Mistral as a `thinking` chunk, as
 * its reasoning guide asks. Everything else gets the answer text alone: a
 * model without a thinking phase is not known to accept the chunk.
 */
const mistralKeepsThinking = (modelId: unknown): boolean =>
  typeof modelId === 'string' &&
  (cloudModelReasoningControls('mistral', modelId)?.supportsThinking === true ||
    /^(magistral|zai-glm)-/.test(modelId))

/**
 * The OpenAI-compatible client sends earlier thinking back as an assistant
 * `reasoning_content`, a field Mistral's request schema does not have (422).
 * Mistral takes it as a `thinking` content chunk instead.
 */
function toMistralHistory(body: Record<string, unknown>): void {
  if (!Array.isArray(body.messages)) return
  const keepThinking = mistralKeepsThinking(body.model)
  for (const message of body.messages as Record<string, unknown>[]) {
    if (message?.role !== 'assistant' || !('reasoning_content' in message)) {
      continue
    }
    const thinking = message.reasoning_content
    delete message.reasoning_content
    if (!keepThinking || typeof thinking !== 'string' || !thinking) continue
    const text = typeof message.content === 'string' ? message.content : ''
    message.content = [
      { type: 'thinking', thinking: [{ type: 'text', text: thinking }] },
      ...(text ? [{ type: 'text', text }] : []),
    ]
  }
}

/** Mistral's 400 for an effort the model does not take (code 3051). */
const mentionsRejectedReasoningEffort = (detail: string): boolean =>
  /reasoning_effort/i.test(detail)

/**
 * The Mistral leg of the OpenAI-compatible client (#381):
 *
 * - merges the reasoning fields itself (pass `inner` an empty bag), so that
 * - a 400 blaming `reasoning_effort` is retried once without it — the
 *   per-model table cannot know a model Mistral adds or retires tomorrow;
 * - earlier thinking goes back the way Mistral reads it (see
 *   {@link toMistralHistory});
 * - chunk-list `content` (streamed or not) comes back as the string `content`
 *   plus `reasoning_content` the client validates against, so the thinking
 *   shows as reasoning and the answer as text.
 */
export function createMistralFetch(
  inner: typeof httpFetch,
  parameters: Record<string, unknown>
): typeof httpFetch {
  return async (input, init) => {
    const isPost = !init?.method || init.method.toUpperCase() === 'POST'
    if (!isPost || typeof init?.body !== 'string') return inner(input, init)

    let body: Record<string, unknown>
    try {
      body = { ...JSON.parse(init.body), ...parameters }
    } catch {
      return inner(input, init)
    }
    toMistralHistory(body)
    const send = (payload: Record<string, unknown>) =>
      inner(input, { ...init, body: JSON.stringify(payload) })

    let response = await send(body)
    if (response.status === 400 && 'reasoning_effort' in body) {
      const detail = await response.clone().text()
      if (mentionsRejectedReasoningEffort(detail)) {
        console.warn(
          `[mistral] ${String(body.model)} rejected reasoning_effort=${String(body.reasoning_effort)}; retrying without it`
        )
        const withoutEffort = { ...body }
        delete withoutEffort.reasoning_effort
        response = await send(withoutEffort)
      }
    }
    if (!response.ok || !response.body) return response
    return body.stream === true
      ? normalizeMistralStream(response)
      : normalizeMistralJson(response)
  }
}

/**
 * Where `atomic-chat-core` serves this Foundation Models session. The core owns every local runtime
 * on desktop, and Rust answers from its mirror of the core's session table; `null` means nothing is
 * loaded.
 */
export async function findFoundationModelsSession(
  modelId: string
): Promise<SessionInfo | null> {
  return invoke<SessionInfo | null>('resolve_local_session', {
    provider: 'foundation-models',
    modelId,
  })
}

/**
 * Where `atomic-chat-core` serves this model. Rust answers from its mirror of the core's session
 * table rather than the webview reading a cache of its own: a cached answer could be a moment out
 * of date and name a port that now belongs to nothing. `null` and errors are authoritative.
 */
/** Local engines whose sessions `ModelFactory` resolves through the core's mirror and caches. */
/** A managed engine's provider id (`lib/managed-engines.ts`): `tensorrt-llm`, `vllm`. */
type ManagedProviderId = ManagedEngine['id']
type CachedLocalProvider =
  | 'llamacpp'
  | 'llamacpp-upstream'
  | 'atomic-prism'
  | 'mlx'
  | 'foundry-local'
  | 'litert-lm'
  | 'geniex'
  | 'fastflowlm'
  | 'atomic-engine'
  | 'strata'
  | ManagedProviderId

/** How an error about a missing session names the engine, e.g. "No running MLX session". */
function sessionEngineLabel(providerName: CachedLocalProvider): string {
  if (providerName === 'mlx') return 'MLX '
  if (providerName === 'foundry-local') return 'Foundry Local '
  if (providerName === 'litert-lm') return 'LiteRT-LM '
  if (providerName === 'geniex') return 'GenieX '
  if (providerName === 'fastflowlm') return 'FastFlowLM '
  if (providerName === 'atomic-engine') return 'Atomic Engine '
  if (providerName === 'strata') return 'Strata '
  const managed = managedEngine(providerName)
  return managed ? `${managed.label} ` : ''
}

export async function findLocalSession(
  providerName: CachedLocalProvider,
  modelId: string
): Promise<SessionInfo | null> {
  return invoke<SessionInfo | null>('resolve_local_session', {
    provider: providerName,
    modelId,
  })
}

/**
 * Point a request at `port`, whatever port it was built for.
 *
 * Only loopback requests are touched: a local model's URL is the only thing this layer is entitled
 * to rewrite, and a cloud provider's must pass through untouched.
 */
export function retargetLocalRequest(
  input: RequestInfo | URL,
  port: number
): RequestInfo | URL {
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url
  if (
    !raw.startsWith('http://localhost:') &&
    !raw.startsWith('http://127.0.0.1:')
  ) {
    return input
  }
  const url = new URL(raw)
  if (url.port === String(port)) return input
  url.port = String(port)
  const retargeted = url.toString()
  if (typeof input === 'string' || input instanceof URL) return retargeted
  return new Request(retargeted, input)
}

/** Replace the bearer token, leaving every other header alone. An empty key removes it. */
export function withBearer(
  init: RequestInit | undefined,
  apiKey: string
): RequestInit | undefined {
  const headers = new Headers(init?.headers ?? {})
  if (apiKey) headers.set('Authorization', `Bearer ${apiKey}`)
  else headers.delete('Authorization')
  return { ...(init ?? {}), headers }
}

/** Resolve the target before every call; a failed resolve must never reuse a stale credential. */
export function createLiveSessionFetch(
  baseFetch: typeof httpFetch,
  resolve: () => Promise<SessionInfo>
): typeof httpFetch {
  return async (input, init) => {
    const current = await resolve()
    return baseFetch(
      retargetLocalRequest(input, current.port),
      withBearer(init, current.api_key)
    )
  }
}

/** How long a finished `stream_local_http` call waits for the channel's `done` before closing anyway. */
const STREAM_END_GRACE_MS = 2_000

/**
 * Fetch that bypasses tauri_plugin_http for localhost POST requests.
 * The plugin's ReadableStream bridge does not properly deliver SSE chunks
 * from local inference servers, causing the UI to hang. This uses the
 * stream_local_http Tauri command + IPC Channel to relay response bytes
 * directly to a standard ReadableStream that the AI SDK can consume.
 */
export function createLocalStreamingFetch(
  fallbackFetch: typeof httpFetch,
  parameters: Record<string, unknown>,
  /**
   * The last say over a local JSON body, after `parameters` are merged in: an engine that refuses
   * unknown fields cuts it down here. Not applied to the non-local / non-POST fallback path.
   */
  shapeBody?: (
    body: Record<string, unknown>
  ) => Record<string, unknown> | Promise<Record<string, unknown>>
): typeof httpFetch {
  const normalFetch = createCustomFetch(fallbackFetch, parameters)

  return async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const urlStr =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url

    const isLocal =
      urlStr.startsWith('http://localhost:') ||
      urlStr.startsWith('http://127.0.0.1:')
    const isPost = !init?.method || init.method.toUpperCase() === 'POST'

    if (!isLocal || !isPost) return normalFetch(input, init)

    let bodyStr = (init?.body as string) ?? ''
    if (bodyStr) {
      let merged: Record<string, unknown> | undefined
      try {
        merged = { ...JSON.parse(bodyStr), ...parameters }
      } catch {
        /* non-JSON body, leave as-is */
      }
      if (merged) {
        bodyStr = JSON.stringify(shapeBody ? await shapeBody(merged) : merged)
      }
    }

    const hdrs: Record<string, string> = {}
    if (init?.headers) {
      const h = init.headers
      if (h instanceof Headers)
        h.forEach((v, k) => {
          hdrs[k] = v
        })
      else if (Array.isArray(h)) for (const [k, v] of h) hdrs[k] = String(v)
      else for (const [k, v] of Object.entries(h)) hdrs[k] = String(v)
    }

    const chunks: string[] = []
    let done = false
    let error: string | null = null
    let notifyPull: (() => void) | null = null
    let notifyFirst: (() => void) | null = null

    const channel = new Channel<{ data: string; done?: boolean }>()
    let firstChunkMarked = false
    channel.onmessage = ({
      data,
      done: last,
    }: {
      data: string
      done?: boolean
    }) => {
      if (data) chunks.push(data)
      // The end of the stream arrives here, after the last chunk and in order
      // with it. See `markDone` below for why the command's return is not it.
      if (last) {
        markDone()
        return
      }
      if (!firstChunkMarked) {
        firstChunkMarked = true
        void import('@/lib/ttft-timing').then(({ ttftMark }) =>
          ttftMark('epsilonFirstChunk')
        )
      }
      notifyFirst?.()
      notifyFirst = null
      notifyPull?.()
      notifyPull = null
    }

    const markDone = () => {
      done = true
      notifyFirst?.()
      notifyFirst = null
      notifyPull?.()
      notifyPull = null
    }

    const { ttftMark } = await import('@/lib/ttft-timing')
    ttftMark('epsilonInvoke')

    // #region agent log
    // Diagnostic probe: dump the FINAL outgoing body for /chat/completions
    // straight to console.info so it appears in the Web Inspector log.
    // We log the reasoning-relevant fields explicitly + a list of all
    // top-level keys, so we can verify whether the disable-reasoning
    // override survived all the way to the wire.
    try {
      if (urlStr.includes('/chat/completions')) {
        let parsed: Record<string, unknown> = {}
        try {
          parsed = JSON.parse(bodyStr) as Record<string, unknown>
        } catch {
          /* non-JSON */
        }
        console.info('[final-body-payload]', {
          url: urlStr,
          bodyLen: bodyStr.length,
          messagesCount: Array.isArray(parsed.messages)
            ? (parsed.messages as Array<unknown>).length
            : null,
          model: parsed.model,
          stream: parsed.stream,
          enable_thinking_top: parsed.enable_thinking ?? '<absent>',
          chat_template_kwargs: parsed.chat_template_kwargs ?? '<absent>',
          reasoning_budget: parsed.reasoning_budget ?? '<absent>',
          thinking_budget: parsed.thinking_budget ?? '<absent>',
          thinking: parsed.thinking ?? '<absent>',
          reasoning_effort: parsed.reasoning_effort ?? '<absent>',
          topLevelKeys: Object.keys(parsed),
        })
      }
    } catch {
      /* probe must never throw */
    }
    // #endregion

    // Stop has to reach the Rust read loop: it alone holds the connection, and
    // llama-server cancels a generation only when that connection closes. An
    // abort that ended just this stream left a one-slot server finishing the
    // abandoned answer while the next message waited behind it (ATO-550).
    const requestId = crypto.randomUUID()
    let cancelSent = false
    const cancelRequest = () => {
      if (cancelSent || done) return
      cancelSent = true
      void invoke('cancel_local_stream', { requestId }).catch(() => {
        // An app without the command still ends the stream on this side.
      })
    }

    const cmdPromise = invoke<number>('stream_local_http', {
      url: urlStr,
      headers: hdrs,
      body: bodyStr,
      timeoutSecs: LOCAL_STREAM_IDLE_TIMEOUT_SECS,
      requestId,
      onChunk: channel,
    })

    // The command's return is not the end of the stream. It reaches the webview
    // by another route than the channel's messages and can overtake them: a
    // reply of two chunks — a tool call — was closed here before either had
    // arrived, and the turn ended empty. The end is the channel's own `done`
    // message; the return only starts a grace period, for a backend that never
    // sends one.
    cmdPromise
      .then(() => setTimeout(markDone, STREAM_END_GRACE_MS))
      .catch((e) => {
        error = String(e)
        markDone()
      })

    if (init?.signal) {
      const onAbort = () => {
        cancelRequest()
        if (!error) error = 'Request aborted'
        markDone()
      }
      if (init.signal.aborted) onAbort()
      else init.signal.addEventListener('abort', onAbort, { once: true })
    }

    // Wait for either first data chunk or early connection error
    if (chunks.length === 0 && !done) {
      await new Promise<void>((r) => {
        notifyFirst = r
      })
    }

    // Connection-level error before any data: return a proper error Response
    const currentError = error as string | null
    if (currentError && chunks.length === 0) {
      const m = currentError.match(/^HTTP (\d+):\s*([\s\S]*)$/)
      const body = m
        ? m[2]
        : JSON.stringify({ error: { message: currentError } })
      let status = m ? parseInt(m[1]) : 502
      // llama-server reports a prompt that does not fit the context window
      // as HTTP 500. The AI SDK retries 5xx (3 attempts with backoff), which
      // only hammers the same over-full prompt into the same window before
      // the UI's context-growth path gets to see the error. Surface it as a
      // client error so it is not retried; the message body is unchanged, so
      // `isContextLimitError` still classifies it.
      if (status >= 500 && isContextLimitError(body)) status = 400
      return new Response(body, {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const enc = new TextEncoder()
    const readable = new ReadableStream<Uint8Array>({
      async pull(controller) {
        while (chunks.length === 0 && !done) {
          await new Promise<void>((r) => {
            notifyPull = r
          })
        }
        while (chunks.length > 0) {
          controller.enqueue(enc.encode(chunks.shift()!))
        }
        if (done) {
          if (error) controller.error(new Error(error))
          else controller.close()
        }
      },
      // A reader that walks away (the SDK's own abort) stops the request too.
      cancel() {
        cancelRequest()
        markDone()
      },
    })

    return new Response(readable, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    })
  }
}

/**
 * Build the base URL of the running Local API Server proxy.
 * Cloud providers route inference through this proxy so `proxy.rs` can
 * dispatch by model name to the real provider endpoint.
 */
function getLocalApiServerBaseURL(): {
  baseURL: string
  apiKey: string
} {
  const { serverHost, serverPort, apiPrefix, apiKey } =
    useLocalApiServer.getState()
  // 0.0.0.0 is a listen-any address, not a dial address — clients must use
  // the loopback equivalent.
  const host = serverHost === '0.0.0.0' ? '127.0.0.1' : serverHost
  const prefix = apiPrefix.startsWith('/') ? apiPrefix : `/${apiPrefix}`
  return {
    baseURL: `http://${host}:${serverPort}${prefix}`,
    apiKey,
  }
}

/**
 * Factory for creating language models based on provider type.
 * Supports native AI SDK providers (Anthropic, Google) and OpenAI-compatible providers.
 */
/**
 * Cached `SessionInfo` (port + api_key) for an already-warm local
 * llama.cpp / MLX session, keyed by `providerName::modelId`. Avoids paying
 * 100–200ms of redundant IPC (`startModel` + `resolve_local_session`) on
 * every `sendMessages` for a session that is clearly still alive.
 *
 * TTL is short so that if the user stops/restarts the model the cache
 * naturally expires and the next request re-discovers the new session.
 */
interface CachedSession {
  sessionInfo: SessionInfo
  expiresAt: number
  inFlight?: Promise<SessionInfo>
}

const LOCAL_SESSION_CACHE_TTL_MS = 10_000

export class ModelFactory {
  private static fmAvailabilityCache: { status: string; at: number } | null =
    null
  private static readonly FM_AVAILABILITY_TTL_MS = 30 * 60 * 1000
  private static localSessionCache: Map<string, CachedSession> = new Map()

  private static sessionCacheKey(
    providerName: string,
    modelId: string
  ): string {
    return `${providerName}::${modelId}`
  }

  /**
   * Invalidate the cached `SessionInfo` for the given local provider/model.
   * Call this when the model is explicitly stopped or restarted so the next
   * request rediscovers the new port/api_key.
   */
  static invalidateLocalSessionCache(
    providerName: string,
    modelId?: string
  ): void {
    if (modelId) {
      ModelFactory.localSessionCache.delete(
        ModelFactory.sessionCacheKey(providerName, modelId)
      )
    } else {
      for (const key of Array.from(ModelFactory.localSessionCache.keys())) {
        if (key.startsWith(`${providerName}::`)) {
          ModelFactory.localSessionCache.delete(key)
        }
      }
    }
  }

  /**
   * Resolve `SessionInfo` for a llama.cpp or MLX model, reusing a cached
   * entry when fresh, otherwise calling `startModel` +
   * `resolve_local_session` and populating the cache. Concurrent
   * resolves for the same key share a single in-flight promise so the
   * pre-warm from the chat input and the real send don't both hit IPC.
   */
  private static async resolveLocalSession(
    providerName: CachedLocalProvider,
    modelId: string,
    provider: ProviderObject | undefined
  ): Promise<SessionInfo> {
    const key = ModelFactory.sessionCacheKey(providerName, modelId)
    const now = Date.now()
    const cached = ModelFactory.localSessionCache.get(key)
    if (cached && cached.expiresAt > now) {
      // #region agent log
      ttftPreBegin('resolveLocalSession-cacheHit', { key })
      // #endregion
      return cached.sessionInfo
    }
    if (cached?.inFlight) {
      // #region agent log
      ttftPreBegin('resolveLocalSession-awaitInflight', { key })
      // #endregion
      return cached.inFlight
    }

    // #region agent log
    ttftPreBegin('resolveLocalSession-cacheMiss', { key })
    // #endregion
    const inFlight = (async () => {
      try {
        await ModelFactory.ensureLocalModelStarted(
          providerName,
          modelId,
          provider
        )
      } catch (error) {
        console.error(`Failed to start ${providerName} model:`, error)
        throw new Error(
          `Failed to start model: ${extractModelErrorMessage(error)}`
        )
      }

      const sessionInfo = await findLocalSession(providerName, modelId)
      if (!sessionInfo) {
        throw new Error(
          `No running ${sessionEngineLabel(providerName)}session found for model: ${modelId}`
        )
      }
      ModelFactory.localSessionCache.set(key, {
        sessionInfo,
        expiresAt: Date.now() + LOCAL_SESSION_CACHE_TTL_MS,
      })
      // #region agent log
      ttftPreBegin('resolveLocalSession-cached', { key })
      // #endregion
      return sessionInfo
    })()

    ModelFactory.localSessionCache.set(key, {
      sessionInfo: cached?.sessionInfo ?? ({} as SessionInfo),
      expiresAt: cached?.expiresAt ?? 0,
      inFlight,
    })

    try {
      return await inFlight
    } finally {
      const entry = ModelFactory.localSessionCache.get(key)
      if (entry && entry.inFlight === inFlight) {
        entry.inFlight = undefined
      }
    }
  }

  /**
   * Bring the model up for a request, without ever starting it a second time:
   * a start already under way — a model switch's load, or another request's
   * start — is joined rather than repeated next to it. A send made while the
   * model was still loading used to call `startModel` itself beside the
   * switch's own load, and the first turn after the load went unanswered.
   *
   * Rejects with the joined start's error (a failed or cancelled load is not
   * retried here). A joined start that ended without the model — a switch
   * superseded by a newer one — falls through to a start of its own. Answers
   * whether anything was joined or started, i.e. whether a session may exist
   * now that did not before.
   */
  private static async ensureLocalModelStarted(
    providerName: CachedLocalProvider,
    modelId: string,
    provider: ProviderObject | undefined
  ): Promise<boolean> {
    const pending = pendingModelStart(providerName, modelId)
    if (pending) {
      await pending
      if (await findLocalSession(providerName, modelId)) return true
    }
    if (!provider) return Boolean(pending)
    const { useServiceStore } = await import('@/hooks/useServiceHub')
    const serviceHub = useServiceStore.getState().serviceHub
    if (!serviceHub) return Boolean(pending)
    // Held while it loads: a switch to another model waits for this request
    // instead of stopping the engine it is about to use.
    const hold = holdModel(
      providerName,
      modelId,
      LOCAL_STREAM_IDLE_TIMEOUT_SECS * 1000
    )
    try {
      await shareModelStart(
        providerName,
        modelId,
        serviceHub.models().startModel(provider, modelId)
      )
    } finally {
      hold.release()
    }
    return true
  }

  /** Resolve immediately before a request; never reuse a cached bearer key or port. */
  private static async resolveFreshLocalSession(
    providerName: CachedLocalProvider,
    modelId: string,
    provider: ProviderObject | undefined
  ): Promise<SessionInfo> {
    let sessionInfo = await findLocalSession(providerName, modelId)
    if (
      !sessionInfo &&
      (await ModelFactory.ensureLocalModelStarted(
        providerName,
        modelId,
        provider
      ))
    ) {
      sessionInfo = await findLocalSession(providerName, modelId)
    }
    if (!sessionInfo) {
      ModelFactory.invalidateLocalSessionCache(providerName, modelId)
      throw new Error(
        `No running ${sessionEngineLabel(providerName)}session found for model: ${modelId}`
      )
    }
    ModelFactory.localSessionCache.set(
      ModelFactory.sessionCacheKey(providerName, modelId),
      {
        sessionInfo,
        expiresAt: Date.now() + LOCAL_SESSION_CACHE_TTL_MS,
      }
    )
    return sessionInfo
  }

  /**
   * Fire-and-forget pre-warm of a local session. Designed to be called from
   * the chat input the moment the user hits Send on the home screen, so that
   * `startModel` + session discovery happen in parallel with thread
   * creation, navigation, and route mounting. Safe to call repeatedly: the
   * in-flight de-duplication in `resolveLocalSession` keeps it to a single
   * IPC round-trip.
   */
  static async prewarmSession(
    providerName: string,
    modelId: string,
    provider: ProviderObject
  ): Promise<void> {
    if (provider.custom_endpoint) return
    const lower = providerName.toLowerCase()
    if (
      lower !== 'llamacpp' &&
      lower !== 'llamacpp-upstream' &&
      lower !== 'atomic-prism' &&
      lower !== 'mlx' &&
      !isManagedProvider(lower)
    ) {
      return
    }
    try {
      await ModelFactory.resolveLocalSession(
        lower as CachedLocalProvider,
        modelId,
        provider
      )
    } catch (error) {
      console.debug('[ModelFactory] prewarmSession failed:', error)
    }
  }

  static invalidateFoundationModelsAvailabilityCache(): void {
    ModelFactory.fmAvailabilityCache = null
  }

  /**
   * Exact prompt size for a llama.cpp session: render the request through
   * the model's chat template (`/apply-template`, INCLUDING the tool
   * schemas — the part a chars/token guess gets most wrong) and tokenize the
   * result. Returns `null` on any failure so callers fall back to a
   * heuristic; both calls are bounded by `timeoutSecs`.
   */
  static async countLocalPromptTokens(
    engineName: 'llamacpp' | 'llamacpp-upstream' | 'atomic-prism',
    modelId: string,
    provider: ProviderObject | undefined,
    body: {
      messages: unknown[]
      tools?: unknown[]
      chat_template_kwargs?: Record<string, unknown>
    },
    timeoutSecs = 3
  ): Promise<number | null> {
    try {
      const sessionInfo = await ModelFactory.resolveLocalSession(
        engineName,
        modelId,
        provider
      )
      const baseUrl = `http://127.0.0.1:${sessionInfo.port}`
      const headers = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sessionInfo.api_key}`,
      }
      const applied = await invoke<string>('post_local_http', {
        url: `${baseUrl}/apply-template`,
        headers,
        body: JSON.stringify(body),
        timeoutSecs,
      })
      const prompt = (JSON.parse(applied) as { prompt?: unknown }).prompt
      if (typeof prompt !== 'string') return null
      const tokenized = await invoke<string>('post_local_http', {
        url: `${baseUrl}/tokenize`,
        headers,
        body: JSON.stringify({ content: prompt }),
        timeoutSecs,
      })
      const tokens = (JSON.parse(tokenized) as { tokens?: unknown }).tokens
      return Array.isArray(tokens) ? tokens.length : null
    } catch (error) {
      console.debug('[ModelFactory] countLocalPromptTokens failed:', error)
      return null
    }
  }

  static async getFoundationModelsAvailability(): Promise<string> {
    const now = Date.now()
    if (
      ModelFactory.fmAvailabilityCache &&
      now - ModelFactory.fmAvailabilityCache.at <
        ModelFactory.FM_AVAILABILITY_TTL_MS
    ) {
      return ModelFactory.fmAvailabilityCache.status
    }
    // The core probes the Swift server's availability; `status` carries the same tokens the
    // plugin check used to return (`available`, `notEligible`, `modelNotReady`, …).
    const { status } = await invoke<{ status: string }>('atomic_core_call', {
      method: 'GET',
      path: '/runtimes/foundation-models/availability',
      body: null,
    })
    ModelFactory.fmAvailabilityCache = { status, at: now }
    return status
  }

  /**
   * Create a language model instance based on the provider configuration
   */
  static async createModel(
    modelId: string,
    provider: ProviderObject,
    parameters: Record<string, unknown> = {},
    reasoningOverride?: Record<string, unknown>,
    audioParts?: AudioInputPart[]
  ): Promise<LanguageModel> {
    // A custom endpoint's name is a label. Older servers named "vLLM"
    // already have a remote route under that spelling.
    if (provider.custom_endpoint) {
      return this.createOpenAICompatibleModel(modelId, provider, {
        ...parameters,
        ...reasoningOverride,
      })
    }
    const providerName = provider.provider.toLowerCase()
    // Providers that gate reasoning per model get their fields put on what
    // this model takes; a no-op for every other provider.
    const override = shapeCloudReasoningOverride(
      providerName,
      modelId,
      reasoningOverride ?? {}
    )
    // Local providers accept the full inference-parameter bag (top_k,
    // repeat_penalty, stop_sequences, …) as body injection. Cloud providers
    // must receive ONLY the reasoning-override fields — otherwise local-only
    // keys like `top_k` leak into request bodies and strict APIs (OpenAI)
    // respond with 400 "Unknown parameter".
    const localInjected: Record<string, unknown> = {
      ...parameters,
      ...override,
    }

    // Every managed engine (TensorRT-LLM, vLLM) is one more session behind the core's gateway.
    if (isManagedProvider(providerName)) {
      return this.createManagedModel(
        providerName,
        modelId,
        provider,
        localInjected
      )
    }

    switch (providerName) {
      case 'llamacpp':
      case 'llamacpp-upstream':
      case 'atomic-prism':
        return this.createLlamaCppModel(
          modelId,
          provider,
          localInjected,
          providerName,
          audioParts
        )

      case 'mlx':
        return this.createMlxModel(modelId, provider, localInjected, audioParts)

      case 'foundry-local':
        return this.createFoundryModel(modelId, provider, localInjected)

      case 'litert-lm':
        return this.createLiteRtLmModel(modelId, provider, localInjected)

      case 'geniex':
        return this.createGeniexModel(modelId, provider, localInjected)

      case 'fastflowlm':
      case 'atomic-engine':
      case 'strata':
        return this.createNativeGatewayModel(
          providerName,
          modelId,
          provider,
          localInjected
        )

      case 'foundation-models':
        return this.createFoundationModelsModel(
          modelId,
          provider,
          localInjected
        )

      case 'anthropic':
        return this.createAnthropicModel(modelId, provider, override)

      case 'openai':
        return this.createOpenAIModel(modelId, provider, override)
      case 'google':
      case 'gemini':
      case 'azure':
      case 'groq':
      case 'together':
      case 'fireworks':
      case 'deepseek':
      case 'mistral':
      case 'cohere':
      case 'perplexity':
      case 'moonshot':
      case 'minimax':
      case 'meta':
      case 'openrouter':
      case 'orcarouter':
      case 'aimlapi':
      case 'edenai':
      case 'cheaperinference':
      case 'huggingface':
      case 'nvidia':
      case 'ollama':
      // `chatgpt` is the subscription. It speaks Responses upstream, but the
      // local proxy translates that, so what reaches this client is ordinary
      // Chat Completions — and the openai-compatible client also brings the
      // `<think>` reasoning middleware that `createOpenAIModel` does not.
      // eslint-disable-next-line no-fallthrough
      case 'chatgpt':
        return this.createOpenAICompatibleModel(modelId, provider, override)

      case 'xai':
        return this.createXaiModel(modelId, provider, override)

      default:
        // User-registered custom OpenAI-compatible providers — keep the
        // previous behaviour (full local-merged bag) for backwards compat.
        return this.createOpenAICompatibleModel(
          modelId,
          provider,
          localInjected
        )
    }
  }

  /**
   * Create a llamacpp model by starting the model and finding the running session.
   * The `engineName` selects which of the core's llama.cpp runtimes serves it:
   * `'llamacpp'` (our TurboQuant fork), `'llamacpp-upstream'` (official
   * ggml-org/llama.cpp) or `'atomic-prism'` (PrismML's fork, for Bonsai). All
   * expose an OpenAI-compatible HTTP surface, so the
   * rest of the factory is identical — only the provider passed to
   * `resolve_local_session` differs.
   */
  private static async createLlamaCppModel(
    modelId: string,
    provider?: ProviderObject,
    parameters: Record<string, unknown> = {},
    engineName: 'llamacpp' | 'llamacpp-upstream' | 'atomic-prism' = 'llamacpp',
    audioParts: AudioInputPart[] = []
  ): Promise<LanguageModel> {
    const sessionInfo = await ModelFactory.resolveLocalSession(
      engineName,
      modelId,
      provider
    )

    // `return_progress` makes llama-server stream `prompt_progress` while it
    // reads the prompt, which the chat shows as reading progress.
    const customFetch = createLocalStreamingFetch(
      httpFetch,
      parameters,
      withReturnProgress
    )

    // The session is resolved again immediately before every request, and the URL and bearer key
    // the model object was built with are replaced with what comes back.
    //
    // Without this, a model object carries the port it was created with for its whole life — and
    // that port stops being true the moment the model is reloaded, which happens on its own
    // whenever a prompt overflows the context window and the engine reloads it one step larger.
    // The symptom was a conversation that worked until it grew, and then failed against a port
    // nothing was listening on.
    const liveFetch = createHoldingFetch(
      engineName,
      modelId,
      createLiveSessionFetch(
        createAudioInjectingFetch(customFetch, audioParts),
        () =>
          ModelFactory.resolveFreshLocalSession(engineName, modelId, provider)
      )
    )

    const model = new OpenAICompatibleChatLanguageModel(modelId, {
      provider: engineName,
      headers: () => ({
        Authorization: `Bearer ${sessionInfo.api_key}`,
        Origin: 'tauri://localhost',
      }),
      url: ({ path }) => {
        const url = new URL(`http://127.0.0.1:${sessionInfo.port}/v1${path}`)
        return url.toString()
      },
      includeUsage: true,
      fetch: liveFetch,
      metadataExtractor: withPromptProgress(providerMetadataExtractor),
    })

    return wrapLanguageModel({
      model,
      middleware: extractReasoningMiddleware({
        tagName: 'think',
        separator: '\n',
      }),
    })
  }

  /**
   * Create an MLX model by starting the model and finding the running session.
   * MLX uses the same OpenAI-compatible API pattern as llamacpp.
   */
  private static async createMlxModel(
    modelId: string,
    provider?: ProviderObject,
    parameters: Record<string, unknown> = {},
    audioParts?: AudioInputPart[]
  ): Promise<LanguageModel> {
    const sessionInfo = await ModelFactory.resolveLocalSession(
      'mlx',
      modelId,
      provider
    )

    const baseUrl = `http://127.0.0.1:${sessionInfo.port}`
    const authHeaders = {
      Authorization: `Bearer ${sessionInfo.api_key}`,
      Origin: 'tauri://localhost',
    }

    // Use the same IPC-channel streaming fetch that llamacpp uses —
    // tauri_plugin_http's ReadableStream bridge does not relay SSE chunks.
    //
    // Cancellation: mlx-vlm has no `/v1/cancel` endpoint (the legacy dflash
    // server did, but the new backend cancels in-flight generation when the
    // client TCP connection drops). The IPC streaming bridge turns an abort
    // into `cancel_local_stream`, which drops that connection, so we simply
    // forward `init` and rely on the backend's disconnect handler.
    const streamingFetch = createLocalStreamingFetch(httpFetch, parameters)
    // Re-attach audio attachments as `input_audio` on the request body the
    // mlx-vlm/omni server receives (they were stripped from the AI SDK message
    // path because the OpenAI-compatible converter rejects audio file parts).
    const customFetch = createHoldingFetch(
      'mlx',
      modelId,
      createAudioInjectingFetch(streamingFetch, audioParts ?? [])
    )

    const model = new OpenAICompatibleChatLanguageModel(modelId, {
      provider: 'mlx',
      headers: () => authHeaders,
      url: ({ path }) => {
        const url = new URL(`${baseUrl}/v1${path}`)
        return url.toString()
      },
      // mlx-vlm v0.6.0 (PR #1216) made the streaming `usage`/`timings` frame
      // spec-compliant: it is emitted only when the client opts in via
      // `stream_options.include_usage`. The pre-v0.6.0 fork emitted it
      // unconditionally, so this path used to get TPS for free. Set the flag
      // explicitly (as the llamacpp factory already does) so the
      // `providerMetadataExtractor` keeps receiving `timings.predicted_per_second`
      // and the UI shows the real decode rate instead of a wall-clock estimate.
      includeUsage: true,
      fetch: customFetch,
      metadataExtractor: providerMetadataExtractor,
    })

    return wrapLanguageModel({
      model: model,
      middleware: extractReasoningMiddleware({
        tagName: 'think',
        separator: '\n',
      }),
    })
  }

  /**
   * Create a managed engine's model (TensorRT-LLM, vLLM; Linux and Windows). The core runs the
   * engine's server in a container and serves the session on a loopback gateway that checks the
   * session's Bearer key, so from here it is one more OpenAI-compatible local session, resolved and
   * re-resolved the way llama.cpp's is: every load gets a new gateway port and key, so a model
   * object must not keep the first one. The IPC streaming fetch is used because the HTTP plugin's
   * stream bridge does not relay SSE chunks; aborting it drops the connection, which the gateway
   * passes on to the engine.
   */
  private static async createManagedModel(
    engineId: ManagedProviderId,
    modelId: string,
    provider?: ProviderObject,
    parameters: Record<string, unknown> = {}
  ): Promise<LanguageModel> {
    const sessionInfo = await ModelFactory.resolveLocalSession(
      engineId,
      modelId,
      provider
    )

    // `trtllm-serve` refuses any field it does not know with `400 extra_forbidden`, so the merged
    // llama.cpp parameter bag is cut down to what the managed engines read (task 3.13). Whether the
    // model's family has structured output is asked of the core only when a request wants it.
    let structuredOutput: Promise<boolean> | undefined
    const shapeBody = async (body: Record<string, unknown>) =>
      managedRequestBody(body, {
        structuredOutput: asksForStructuredOutput(body)
          ? await (structuredOutput ??= ModelFactory.managedStructuredOutput(
              engineId,
              modelId
            ))
          : false,
      })
    const liveFetch = createHoldingFetch(
      engineId,
      modelId,
      createLiveSessionFetch(
        createEngineErrorFetch(
          createLocalStreamingFetch(httpFetch, parameters, shapeBody)
        ),
        () => ModelFactory.resolveFreshLocalSession(engineId, modelId, provider)
      )
    )

    const model = new OpenAICompatibleChatLanguageModel(modelId, {
      provider: engineId,
      headers: () => ({
        Authorization: `Bearer ${sessionInfo.api_key}`,
        Origin: 'tauri://localhost',
      }),
      url: ({ path }) =>
        new URL(`http://127.0.0.1:${sessionInfo.port}/v1${path}`).toString(),
      includeUsage: true,
      fetch: liveFetch,
      metadataExtractor: providerMetadataExtractor,
    })

    return wrapLanguageModel({
      model,
      middleware: extractReasoningMiddleware({
        tagName: 'think',
        separator: '\n',
      }),
    })
  }

  /**
   * Create a Foundry Local model (change `add-foundry-local`). The core runs the model in a host
   * process and serves the session on a loopback gateway that checks the session's Bearer key, so
   * from here it is one more OpenAI-compatible local session, re-resolved on every request like a
   * managed engine's: each load gets a new gateway port and key. The body is cut down to the OpenAI
   * fields (`foundryLocalRequestBody`).
   */
  private static async createFoundryModel(
    modelId: string,
    provider?: ProviderObject,
    parameters: Record<string, unknown> = {}
  ): Promise<LanguageModel> {
    const sessionInfo = await ModelFactory.resolveLocalSession(
      'foundry-local',
      modelId,
      provider
    )
    const liveFetch = createHoldingFetch(
      'foundry-local',
      modelId,
      createLiveSessionFetch(
        createEngineErrorFetch(
          createLocalStreamingFetch(httpFetch, parameters, async (body) =>
            foundryLocalRequestBody(body)
          )
        ),
        () =>
          ModelFactory.resolveFreshLocalSession(
            'foundry-local',
            modelId,
            provider
          )
      )
    )

    const model = new OpenAICompatibleChatLanguageModel(modelId, {
      provider: 'foundry-local',
      headers: () => ({
        Authorization: `Bearer ${sessionInfo.api_key}`,
        Origin: 'tauri://localhost',
      }),
      url: ({ path }) =>
        new URL(`http://127.0.0.1:${sessionInfo.port}/v1${path}`).toString(),
      includeUsage: true,
      fetch: liveFetch,
      metadataExtractor: providerMetadataExtractor,
    })

    return wrapLanguageModel({
      model,
      // Foundry Local streams a model's tool call back as text and never
      // fills `tool_calls`; the outer middleware turns it into a real call
      // once the inner one has taken `<think>` out.
      middleware: [
        textToolCallMiddleware(),
        extractReasoningMiddleware({
          tagName: 'think',
          separator: '\n',
        }),
      ],
    })
  }

  /**
   * Create a LiteRT-LM model (change `add-litert-lm-runtime`). The core runs the model in its own
   * host process, whose OpenAI server sits behind the core's session gateway with the session's
   * Bearer key: one more OpenAI-compatible local session, re-resolved on every request because each
   * load gets a new gateway port and key. The host returns tool calls as `tool_calls` and the
   * model's thinking as `reasoning_content`, which the OpenAI-compatible model reads as reasoning;
   * the body is cut down to what the host reads (`liteRtLmRequestBody`).
   */
  private static async createLiteRtLmModel(
    modelId: string,
    provider?: ProviderObject,
    parameters: Record<string, unknown> = {}
  ): Promise<LanguageModel> {
    const sessionInfo = await ModelFactory.resolveLocalSession(
      'litert-lm',
      modelId,
      provider
    )
    const liveFetch = createHoldingFetch(
      'litert-lm',
      modelId,
      createLiveSessionFetch(
        createEngineErrorFetch(
          createLocalStreamingFetch(httpFetch, parameters, async (body) =>
            liteRtLmRequestBody(body)
          )
        ),
        () =>
          ModelFactory.resolveFreshLocalSession('litert-lm', modelId, provider)
      )
    )

    return new OpenAICompatibleChatLanguageModel(modelId, {
      provider: 'litert-lm',
      headers: () => ({
        Authorization: `Bearer ${sessionInfo.api_key}`,
        Origin: 'tauri://localhost',
      }),
      url: ({ path }) =>
        new URL(`http://127.0.0.1:${sessionInfo.port}/v1${path}`).toString(),
      includeUsage: true,
      fetch: liveFetch,
      metadataExtractor: providerMetadataExtractor,
    })
  }

  /**
   * Create a GenieX model (change `add-geniex-runtime`). The core runs the model in its own host
   * process on a Snapdragon X laptop (the NPU, the GPU or the CPU), whose OpenAI server sits behind
   * the core's session gateway with the session's Bearer key: one more OpenAI-compatible local
   * session, re-resolved on every request because each load gets a new gateway port and key. The
   * host returns tool calls as `tool_calls` and the model's thinking as `reasoning_content`, which
   * the OpenAI-compatible model reads as reasoning; the body is cut down to what the host reads
   * (`geniexRequestBody`).
   */
  private static async createGeniexModel(
    modelId: string,
    provider?: ProviderObject,
    parameters: Record<string, unknown> = {}
  ): Promise<LanguageModel> {
    const sessionInfo = await ModelFactory.resolveLocalSession(
      'geniex',
      modelId,
      provider
    )
    const liveFetch = createHoldingFetch(
      'geniex',
      modelId,
      createLiveSessionFetch(
        createEngineErrorFetch(
          createLocalStreamingFetch(httpFetch, parameters, async (body) =>
            geniexRequestBody(body)
          )
        ),
        () => ModelFactory.resolveFreshLocalSession('geniex', modelId, provider)
      )
    )

    return new OpenAICompatibleChatLanguageModel(modelId, {
      provider: 'geniex',
      headers: () => ({
        Authorization: `Bearer ${sessionInfo.api_key}`,
        Origin: 'tauri://localhost',
      }),
      url: ({ path }) =>
        new URL(`http://127.0.0.1:${sessionInfo.port}/v1${path}`).toString(),
      includeUsage: true,
      fetch: liveFetch,
      metadataExtractor: providerMetadataExtractor,
    })
  }

  private static async createNativeGatewayModel(
    providerName: 'fastflowlm' | 'atomic-engine' | 'strata',
    modelId: string,
    provider?: ProviderObject,
    parameters: Record<string, unknown> = {}
  ): Promise<LanguageModel> {
    const sessionInfo = await ModelFactory.resolveLocalSession(
      providerName,
      modelId,
      provider
    )
    const liveFetch = createHoldingFetch(
      providerName,
      modelId,
      createLiveSessionFetch(
        createEngineErrorFetch(
          createLocalStreamingFetch(httpFetch, parameters, async (body) => body)
        ),
        () =>
          ModelFactory.resolveFreshLocalSession(providerName, modelId, provider)
      )
    )

    return new OpenAICompatibleChatLanguageModel(modelId, {
      provider: providerName,
      headers: () => ({
        Authorization: `Bearer ${sessionInfo.api_key}`,
        Origin: 'tauri://localhost',
      }),
      url: ({ path }) =>
        new URL(`http://127.0.0.1:${sessionInfo.port}/v1${path}`).toString(),
      includeUsage: true,
      fetch: liveFetch,
      metadataExtractor: providerMetadataExtractor,
    })
  }

  /**
   * Whether the model's family has structured output on this engine, as the core reads it off the
   * installed descriptor — the same answer its session gateway refuses `response_format` by.
   * Unknown counts as no: the request then goes without the format rather than being refused.
   */
  private static async managedStructuredOutput(
    engineId: ManagedProviderId,
    modelId: string
  ): Promise<boolean> {
    try {
      const capabilities = await invoke<{ structured_output?: boolean }>(
        'atomic_core_call',
        {
          method: 'GET',
          // Ids contain `/`; the core matches on the rest of the path, unencoded.
          path: `/models/${engineId}/${modelId}/capabilities`,
          body: null,
        }
      )
      return capabilities?.structured_output === true
    } catch (error) {
      console.warn(
        `[ModelFactory] ${engineId} capabilities unavailable; response_format dropped:`,
        error
      )
      return false
    }
  }

  /**
   * Create a Foundation Models model (Apple on-device): the core starts the
   * local Swift server, and the model connects to it over localhost.
   */
  private static async createFoundationModelsModel(
    modelId: string,
    provider?: ProviderObject,
    parameters: Record<string, unknown> = {}
  ): Promise<LanguageModel> {
    const availability = await ModelFactory.getFoundationModelsAvailability()

    if (availability !== 'available') {
      const messages: Record<string, string> = {
        notEligible:
          'Apple Intelligence is not supported on this device. An Apple Silicon Mac (M1 or later) with macOS 26+ is required.',
        appleIntelligenceNotEnabled:
          'Apple Intelligence is not enabled. Please enable it in System Settings > Apple Intelligence & Siri.',
        modelNotReady:
          'The Apple on-device model is still preparing. Please wait and try again shortly.',
        binaryNotFound:
          'The Foundation Models server binary is missing. Please reinstall the app.',
        unavailable:
          'Apple Foundation Models are currently unavailable on this device.',
      }
      throw new Error(messages[availability] ?? messages.unavailable)
    }

    if (provider) {
      try {
        const { useServiceStore } = await import('@/hooks/useServiceHub')
        const serviceHub = useServiceStore.getState().serviceHub

        if (serviceHub) {
          await serviceHub.models().startModel(provider, modelId)
        }
      } catch (error) {
        console.error('Failed to start Foundation Models:', error)
        throw new Error(
          `Failed to start model: ${extractModelErrorMessage(error)}`
        )
      }
    }

    const sessionInfo = await findFoundationModelsSession(modelId)

    if (!sessionInfo) {
      throw new Error(
        'No running Foundation Models session. The server may have failed to start — please check the logs.'
      )
    }

    const baseUrl = `http://127.0.0.1:${sessionInfo.port}`
    const authHeaders = {
      Authorization: `Bearer ${sessionInfo.api_key}`,
      Origin: 'tauri://localhost',
    }

    const customFetch = createHoldingFetch(
      'foundation-models',
      modelId,
      createCustomFetch(httpFetch, parameters)
    )

    const model = new OpenAICompatibleChatLanguageModel(modelId, {
      provider: 'foundation-models',
      headers: () => authHeaders,
      url: ({ path }) => new URL(`${baseUrl}/v1${path}`).toString(),
      fetch: customFetch,
      metadataExtractor: providerMetadataExtractor,
    })

    return wrapLanguageModel({
      model,
      middleware: extractReasoningMiddleware({
        tagName: 'think',
        separator: '\n',
      }),
    })
  }

  /**
   * Create an Anthropic model using the official AI SDK.
   *
   * Requests are routed through the Local API Server proxy which dispatches
   * by model name to the configured Anthropic endpoint + key. The SDK still
   * emits `/messages` and `proxy.rs` handles that route natively.
   */
  private static createAnthropicModel(
    modelId: string,
    provider: ProviderObject,
    parameters: Record<string, unknown> = {}
  ): LanguageModel {
    const headers: Record<string, string> = {}

    if (provider.custom_header) {
      provider.custom_header.forEach((customHeader) => {
        headers[customHeader.header] = customHeader.value
      })
    }

    const { baseURL, apiKey } = getLocalApiServerBaseURL()

    const anthropic = createAnthropic({
      apiKey: apiKey || provider.api_key || 'local',
      baseURL,
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      // Use the IPC-channel streaming fetch because the Local API Server is on
      // localhost and tauri_plugin_http's ReadableStream bridge does not relay
      // SSE chunks from loopback targets.
      fetch: createHoldingFetch(
        provider.provider,
        modelId,
        createLocalStreamingFetch(httpFetch, parameters)
      ),
    })

    return anthropic(modelId)
  }

  /**
   * Create an OpenAI model using the official AI SDK.
   *
   * Requests are routed through the Local API Server proxy; `proxy.rs`
   * dispatches to the real OpenAI endpoint based on the `model` field and
   * the provider config registered via `register_provider_config`.
   */
  private static createOpenAIModel(
    modelId: string,
    provider: ProviderObject,
    parameters: Record<string, unknown> = {}
  ): LanguageModel {
    const headers: Record<string, string> = {}

    if (provider.custom_header) {
      provider.custom_header.forEach((customHeader) => {
        headers[customHeader.header] = customHeader.value
      })
    }

    const { baseURL, apiKey } = getLocalApiServerBaseURL()

    const openai = createOpenAI({
      apiKey: apiKey || provider.api_key || 'local',
      baseURL,
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      // Use the IPC-channel streaming fetch because the Local API Server is on
      // localhost and tauri_plugin_http's ReadableStream bridge does not relay
      // SSE chunks from loopback targets.
      fetch: createHoldingFetch(
        provider.provider,
        modelId,
        createLocalStreamingFetch(httpFetch, parameters)
      ),
    })

    // AI SDK v5 routes `openai(id)` through the new Responses API
    // (`POST /responses`), which the Local API Server proxy does not route.
    // `openai.chat(id)` targets `POST /chat/completions`, which `proxy.rs`
    // dispatches to the real provider via `register_provider_config`.
    return openai.chat(modelId)
  }

  /**
   * Create an XAI (Grok) model using the official AI SDK, routed through the
   * Local API Server proxy.
   */
  private static createXaiModel(
    modelId: string,
    provider: ProviderObject,
    parameters: Record<string, unknown> = {}
  ): LanguageModel {
    const headers: Record<string, string> = {}

    if (provider.custom_header) {
      provider.custom_header.forEach((customHeader) => {
        headers[customHeader.header] = customHeader.value
      })
    }

    const { baseURL, apiKey } = getLocalApiServerBaseURL()

    const xai = createXai({
      apiKey: apiKey || provider.api_key || 'local',
      baseURL,
      headers: Object.keys(headers).length > 0 ? headers : undefined,
      // Use the IPC-channel streaming fetch (see OpenAI factory rationale).
      fetch: createHoldingFetch(
        provider.provider,
        modelId,
        createLocalStreamingFetch(httpFetch, parameters)
      ),
    })

    return xai(modelId)
  }

  /**
   * Create an OpenAI-compatible model for providers that support the OpenAI
   * API format. Routed through the Local API Server proxy.
   */
  private static createOpenAICompatibleModel(
    modelId: string,
    provider: ProviderObject,
    parameters: Record<string, unknown> = {}
  ): LanguageModel {
    const headers: Record<string, string> = {}

    if (provider.custom_header) {
      provider.custom_header.forEach((customHeader) => {
        headers[customHeader.header] = customHeader.value
      })
    }

    const { baseURL, apiKey } = getLocalApiServerBaseURL()

    // Proxy replaces the outbound Authorization header with the registered
    // provider api_key, so only the local-server apiKey matters here (if set).
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`
    } else if (provider.api_key) {
      headers['Authorization'] = `Bearer ${provider.api_key}`
    }

    // Use the IPC-channel streaming fetch (see OpenAI factory rationale).
    const transport =
      provider.provider.toLowerCase() === 'mistral'
        ? createMistralFetch(
            createLocalStreamingFetch(httpFetch, {}),
            parameters
          )
        : createLocalStreamingFetch(httpFetch, parameters)
    const openAICompatible = createOpenAICompatible({
      name: provider.provider,
      baseURL,
      headers,
      includeUsage: true,
      fetch: createHoldingFetch(provider.provider, modelId, transport),
    })

    // Some OpenAI-compatible providers (MiniMax, DeepSeek, Moonshot, NVIDIA
    // NIM, etc.) stream chain-of-thought inline as <think>...</think> inside
    // the assistant text instead of as a separate reasoning field. Without
    // this middleware the tags leak into the rendered message verbatim; with
    // it, the reasoning is split into a dedicated reasoning part. The
    // middleware is a no-op for providers that never emit <think> tags.
    return wrapLanguageModel({
      model: openAICompatible.languageModel(modelId),
      middleware: extractReasoningMiddleware({
        tagName: 'think',
        separator: '\n',
      }),
    })
  }
}
