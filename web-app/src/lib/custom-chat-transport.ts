import { directSchedule, scheduleStream } from './scheduled/direct'
import {
  needsScheduleSkill,
  scheduleSkillName,
  scheduleTool,
} from '../../../src-tauri/src/core/pi_agent/extension/schedule'
import { servedDeepSeek } from '@/lib/atomic-engine-check'
import { isAtomicDeepSeek } from '@/lib/atomic-engine-model-id'
import { useDsparkSelection } from '@/services/drafters'
import {
  atomicDflashProfile,
  modelSamplingParams,
  servedSparkModel,
  shouldSuppressToolsForUpstreamDflash,
} from '@/lib/model-sampling'
export {
  withUpstreamDflashSampling,
  shouldSuppressToolsForUpstreamDflash,
} from '@/lib/model-sampling'
import { useMCPServers } from '@/hooks/useMCPServers'
import { isWebSearchServer } from '@/lib/web-search'
import { type UIMessage } from '@ai-sdk/react'
import {
  convertToModelMessages,
  streamText,
  NoSuchToolError,
  type ChatRequestOptions,
  type ChatTransport,
  type LanguageModel,
  type ModelMessage,
  type UIMessageChunk,
  type Tool,
  type LanguageModelUsage,
  type TextStreamPart,
} from 'ai'
import { repairToolCallArguments } from './repairToolCall'
import { shortenToolHistory } from './tool-history'
import { prepareToolResultImagesForModel } from './toolResultImages'
import {
  ATTACHED_DOCUMENTS_HINT,
  buildToolsRecord,
  splitAnthropicSerialToolUse,
  withGrammarSafeToolSchemas,
} from './custom-chat-transport-helpers'
import type { MCPTool } from '@/types/completion'

/// Hugging Face special-token convention (`<|im_end|>`, `<|eot_id|>`,
/// `<|endoftext|>`, etc.). Some MLX backends — most visibly the DFlash
/// custom `stream_generate` path — leak the EOS marker as plain text in
/// the final delta instead of using it purely as a stop signal. These
/// markers never appear in well-formed assistant output, so we strip
/// them unconditionally before the chunk reaches the UI or the saved
/// message body.
const SPECIAL_TOKEN_REGEX = /<\|[a-zA-Z0-9_]+\|>/g

/// `streamText` transform that scrubs the special-token markers from
/// every `text-delta`. We pass `unknown` for `TOOLS` because the
/// transform doesn't introspect tools.
const stripSpecialTokensTransform = () =>
  new TransformStream<TextStreamPart<never>, TextStreamPart<never>>({
    transform(chunk, controller) {
      if (chunk.type === 'text-delta') {
        const cleaned = chunk.text.replace(SPECIAL_TOKEN_REGEX, '')
        if (cleaned.length === 0) {
          /// Emit a whitespace delta so the UI shows streaming state while
          /// reasoning / special-token-only prefixes are stripped.
          controller.enqueue({ ...chunk, text: ' ' })
          return
        }
        controller.enqueue({ ...chunk, text: cleaned })
        return
      }
      controller.enqueue(chunk)
    },
  })
import { useServiceStore } from '@/hooks/useServiceHub'
import { useToolAvailable } from '@/hooks/useToolAvailable'
import { SYSTEM_SERVER_KEYS } from '@/constants/mcp-connectors'
import {
  ensureSecureEnvironmentsLoaded,
  secureEnvironmentForThread,
} from '@/hooks/useSecureEnvironments'
import type { SecureEnvironment } from '@/services/chat-exec/types'
import { ModelFactory } from './model-factory'
import { useModelProvider } from '@/hooks/useModelProvider'
import { getSamplingParamsForThread } from '@/lib/samplingParams'
import {
  buildReasoningRequestFields,
  canDisableReasoning,
  buildCloudReasoningRequestFields,
  disabledReasoningRequestFields,
  isCloudReasoningProvider,
  reasoningLevelsForModel,
  buildRemoteReasoningRequestFields,
  usesTemplateReasoningKwargs,
} from '@/lib/reasoning-effort'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useThreads } from '@/hooks/useThreads'
import { useAttachments } from '@/hooks/useAttachments'
import { useAppState } from '@/hooks/useAppState'
import { ExtensionManager } from '@/lib/extension'
import { ExtensionTypeEnum, VectorDBExtension } from '@janhq/core'
import { ttftMark } from '@/lib/ttft-timing'
import { settleMcpActivationsBeforeSend } from '@/lib/mcp-activation'
import {
  noteProviderRequestError,
  noteProviderRequestSucceeded,
} from '@/lib/provider-key-check'
import {
  chatExecOutputsForModel,
  chatExecTools,
  isChatExecOffered,
  isChatExecTool,
} from '@/lib/chat-exec-tools'
import { ensureChatExecStatus } from '@/hooks/useChatExecStatus'
import type { ChatExecStatus } from '@/services/chat-exec/types'
import {
  getModelMaxCtxTrain,
  growModelContext,
  readAutoIncreaseCtx,
  readModelCtxLen,
} from '@/lib/context-size'
import {
  DEFAULT_OUTPUT_RESERVE_TOKENS,
  PREFLIGHT_CTX_THRESHOLD,
  estimatePromptTokensHeuristic,
  estimateTokens,
  estimateToolsTokens,
  toOpenAiMessages,
  toOpenAiTools,
} from '@/lib/prompt-size'
import {
  CONTEXT_LENGTH_EXCEEDED,
  OUT_OF_CONTEXT_SIZE,
  isContextLimitError,
} from '@/utils/error'
import { withoutEmptyFailedTurns } from '@/lib/turn-error'
import {
  calibratedMessageEstimate,
  historyTrimBudget,
  planHistoryTrim,
  withoutHistoryBefore,
} from '@/lib/turn-recovery'
import { contextSupport } from '@/lib/context-support'
import {
  COMPACTION_METADATA_KEY,
  appliedCompaction,
  autoCompactionKey,
  boundaryFromKeepFrom,
  claimAutoCompaction,
  compactsHistory,
  hasCompactableHistory,
  indexedOpenAiMessages,
  laterHistoryStart,
  readThreadCompaction,
  threadCompactionFrom,
  withCompactionSummary,
  type IndexedChatMessages,
  type ThreadCompaction,
} from '@/lib/context-compaction'
import { compactContext, measureContext } from '@/lib/core-context'
import {
  CONTEXT_FIT_RATIO,
  decideOverflowAction,
  type ContextMeasureResult,
} from '@/lib/core-context-contract'
import { toast } from 'sonner'
import i18n from '@/i18n/setup'
import { isManagedProvider } from '@/lib/managed-engines'
import { summarizeToolCost } from '@/lib/tool-cost'
import { extractModelErrorMessage } from '@/lib/modelErrorMessage'
import {
  collectSkillNamesFromMessages,
  composeSystemMessage,
  loadChatSkillDetails,
  renderChatSkillsBlock,
} from '@/lib/chat-skill-injection'
import { agentSkillRevision } from '@/lib/agent-skill-revision'
import type { AgentSkillDetail } from '@/services/agent/skills'
import type { ServiceHub } from '@/services'
import { ensureRemoteProviderReady } from '@/utils/ensureRemoteProviderReady'
import {
  isLocalProvider as isLocalProviderName,
  isSubscriptionProvider,
} from '@/utils/registerRemoteProvider'

/// Local inference backends (mlx, llamacpp, llamacpp-upstream, atomic-prism,
/// foundation-models, and every managed engine — `isManagedProvider`) get special handling at the
/// `streamText` boundary:
///   * when tools are also active, the assistant system prompt is not passed
///     as a `system` message — gemma-4 and similar local models reliably
///     auto-emit a chain-of-thought block whenever the rendered prompt
///     contains BOTH a system message and tools, even with
///     `chat_template_kwargs.enable_thinking=false`. To avoid silently losing
///     the user's instructions they are instead folded into the first user
///     message (see foldSystemIntoFirstUserMessage). When no tools are active
///     there is no CoT risk, so the system prompt is sent normally.
/// Tool inclusion is **independent of the reasoning toggle** for all
/// providers: tools are forwarded whenever the tools on/off setting has
/// them enabled and the model supports tool calling.
/// Remote providers (OpenAI, Anthropic, …) are unaffected.
const LOCAL_INFERENCE_PROVIDERS = new Set<string>([
  'mlx',
  'llamacpp',
  'llamacpp-upstream',
  'atomic-prism',
  'foundation-models',
  'foundry-local',
  'litert-lm',
  'geniex',
  'strata',
  'splash',
  'atomic-engine',
])

const isLocalInferenceProvider = (provider: string): boolean =>
  LOCAL_INFERENCE_PROVIDERS.has(provider) || isManagedProvider(provider)

/// Engines that constrain sampling with a GBNF grammar compiled from the tool
/// schemas — the ones that need `withGrammarSafeToolSchemas`. `llamacpp-server`
/// is a self-hosted llama.cpp behind an OpenAI-compatible URL, so it builds the
/// same grammar as the bundled engines and hits the same limits.
const GRAMMAR_CONSTRAINED_PROVIDERS = new Set<string>([
  'llamacpp',
  'llamacpp-upstream',
  'atomic-prism',
  'llamacpp-server',
])

/// Map an audio MIME type to the `format` string expected by the OpenAI-style
/// `input_audio` content part for a local chat-completions endpoint.
function audioMediaTypeToFormat(mediaType: string): string {
  const mt = mediaType.toLowerCase()
  if (mt.includes('mpeg') || mt.includes('mp3')) return 'mp3'
  if (mt.includes('wav') || mt.includes('wave')) return 'wav'
  if (mt.includes('ogg')) return 'ogg'
  if (mt.includes('flac')) return 'flac'
  // Fall back to the subtype (audio/<x> → <x>); the backend rejects unknowns.
  return mt.split('/')[1] ?? 'mp3'
}

/// Pull audio attachments out of the latest user message as `input_audio`
/// payloads. Audio is carried in the UI as a `file` part with an `audio/*`
/// media type, but the `@ai-sdk/openai-compatible` message converter only
/// understands `image/*` file parts and throws `UnsupportedFunctionalityError`
/// on anything else — so audio never travels through the normal message path.
/// Instead we extract it here and inject it into the outgoing local request.
export function extractAudioInputParts(
  messages: UIMessage[]
): Array<{ data: string; format: string }> {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message.role !== 'user') continue
    const parts = Array.isArray(message.parts) ? message.parts : []
    const audio: Array<{ data: string; format: string }> = []
    for (const part of parts as Array<Record<string, unknown>>) {
      if (
        part.type === 'file' &&
        typeof part.mediaType === 'string' &&
        part.mediaType.startsWith('audio/') &&
        typeof part.url === 'string'
      ) {
        const url = part.url as string
        const data = url.includes(',') ? url.slice(url.indexOf(',') + 1) : url
        audio.push({ data, format: audioMediaTypeToFormat(part.mediaType) })
      }
    }
    // Only the most recent user turn can carry freshly attached audio.
    return audio
  }
  return []
}

/// Whether a part may travel to the model as-is.
///
/// `image/*` is the only file part any converter we route to accepts:
/// `@ai-sdk/openai-compatible` (and `@ai-sdk/xai`) throw
/// `UnsupportedFunctionalityError` on everything else, and Anthropic — which
/// does understand `application/pdf` — would receive our `url`, a local
/// filesystem path the SDK cannot resolve, as the document body. Every other
/// attachment kind reaches the model through its own channel: audio as
/// `input_audio` in the outgoing local request (see `extractAudioInputParts`),
/// documents as text folded in by `mapUserInlineAttachments` or retrieved by
/// the RAG tools. So a non-image file part is never information — only a way
/// to break the request.
function isModelSupportedPart(part: unknown): boolean {
  const candidate = part as { type?: unknown; mediaType?: unknown }
  if (candidate.type !== 'file') return true
  return (
    typeof candidate.mediaType === 'string' &&
    candidate.mediaType.startsWith('image/')
  )
}

/// Return a copy of `messages` with every non-image `file` part removed.
/// Untouched messages are preserved by reference.
export function stripUnsupportedFileParts(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) => {
    const parts = Array.isArray(message.parts) ? message.parts : []
    if (parts.every(isModelSupportedPart)) return message
    return {
      ...message,
      parts: parts.filter(isModelSupportedPart),
    } as UIMessage
  })
}

/// Fold the assistant system prompt into the first user message.
///
/// Local backends (gemma-4 et al.) reliably emit a spurious chain-of-thought
/// block when the rendered prompt contains BOTH a `system` message and tools,
/// so we cannot pass `system` alongside tools. Dropping it entirely, however,
/// means the user's assistant instructions are silently ignored whenever an
/// MCP/RAG tool is active. Instead we prepend the instructions to the first
/// user turn — the same position a system prompt occupies once gemma's chat
/// template merges it — so the model still honors them without the CoT trigger.
export function foldSystemIntoFirstUserMessage<
  T extends { role: string; content: unknown },
>(messages: T[], system: string): T[] {
  const idx = messages.findIndex((m) => m.role === 'user')
  if (idx === -1) {
    return [{ role: 'user', content: system } as unknown as T, ...messages]
  }

  const target = messages[idx]
  const content = target.content
  let newContent: unknown
  if (typeof content === 'string') {
    newContent = `${system}\n\n${content}`
  } else if (Array.isArray(content)) {
    newContent = [{ type: 'text', text: `${system}\n\n` }, ...content]
  } else {
    newContent = system
  }

  const copy = [...messages]
  copy[idx] = { ...target, content: newContent } as T
  return copy
}

/**
 * Drop the `tool-*` parts of assistant messages produced by the agent engine
 * (`metadata.agent_run`). Their tool names exist only in the Rust loop and
 * their states include values (`output-denied`) the AI-SDK converters do not
 * accept, so on a mixed-engine thread a fallback turn would otherwise send
 * unknown `tool_use` blocks to the provider. The text and reasoning survive —
 * that is the part of the exchange the next turn needs.
 */
export function stripAgentRunToolParts<T extends UIMessage>(
  messages: T[]
): T[] {
  return messages.map((message) => {
    const metadata = message.metadata as Record<string, unknown> | undefined
    if (!metadata?.agent_run) return message
    const parts = message.parts?.filter(
      (part) => !part.type.startsWith('tool-') && part.type !== 'dynamic-tool'
    )
    if (!parts || parts.length === (message.parts?.length ?? 0)) return message
    return { ...message, parts }
  })
}

export function withUpstreamDflashReasoningOverride(
  providerId: string,
  settings: readonly ProviderSetting[] | undefined,
  override: Record<string, unknown>
): Record<string, unknown> {
  if (!shouldSuppressToolsForUpstreamDflash(providerId, settings)) {
    return override
  }

  const existingTemplateKwargs =
    typeof override.chat_template_kwargs === 'object' &&
    override.chat_template_kwargs !== null &&
    !Array.isArray(override.chat_template_kwargs)
      ? (override.chat_template_kwargs as Record<string, unknown>)
      : {}

  return {
    ...override,
    chat_template_kwargs: {
      ...existingTemplateKwargs,
      enable_thinking: false,
    },
    reasoning_budget_tokens: 0,
  }
}

export type TokenUsageCallback = (
  usage: LanguageModelUsage,
  messageId: string
) => void
export type StreamingTokenSpeedCallback = (
  tokenCount: number,
  elapsedMs: number
) => void

export function resolveTokenSpeed({
  providerId,
  providerReportedSpeed,
  outputTokens,
  durationSec,
}: {
  providerId: string
  providerReportedSpeed: number
  outputTokens: number
  durationSec: number
}): number {
  if (providerReportedSpeed > 0) return providerReportedSpeed

  // The ChatGPT subscription bridge receives Responses API `output_tokens`,
  // which may include hidden reasoning, but it can time only visible text or
  // reasoning-summary deltas. Dividing those unlike values produced impossible
  // rates for short or reasoning-heavy turns. The subscription endpoint does
  // not expose decode timing, so leave TPS unavailable instead of fabricating
  // a wall-clock estimate.
  if (isSubscriptionProvider(providerId)) return 0

  if (durationSec > 0 && outputTokens > 0) {
    return outputTokens / durationSec
  }

  return 0
}

/**
 * The longest answer a local llama.cpp load gives a request that names no
 * `max_tokens`: the core starts llama-server with `--n-predict` 16384
 * (`DEFAULT_N_PREDICT`, atomic-chat-core `runtime/llamacpp/generation-limits.ts`),
 * and the end of the window stops it sooner.
 */
export const LOCAL_ANSWER_CAP_TOKENS = 16_384

/**
 * What mlx-server generates for a request that names no `max_tokens`: mlx-vlm's
 * `DEFAULT_MAX_TOKENS` (or `MLX_VLM_MAX_TOKENS`), which the core does not set.
 */
export const MLX_SERVER_DEFAULT_MAX_TOKENS = 2048

/**
 * The `max_tokens` an MLX request carries when the assistant sets no answer
 * length, or `undefined` to leave mlx-server's own default. Without it every
 * MLX answer stopped at 2048 tokens (#384), where llama.cpp runs to
 * {@link LOCAL_ANSWER_CAP_TOKENS} or the end of the window.
 *
 * mlx-server refuses a request whose prompt plus `max_tokens` does not fit its
 * window before it generates anything (`... but MAX_KV_SIZE is N`), so the cap
 * is the room the window has after the prompt, measured against the same
 * share of the window the pre-flight lets a prompt use: the prompt is an
 * estimate. A cap no larger than the server's default changes nothing and is
 * not sent.
 */
export function mlxAnswerTokenCap({
  windowTokens,
  promptTokens,
}: {
  windowTokens: number | undefined
  promptTokens: number
}): number | undefined {
  if (!windowTokens || windowTokens <= 0) return undefined
  const room =
    Math.floor(windowTokens * PREFLIGHT_CTX_THRESHOLD) -
    Math.max(0, promptTokens)
  const cap = Math.min(LOCAL_ANSWER_CAP_TOKENS, room)
  return cap > MLX_SERVER_DEFAULT_MAX_TOKENS ? cap : undefined
}

/**
 * Whether a prompt carries images or other files, whose token cost is the
 * model's own and which the prompt estimate does not count.
 */
function carriesMediaParts(messages: readonly ModelMessage[]): boolean {
  return messages.some(
    (message) =>
      Array.isArray(message.content) &&
      (message.content as ReadonlyArray<{ type?: unknown }>).some(
        (part) => part.type === 'image' || part.type === 'file'
      )
  )
}

export type OnFinishCallback = (params: {
  message: UIMessage
  isAbort?: boolean
}) => void
export type OnToolCallCallback = (params: {
  toolCall: { toolCallId: string; toolName: string; input: unknown }
}) => void

/**
 * Wraps a UIMessageChunk stream so that when the first `text-start` chunk
 * arrives, a `text-delta` carrying `prefixText` is immediately injected into
 * the same text block. This makes the new message show the partial content
 * right away while continuation tokens stream in after it.
 */
function prependTextDeltaToUIStream(
  stream: ReadableStream<UIMessageChunk>,
  prefixText: string
): ReadableStream<UIMessageChunk> {
  const reader = stream.getReader()
  let prefixEmitted = false
  return new ReadableStream<UIMessageChunk>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          controller.close()
          return
        }
        controller.enqueue(value)
        if (
          !prefixEmitted &&
          (value as { type: string }).type === 'text-start'
        ) {
          prefixEmitted = true
          const id = (value as { type: 'text-start'; id: string }).id
          controller.enqueue({
            type: 'text-delta',
            id,
            delta: prefixText,
          } as UIMessageChunk)
        }
      } catch (error) {
        controller.error(error)
      }
    },
    cancel() {
      reader.cancel()
    },
  })
}

/** A chat request as `streamText` sends it. */
export type AssembledRequest = {
  system: string | undefined
  messages: ModelMessage[]
}

/** What the core measured a request at, and the session it measured it on. */
export type MeasuredContext = ContextMeasureResult & {
  providerId: string
  modelId: string
}

/**
 * How a compaction of a thread's history went: `absent` — the provider is not
 * a local engine or the core has no compaction; `failed` — the summary could
 * not be made; `nothing` — there is no older history to summarize.
 */
export type CompactHistoryOutcome =
  | { ok: true; compaction: ThreadCompaction }
  | { ok: false; reason: 'absent' | 'failed' | 'nothing' }

type PreflightArgs = {
  providerId: string
  modelId: string
  provider: ProviderObject | undefined
  request: AssembledRequest
  tools: Record<string, Tool> | undefined
  maxOutputTokens: number | undefined
  recreateModel: () => Promise<void>
  abortSignal: AbortSignal | undefined
  /** What the request was built from, to build it again from a later message. */
  history: {
    /** The thread's conversation, as shown (failed empty turns left out). */
    conversation: UIMessage[]
    /** The messages the request sends, prepared for the model converter. */
    prepared: UIMessage[]
    /** The system prompt before any summary. */
    baseSystem: string | undefined
    /** The compaction the request applies. */
    compaction: ThreadCompaction | undefined
    assemble: (
      from: UIMessage[],
      compaction: ThreadCompaction | undefined
    ) => AssembledRequest
  }
}

type PreflightResult = {
  window: number | undefined
  request: AssembledRequest
}

export class CustomChatTransport implements ChatTransport<UIMessage> {
  public model: LanguageModel | null = null
  private tools: Record<string, Tool> = {}
  private onTokenUsage?: TokenUsageCallback
  private hasDocuments = false
  private modelSupportsTools = false
  private ragFeatureAvailable = false
  private systemMessage?: string
  private serviceHub: ServiceHub | null
  private threadId?: string
  private continueFromContent: string | null = null
  /**
   * First message the model is sent for this thread ("Shorten history and
   * retry"): older ones stay in the thread and on the page, they are only
   * left out of the request. Lives as long as the thread's chat session.
   */
  private historyStartId: string | undefined
  private toolsCacheKey = ''
  private toolsCacheValid = false
  // Invoked-skill bodies, memoized for the transport's (per-thread) lifetime;
  // null marks a skill that could not be fetched (deleted, or a failed IPC).
  // Usability is NOT cached — see `loadChatSkillDetails`.
  private skillDetailCache = new Map<string, AgentSkillDetail | null>()
  // Skill revision the cache above was filled at. The transport outlives every
  // edit the user makes on the Skills page, so without this an edited SKILL.md
  // only reached the model after an app restart.
  private skillCacheRevision = agentSkillRevision()

  constructor(systemMessage?: string, threadId?: string) {
    this.systemMessage = systemMessage
    this.threadId = threadId
    this.serviceHub = useServiceStore.getState().serviceHub
    // Tools will be loaded when updateRagToolsAvailability is called with model capabilities
  }

  updateSystemMessage(systemMessage: string | undefined) {
    this.systemMessage = systemMessage
  }

  /** Thread this transport is bound to. RAG/project lookups key off it. */
  getThreadId(): string | undefined {
    return this.threadId
  }

  setOnTokenUsage(callback: TokenUsageCallback | undefined) {
    this.onTokenUsage = callback
  }

  /**
   * Update RAG tools availability based on thread metadata and model capabilities
   * @param hasDocuments - Whether the thread has documents attached
   * @param modelSupportsTools - Whether the current model supports tool calling
   * @param ragFeatureAvailable - Whether RAG features are available on the platform
   */
  async updateRagToolsAvailability(
    hasDocuments: boolean,
    modelSupportsTools: boolean,
    ragFeatureAvailable: boolean
  ) {
    this.hasDocuments = hasDocuments
    this.modelSupportsTools = modelSupportsTools
    this.ragFeatureAvailable = ragFeatureAvailable

    // Update tools based on current state
    await this.refreshTools()
  }

  /**
   * Refresh tools based on current state
   * Reloads both RAG and MCP tools and merges them
   * Filters out disabled tools based on thread settings
   * @private
   */
  invalidateToolsCache() {
    this.toolsCacheValid = false
  }

  /**
   * Drop memoized skill bodies so the next send re-reads them from disk.
   * Called automatically when the skill revision moves (any create / import /
   * update / enable / delete), which is what makes an edit visible inside an
   * already-open thread.
   */
  invalidateSkillCache() {
    this.skillDetailCache.clear()
    this.skillCacheRevision = agentSkillRevision()
  }

  private buildToolsCacheKey(
    disabledToolKeys: string[],
    hasDocuments: boolean,
    ragFeatureAvailable: boolean,
    modelSupportsTools: boolean,
    chatExec: ChatExecStatus | null,
    secure: SecureEnvironment | undefined
  ): string {
    const mcp = [...useAppState.getState().mcpToolNames].sort().join(',')
    const rag = [...useAppState.getState().ragToolNames].sort().join(',')
    const muted = [...this.mutedServersForThread()].sort().join(',')
    // The cost report is measured against the selected model's window, so
    // a context change must rebuild it even when the tool set is unchanged.
    const ctxLen = readModelCtxLen(useModelProvider.getState().selectedModel)
    return [
      this.threadId ?? '',
      hasDocuments,
      ragFeatureAvailable,
      modelSupportsTools,
      disabledToolKeys.join(','),
      muted,
      Object.entries(useMCPServers.getState().mcpServers)
        .filter(([key, config]) => isWebSearchServer(key, config))
        .map(([key, config]) => `${key}:${Boolean(config.active)}`)
        .sort()
        .join(','),
      ctxLen ?? '',
      mcp,
      rag,
      // The run_command / run_script descriptions name the shell, the
      // languages and whether a sandbox is in use.
      chatExec ? JSON.stringify(chatExec) : '',
      // A secure environment project changes their descriptions and can
      // switch web search off.
      secure ? JSON.stringify(secure) : '',
    ].join('|')
  }

  /** Connectors the user switched off for this chat (see `useToolAvailable`). */
  private mutedServersForThread(): string[] {
    const store = useToolAvailable.getState()
    return this.threadId
      ? store.getMutedServersForThread(this.threadId)
      : store.getDefaultMutedServers()
  }

  private supportsTools(providerId: string, modelId: string | undefined) {
    const { selectedProvider, selectedModel } = useModelProvider.getState()
    const tools = selectedModel?.capabilities?.includes('tools')
    // A thread can outlive its model. Never borrow its previous tools or
    // those of another provider sharing the same GGUF during a switch.
    if (providerId === 'atomic-engine')
      return selectedProvider === providerId && selectedModel?.id === modelId && tools === true
    return tools ?? this.modelSupportsTools
  }

  async refreshTools(force = false) {
    if (!this.serviceHub) {
      this.tools = {}
      this.toolsCacheValid = false
      return
    }

    const getDisabledToolsForThread =
      useToolAvailable.getState().getDisabledToolsForThread
    const disabledToolKeys = this.threadId
      ? getDisabledToolsForThread(this.threadId)
      : useToolAvailable.getState().getDefaultDisabledTools()

    const { selectedProvider, selectedModel } = useModelProvider.getState()
    const modelSupportsTools = this.supportsTools(selectedProvider, selectedModel?.id)

    let hasDocuments = this.hasDocuments
    let ragFeatureAvailable = this.ragFeatureAvailable

    if (!hasDocuments && this.threadId) {
      const thread = useThreads.getState().threads[this.threadId]
      hasDocuments = Boolean(thread?.metadata?.hasDocuments)
    }
    if (!ragFeatureAvailable) {
      ragFeatureAvailable = Boolean(useAttachments.getState().enabled)
    }

    // Commands and scripts (`run_command` / `run_script`) whenever this
    // machine can run them. The status is probed once per session; useTools
    // starts that early.
    // A secure environment project's chat: its commands reach only the
    // project's folders, and only inside MXC (the backend refuses anything
    // else, so without MXC they are not offered at all).
    await ensureSecureEnvironmentsLoaded()
    const secure = secureEnvironmentForThread(this.threadId)
    const chatExecStatus = modelSupportsTools
      ? await ensureChatExecStatus().then((status) =>
          isChatExecOffered(status) &&
          (!secure || status.sandbox.kind === 'mxc')
            ? status
            : null
        )
      : null

    const cacheKey = this.buildToolsCacheKey(
      disabledToolKeys,
      hasDocuments,
      ragFeatureAvailable,
      modelSupportsTools,
      chatExecStatus,
      secure
    )
    if (!force && this.toolsCacheValid && cacheKey === this.toolsCacheKey) {
      return
    }

    let ragTools: MCPTool[] = []
    let mcpTools: MCPTool[] = []

    if (modelSupportsTools) {
      if (!hasDocuments && this.threadId) {
        const thread = useThreads.getState().threads[this.threadId]
        const hasThreadDocuments = Boolean(thread?.metadata?.hasDocuments)

        const projectId = thread?.metadata?.project?.id
        if (projectId) {
          try {
            const ext = ExtensionManager.getInstance().get<VectorDBExtension>(
              ExtensionTypeEnum.VectorDB
            )
            if (ext?.listAttachmentsForProject) {
              const projectFiles =
                await ext.listAttachmentsForProject(projectId)
              hasDocuments = hasThreadDocuments || projectFiles.length > 0
            }
          } catch (error) {
            console.warn('Failed to check project files:', error)
            hasDocuments = hasThreadDocuments
          }
        } else {
          hasDocuments = hasThreadDocuments
        }
      }

      if (!ragFeatureAvailable) {
        ragFeatureAvailable = Boolean(useAttachments.getState().enabled)
      }

      // Load RAG tools if documents are available
      if (hasDocuments && ragFeatureAvailable) {
        try {
          const availableRagTools = await this.serviceHub.rag().getTools()
          if (Array.isArray(availableRagTools)) {
            ragTools = availableRagTools as MCPTool[]
          }
        } catch (error) {
          console.warn('Failed to load RAG tools:', error)
        }
      }

      // Read MCP tools from the global store (populated once at app
      // startup by useTools and refreshed on MCP_UPDATE events). Avoids a
      // cold ~1.8s round-trip into the MCP service on every new thread's
      // first sendMessages call.
      try {
        const availableMcpTools = useAppState.getState().tools
        if (Array.isArray(availableMcpTools)) {
          mcpTools = availableMcpTools
        }
      } catch (error) {
        console.warn('Failed to load MCP tools:', error)
      }
    }

    // System servers (filesystem, fetch, …) are agent-mode tooling: the
    // agent engine reads them from its own catalog, a chat never sends them.
    const muted = new Set([
      ...this.mutedServersForThread(),
      ...SYSTEM_SERVER_KEYS,
    ])
    const searchConfigs = useMCPServers.getState().mcpServers
    const audibleMcpTools = mcpTools.filter((tool) => {
      if (muted.has(tool.server)) return false
      const config = searchConfigs[tool.server]
      if (secure) {
        // A secure project offers only the servers it lists (they run
        // outside its sandbox; the backend refuses the rest), and with the
        // network off no web search either.
        if (!secure.allowedMcpServers.includes(tool.server)) return false
        if (!secure.network && config && isWebSearchServer(tool.server, config)) {
          return false
        }
      }
      // Turning the globe off takes effect before asynchronous discovery catches up.
      return (
        !config ||
        !isWebSearchServer(tool.server, config) ||
        Boolean(config.active)
      )
    })

    // Built-in tools win a name clash: a call is routed by name.
    const execTools = chatExecStatus
      ? chatExecTools(chatExecStatus, secure)
      : []
    this.tools = buildToolsRecord(
      ragTools,
      [
        ...audibleMcpTools.filter(
          (tool) => !(execTools.length > 0 && isChatExecTool(tool.name))
        ),
        ...execTools,
        ...(IS_TAURI && (IS_WINDOWS || IS_MACOS || IS_LINUX) ? [scheduleTool] : []),
      ],
      disabledToolKeys
    )
    this.toolsCacheKey = cacheKey
    this.toolsCacheValid = true

    // What the tool block costs, per connector, for the plugins menu and the
    // composer hint. Measured on what is actually sent (muted/disabled tools
    // excluded), against the selected model's context window.
    const disabled = new Set(disabledToolKeys)
    const sentTools = audibleMcpTools.filter(
      (tool) => !disabled.has(`${tool.server || 'unknown'}::${tool.name}`)
    )
    useAppState
      .getState()
      .setToolCostReport(
        this.threadId ?? '',
        summarizeToolCost(
          modelSupportsTools ? sentTools : [],
          readModelCtxLen(selectedModel)
        )
      )
  }

  /**
   * Get current tools
   */
  getTools(): Record<string, Tool> {
    return this.tools
  }

  /**
   * Set partial assistant content to send as a prefill on the next request,
   * so the model continues generation from where it left off.
   */
  setContinueFromContent(content: string) {
    this.continueFromContent = content
  }

  /** Leave the messages before `messageId` out of every later request; `undefined` sends them all again. */
  setHistoryStart(messageId: string | undefined) {
    this.historyStartId = messageId
  }

  getHistoryStart(): string | undefined {
    return this.historyStartId
  }

  /** `chat_template_kwargs` of the last created model (reasoning on/off). */
  private lastChatTemplateKwargs: Record<string, unknown> | undefined

  /** Size of the last prepared prompt, for diagnostics / telemetry. */
  lastPromptSize:
    | {
        promptTokens: number
        toolTokens: number
        ctxLen: number
        measured: boolean
      }
    | undefined

  /**
   * What the core measured the last request at (`context/measure`), and the
   * session it was measured on; `undefined` when it did not (an older core, a
   * cloud model). The thread page reads it to decide what an overflow of that
   * request does.
   */
  lastContextMeasure: MeasuredContext | undefined

  /**
   * The compaction made for a thread the thread store does not hold (a
   * temporary chat), so the rest of this session still sends its summary.
   */
  private sessionCompaction: ThreadCompaction | undefined

  /** The compaction stored on this transport's thread. */
  private storedCompaction(): ThreadCompaction | undefined {
    const thread = this.threadId
      ? useThreads.getState().threads[this.threadId]
      : undefined
    return thread
      ? readThreadCompaction(thread.metadata)
      : this.sessionCompaction
  }

  /** Store `compaction` on the thread; it replaces the older one. */
  private persistCompaction(compaction: ThreadCompaction): void {
    const threads = useThreads.getState()
    if (this.threadId && threads.threads[this.threadId]) {
      threads.updateThread(this.threadId, {
        metadata: { [COMPACTION_METADATA_KEY]: compaction },
      })
      return
    }
    this.sessionCompaction = compaction
  }

  /**
   * The messages of a request as they go to the model converter: Anthropic's
   * serial tool use split, inline documents folded in, files other than
   * images taken out (the converters accept `image/*` and nothing else), and
   * for a local engine a tool result's image hoisted into a message of its
   * own. Order matters: `mapUserInlineAttachments` folds document text into
   * the message before the strip runs, and `extractAudioInputParts` reads the
   * untouched messages, so neither loses anything.
   */
  private prepareForModel(
    messages: UIMessage[],
    providerId: string
  ): UIMessage[] {
    const messagesToConvert =
      providerId === 'anthropic'
        ? splitAnthropicSerialToolUse(messages)
        : messages
    let prepared = stripUnsupportedFileParts(
      this.mapUserInlineAttachments(messagesToConvert)
    )
    // Local backends serialize tool results to a `role: "tool"` text message
    // (JSON.stringify), so an image in a tool result (e.g. an MCP screenshot
    // tool) would otherwise be sent as full base64 TEXT and flood the context
    // window — the root cause of ATO-208's MLX 400s. Strip the base64 out of
    // the model payload (placeholder) and, for vision models, re-attach the
    // image as a proper multimodal user message. Cloud providers are left
    // untouched (they have large contexts and handle this differently).
    if (isLocalInferenceProvider(providerId)) {
      const supportsVision =
        useModelProvider
          .getState()
          .selectedModel?.capabilities?.includes('vision') ?? false
      prepared = prepareToolResultImagesForModel(prepared, {
        supportsVision,
      })
    }
    return chatExecOutputsForModel(prepared)
  }

  /**
   * The tools a request offers and the system prompt it carries: the
   * assistant's instructions with the bodies of the skills invoked on the
   * thread (the chat counterpart of the agent's `skill.view` loading, read off
   * the messages so send, regenerate, edit and app-restart replay are
   * uniform) and the attached-documents hint when `retrieve` is offered.
   */
  private async requestFrame(
    messages: UIMessage[],
    providerId: string,
    modelId: string,
    providerSettings: readonly ProviderSetting[] | undefined
  ): Promise<{
    isLocalProvider: boolean
    shouldEnableTools: boolean
    activeTools: Record<string, Tool> | undefined
    systemWithSkills: string | undefined
  }> {
    const isLocalProvider = isLocalInferenceProvider(providerId)

    const hasTools = Object.keys(this.tools).length > 0
    const modelSupportsTools = this.supportsTools(providerId, modelId)
    const suppressToolsForDflash = shouldSuppressToolsForUpstreamDflash(
      providerId,
      providerSettings
    )
    const shouldEnableTools =
      hasTools && modelSupportsTools && !suppressToolsForDflash
    const activeTools = !shouldEnableTools
      ? undefined
      : GRAMMAR_CONSTRAINED_PROVIDERS.has(providerId)
        ? withGrammarSafeToolSchemas(this.tools)
        : this.tools

    const invokedSkillNames = collectSkillNamesFromMessages(messages)
    if (this.skillCacheRevision !== agentSkillRevision()) {
      this.invalidateSkillCache()
    }
    const invoked = await loadChatSkillDetails(
      invokedSkillNames,
      this.skillDetailCache
    )
    let skillsBlock = renderChatSkillsBlock(invoked)
    // Keep implicit guidance out of persistent skill selection and history.
    const lastUser = messages.findLast((message) => message.role === 'user')
    if (
      activeTools?.[scheduleTool.name] &&
      !invokedSkillNames.includes(scheduleSkillName) &&
      lastUser?.parts.some(
        (part) => part.type === 'text' && needsScheduleSkill(part.text)
      )
    ) {
      const [skill] = await loadChatSkillDetails(
        [scheduleSkillName],
        this.skillDetailCache
      )
      if (skill?.reserved && skill.compatible)
        skillsBlock = composeSystemMessage(skillsBlock, skill.body)
    }
    const documentsHint =
      activeTools && 'retrieve' in activeTools
        ? ATTACHED_DOCUMENTS_HINT
        : undefined
    const systemWithSkills = composeSystemMessage(
      composeSystemMessage(this.systemMessage, skillsBlock),
      documentsHint
    )
    return { isLocalProvider, shouldEnableTools, activeTools, systemWithSkills }
  }

  /** `request` as the core measures it for `providerId`'s session; `undefined` when it cannot. */
  private measureRequest(
    providerId: string,
    modelId: string,
    request: AssembledRequest,
    tools: Record<string, Tool> | undefined
  ) {
    const openAiTools = toOpenAiTools(tools)
    return measureContext(providerId, modelId, {
      messages: toOpenAiMessages({
        system: request.system,
        messages: request.messages,
      }),
      ...(openAiTools.length > 0 ? { tools: openAiTools } : {}),
      ...(this.lastChatTemplateKwargs
        ? { chat_template_kwargs: this.lastChatTemplateKwargs }
        : {}),
    })
  }

  /** Keep what the core measured, for the thread page and telemetry. */
  private recordMeasure(args: {
    providerId: string
    modelId: string
    measure: ContextMeasureResult
    windowTokens: number | undefined
    toolTokens: number
  }): void {
    const { measure, windowTokens } = args
    this.lastContextMeasure = {
      ...measure,
      ...(windowTokens !== undefined ? { windowTokens } : {}),
      providerId: args.providerId,
      modelId: args.modelId,
    }
    this.lastPromptSize = {
      promptTokens: measure.promptTokens,
      toolTokens: args.toolTokens,
      ctxLen: windowTokens ?? 0,
      measured: measure.exact,
    }
  }

  /** The overflow a request that does not fit even without its older history fails with. */
  private overflowError(
    promptTokens: number,
    reserve: number,
    windowTokens: number
  ): Error {
    return new Error(
      `${OUT_OF_CONTEXT_SIZE} The prompt uses about ${promptTokens} tokens (including about ${this.lastPromptSize?.toolTokens ?? 0} for tool definitions), with ${reserve} more reserved for the reply. The context window is ${windowTokens} tokens.`
    )
  }

  /**
   * The pre-flight of every local engine. The core measures the request
   * against the window its session serves (`context/measure`), and one that
   * would not fit is handled by the one overflow rule
   * (`decideOverflowAction`): an engine that reloads in seconds and is below
   * its device maximum grows once, straight to that maximum; every other
   * overflow compacts the history (`compactToFit`). An older core measures
   * nothing: the engines that reload then grow the way they always did
   * (`ensureContextFitsLegacy`), and the rest are sent as they are.
   *
   * Throws a context-limit error only when the request does not fit even
   * without its older history. Resolves to the window the request goes out
   * with and the request to send, or `undefined` when the pre-flight did not
   * run to a decision — the request is then sent as it is, and the reactive
   * error path in the thread route remains the safety net.
   */
  private async ensureContextFits(
    args: PreflightArgs
  ): Promise<PreflightResult | undefined> {
    const selectedModel = useModelProvider.getState().selectedModel
    if (!selectedModel || selectedModel.id !== args.modelId) return
    if (!this.serviceHub) return
    const support = contextSupport(args.providerId)

    const measure = await this.measureRequest(
      args.providerId,
      args.modelId,
      args.request,
      args.tools
    )
    if (args.abortSignal?.aborted) return
    if (!measure) {
      this.lastContextMeasure = undefined
      if (!support.canExpand) return
      const window = await this.ensureContextFitsLegacy({
        ...args,
        system: args.request.system,
        messages: args.request.messages,
      })
      return { window, request: args.request }
    }

    const ctxLen = readModelCtxLen(selectedModel)
    // The window the session serves; only an engine the app sizes itself
    // falls back to the model's own setting when the core does not know it.
    const windowTokens =
      measure.windowTokens ?? (support.resize === 'reload' ? ctxLen : undefined)
    // Match Core's quarter-window ceiling for the implicit reserve. A fixed
    // 1024-token reserve would reject even the first turn on a small Muse window.
    const reserve = args.maxOutputTokens ?? (
      args.providerId === 'atomic-engine' && windowTokens && windowTokens > 0
        ? Math.min(DEFAULT_OUTPUT_RESERVE_TOKENS, Math.floor(windowTokens / 4))
        : DEFAULT_OUTPUT_RESERVE_TOKENS
    )
    const toolTokens = estimateToolsTokens(args.tools)
    this.recordMeasure({
      providerId: args.providerId,
      modelId: args.modelId,
      measure,
      windowTokens,
      toolTokens,
    })
    const needed = measure.promptTokens + reserve
    // Core reports the R2 allocation or Maya session limit. Keep the final
    // tenth of its advertised window available to the prompt and reply.
    if (windowTokens && needed <= windowTokens && isAtomicDeepSeek(args.providerId, args.modelId))
      return { window: windowTokens, request: args.request }
    const action = decideOverflowAction({
      resize: measure.resize,
      neededTokens: needed,
      windowTokens,
      maxWindowTokens: measure.maxWindowTokens,
    })
    if (action === 'none' || windowTokens === undefined) {
      return { window: windowTokens, request: args.request }
    }
    console.info(
      `[chat] prompt ${measure.promptTokens} tokens (${measure.exact ? 'measured' : 'estimated'}) + ${reserve} reserved does not fit ${args.providerId} window ${windowTokens}; ${action}`
    )

    let window = windowTokens
    if (
      action === 'expand' &&
      measure.maxWindowTokens !== undefined &&
      readAutoIncreaseCtx(selectedModel)
    ) {
      const grown = await this.expandToMax({
        providerId: args.providerId,
        modelId: args.modelId,
        from: windowTokens,
        to: measure.maxWindowTokens,
        recreateModel: args.recreateModel,
      })
      if (args.abortSignal?.aborted) {
        useAppState.getState().clearContextActivity(this.threadId)
        return
      }
      if (grown !== undefined) {
        window = grown
        this.recordMeasure({
          providerId: args.providerId,
          modelId: args.modelId,
          measure,
          windowTokens: grown,
          toolTokens,
        })
        if (needed <= grown * CONTEXT_FIT_RATIO) {
          return { window: grown, request: args.request }
        }
      }
    }
    return this.compactToFit({
      ...args,
      window,
      promptTokens: measure.promptTokens,
      reserve,
    })
  }

  /**
   * Grow the window once, straight to the device maximum, and re-create the
   * model against the reloaded session. "Adding context" shows from here
   * until the answer's first token; the size it grew to, or `undefined` when
   * it could not grow (compaction takes over then).
   */
  private async expandToMax(args: {
    providerId: string
    modelId: string
    from: number
    to: number
    recreateModel: () => Promise<void>
  }): Promise<number | undefined> {
    const appState = useAppState.getState()
    appState.setContextExpanding({
      threadId: this.threadId,
      from: args.from,
      to: args.to,
    })
    let grown = false
    try {
      const result = await growModelContext({
        providerId: args.providerId,
        modelId: args.modelId,
        serviceHub: this.serviceHub!,
        minCtxLen: args.to,
        capCtxLen: args.to,
      })
      if (!result.ok) {
        console.info(
          `[chat] ${args.providerId}/${args.modelId} did not grow to ${args.to} (${result.reason}); compacting instead`
        )
        return undefined
      }
      appState.setContextExpanding({
        threadId: this.threadId,
        from: result.from,
        to: result.to,
      })
      await args.recreateModel()
      grown = true
      return result.to
    } finally {
      if (!grown) useAppState.getState().clearContextActivity(this.threadId)
    }
  }

  /**
   * Make a request that does not fit its window fit: summarize the oldest
   * turns with the loaded model (once per turn, `claimAutoCompaction`), store
   * the compaction on the thread, rebuild the request from its boundary with
   * the summary and measure it once more. When that is not enough, or the
   * summary could not be made, leave out the oldest whole turns instead
   * (`planHistoryTrim`, as "Shorten history and retry" does) and say so.
   * If the remaining turn still overflows, measure excerpts of its completed
   * tool calls before reporting the limit.
   */
  private async compactToFit(
    args: PreflightArgs & {
      window: number
      promptTokens: number
      reserve: number
    }
  ): Promise<PreflightResult | undefined> {
    const { history } = args
    const fits = (promptTokens: number) =>
      promptTokens + args.reserve <= args.window * CONTEXT_FIT_RATIO
    const threadIds = new Set(history.conversation.map((m) => m.id))
    const threadMessages = (messages: UIMessage[]) =>
      messages.filter((m) => threadIds.has(m.id))
    let sending = false
    try {
      let compaction = history.compaction
      let prepared = history.prepared
      let promptTokens = args.promptTokens
      let compactionFailed = false

      const turnKey = autoCompactionKey(this.threadId, history.conversation)
      if (
        hasCompactableHistory(threadMessages(prepared), []) &&
        claimAutoCompaction(turnKey)
      ) {
        useAppState.getState().setContextCompacting({ threadId: this.threadId })
        const outcome = await this.runCompaction({
          providerId: args.providerId,
          modelId: args.modelId,
          conversation: history.conversation,
          prepared,
          baseSystem: history.baseSystem,
          compaction,
          tools: args.tools,
          reserve: args.reserve,
        })
        if (args.abortSignal?.aborted) return
        if (outcome.ok) {
          compaction = outcome.compaction
          prepared = withoutHistoryBefore(prepared, compaction.upToMessageId)
          const request = history.assemble(prepared, compaction)
          const again = await this.measureRequest(
            args.providerId,
            args.modelId,
            request,
            args.tools
          )
          if (args.abortSignal?.aborted) return
          // A measure that fails now is no reason to drop more: the summary
          // aimed at half the window, and the engine's own overflow error is
          // the safety net.
          if (!again || fits(again.promptTokens)) {
            if (again) {
              this.recordMeasure({
                providerId: args.providerId,
                modelId: args.modelId,
                measure: again,
                windowTokens: args.window,
                toolTokens: estimateToolsTokens(args.tools),
              })
            }
            sending = true
            return { window: args.window, request }
          }
          promptTokens = again.promptTokens
        } else {
          compactionFailed = outcome.reason !== 'nothing'
        }
      }

      // Leave out the oldest whole turns: what "Shorten history and retry"
      // does, for the rest of this chat session.
      const system = withCompactionSummary(history.baseSystem, compaction)
      const fixedTokens =
        estimateToolsTokens(args.tools) + estimateTokens(system ?? '')
      const turns = threadMessages(prepared)
      const plan = planHistoryTrim({
        messages: turns,
        budgetTokens: historyTrimBudget({
          windowTokens: args.window,
          reserveTokens: args.reserve,
          fixedTokens,
        }),
        estimate: calibratedMessageEstimate({
          messages: turns,
          measuredPromptTokens: promptTokens,
          fixedTokens,
        }),
      })
      if (plan) {
        this.historyStartId = plan.keepFromId
        prepared = withoutHistoryBefore(prepared, plan.keepFromId)
      }
      let request = history.assemble(prepared, compaction)
      const measure = async (candidate: AssembledRequest) => {
        const result = await this.measureRequest(
          args.providerId,
          args.modelId,
          candidate,
          args.tools
        )
        if (result) {
          promptTokens = result.promptTokens
          this.recordMeasure({
            providerId: args.providerId,
            modelId: args.modelId,
            measure: result,
            windowTokens: args.window,
            toolTokens: estimateToolsTokens(args.tools),
          })
        }
        return result
      }
      const trimmed = plan ? await measure(request) : undefined
      if (args.abortSignal?.aborted) return
      if (!plan || (trimmed && !fits(trimmed.promptTokens))) {
        // A single user turn can contain several large, already executed tool
        // calls. Keep their outcomes in the request without running them again.
        let fitted = false
        for (const limit of [1024, 128]) {
          const shorter = shortenToolHistory(prepared, limit)
          if (shorter === prepared) continue
          const candidate = history.assemble(shorter, compaction)
          const size = await measure(candidate)
          if (args.abortSignal?.aborted) return
          if (size && fits(size.promptTokens)) {
            request = candidate
            fitted = true
            break
          }
        }
        if (!fitted)
          throw this.overflowError(promptTokens, args.reserve, args.window)
      }
      if (plan && compactionFailed) {
        toast.warning(
          i18n.t('chat:contextCompaction.failedTrimmed', {
            count: plan.droppedMessages,
          }),
          { id: `compaction-failed-${this.threadId ?? ''}` }
        )
      } else if (plan) {
        toast.info(
          i18n.t('chat:turnRecovery.historyShortened', {
            count: plan.droppedMessages,
          }),
          { id: `history-shortened-${this.threadId ?? ''}` }
        )
      }
      sending = true
      return { window: args.window, request }
    } finally {
      if (!sending || args.abortSignal?.aborted) {
        useAppState.getState().clearContextActivity(this.threadId)
      }
    }
  }

  /**
   * Ask the core to summarize the oldest turns of `prepared` (the messages
   * the request sends, in order) with the loaded model, and store the
   * compaction on the thread. The request carries the system prompt with the
   * summary already in it, so a newer summary covers the older one.
   */
  private async runCompaction(args: {
    providerId: string
    modelId: string
    /** The thread's conversation, as shown. */
    conversation: UIMessage[]
    prepared: UIMessage[]
    baseSystem: string | undefined
    compaction: ThreadCompaction | undefined
    tools: Record<string, Tool> | undefined
    reserve: number
  }): Promise<CompactHistoryOutcome> {
    let indexed: IndexedChatMessages
    try {
      indexed = indexedOpenAiMessages({
        system: withCompactionSummary(args.baseSystem, args.compaction),
        groups: args.prepared.map((message) => ({
          id: message.id,
          messages: convertToModelMessages([message]),
        })),
      })
    } catch (error) {
      console.warn('[chat] could not build the compaction request:', error)
      return { ok: false, reason: 'failed' }
    }
    const openAiTools = toOpenAiTools(args.tools)
    const outcome = await compactContext(args.providerId, args.modelId, {
      messages: indexed.messages,
      ...(openAiTools.length > 0 ? { tools: openAiTools } : {}),
      reserveTokens: args.reserve,
    })
    if (!outcome.ok) return { ok: false, reason: outcome.reason }
    const threadIds = new Set(args.conversation.map((m) => m.id))
    const boundaryId = boundaryFromKeepFrom({
      sourceIds: indexed.sourceIds,
      keepFrom: outcome.result.keepFrom,
      messages: args.prepared.filter((m) => threadIds.has(m.id)),
    })
    if (!boundaryId) return { ok: false, reason: 'nothing' }
    const compaction = threadCompactionFrom({
      result: outcome.result,
      boundaryId,
      conversation: args.conversation,
      modelId: args.modelId,
      provider: args.providerId,
    })
    this.persistCompaction(compaction)
    console.info(
      `[chat] compacted ${compaction.summarizedCount} messages of thread ${this.threadId ?? '-'}: ${compaction.tokensBefore} -> ${compaction.tokensAfter} tokens${outcome.result.cached ? ' (cached)' : ''}`
    )
    return { ok: true, compaction }
  }

  /**
   * Compact the history of this transport's thread now, with the selected
   * local model: "Compact history" in the context popover, "Compact and
   * retry" on the error card, and the thread page's recovery after an
   * overflow. `messages` is the conversation the next request sends; it is
   * not changed. The compaction is stored on the thread; resending is the
   * caller's business.
   */
  async compactHistory(args: {
    messages: UIMessage[]
  }): Promise<CompactHistoryOutcome> {
    const { selectedModel, selectedProvider, getProviderByName } =
      useModelProvider.getState()
    const modelId = selectedModel?.id
    const provider = getProviderByName(selectedProvider)
    if (!modelId || !provider || !compactsHistory(selectedProvider)) {
      return { ok: false, reason: 'absent' }
    }
    // Copies: the conversion folds inline documents into the messages it is
    // given, and the thread's own are not this call's to change.
    const conversation = withoutEmptyFailedTurns(args.messages).map(
      (message) => ({ ...message })
    )
    const compaction = appliedCompaction(conversation, this.storedCompaction())
    const starts = [compaction?.upToMessageId, this.historyStartId]
    if (!hasCompactableHistory(conversation, starts)) {
      return { ok: false, reason: 'nothing' }
    }
    await this.refreshTools()
    const prepared = this.prepareForModel(
      stripAgentRunToolParts(
        withoutHistoryBefore(
          conversation,
          laterHistoryStart(conversation, starts)
        )
      ),
      selectedProvider
    )
    const { activeTools, systemWithSkills } = await this.requestFrame(
      conversation,
      selectedProvider,
      modelId,
      provider.settings
    )
    const maxOutputTokens = getSamplingParamsForThread(this.threadId).params
      ?.max_output_tokens as number | undefined
    return this.runCompaction({
      providerId: selectedProvider,
      modelId,
      conversation,
      prepared,
      baseSystem: systemWithSkills,
      compaction,
      tools: activeTools,
      reserve: maxOutputTokens ?? DEFAULT_OUTPUT_RESERVE_TOKENS,
    })
  }

  /**
   * The pre-flight against an older core, which measures nothing: estimate
   * (or, for llama.cpp, measure) the prompt and grow the model's context
   * window once when it would not fit. Returns silently on any failure — the
   * reactive error path in the thread route remains the safety net. Throws a
   * context-limit error when the ladder is already at the model's maximum so
   * the request is not sent into a window it cannot fit. Resolves to the
   * window the request goes out with, or `undefined` when the pre-flight did
   * not run to a decision.
   */
  private async ensureContextFitsLegacy(args: {
    providerId: string
    modelId: string
    provider: ProviderObject | undefined
    system: string | undefined
    messages: ModelMessage[]
    tools: Record<string, Tool> | undefined
    maxOutputTokens: number | undefined
    recreateModel: () => Promise<void>
    abortSignal: AbortSignal | undefined
  }): Promise<number | undefined> {
    const selectedModel = useModelProvider.getState().selectedModel
    if (!selectedModel || selectedModel.id !== args.modelId) return
    if (!readAutoIncreaseCtx(selectedModel)) return
    const ctxLen = readModelCtxLen(selectedModel)
    if (!ctxLen || !this.serviceHub) return

    const heuristic = estimatePromptTokensHeuristic({
      system: args.system,
      messages: args.messages,
      tools: args.tools,
    })
    let promptTokens = heuristic
    let measured = false
    if (
      args.providerId === 'llamacpp' ||
      args.providerId === 'llamacpp-upstream' ||
      args.providerId === 'atomic-prism'
    ) {
      const exact = await ModelFactory.countLocalPromptTokens(
        args.providerId,
        args.modelId,
        args.provider,
        {
          messages: toOpenAiMessages({
            system: args.system,
            messages: args.messages,
          }),
          tools: toOpenAiTools(args.tools),
          ...(this.lastChatTemplateKwargs
            ? { chat_template_kwargs: this.lastChatTemplateKwargs }
            : {}),
        }
      )
      if (exact !== null) {
        promptTokens = exact
        measured = true
      }
    }
    if (args.abortSignal?.aborted) return

    const needed =
      promptTokens + (args.maxOutputTokens ?? DEFAULT_OUTPUT_RESERVE_TOKENS)
    const limit = ctxLen * PREFLIGHT_CTX_THRESHOLD
    this.lastPromptSize = {
      promptTokens,
      toolTokens: estimateToolsTokens(args.tools),
      ctxLen,
      measured,
    }
    if (needed <= limit) return ctxLen

    const minCtxLen = Math.ceil(needed / PREFLIGHT_CTX_THRESHOLD)
    console.info(
      `[chat] prompt ${promptTokens} tokens (${measured ? 'measured' : 'estimated'}) + ${needed - promptTokens} reserved does not fit ctx ${ctxLen}; growing to >= ${minCtxLen}`
    )
    // The thread shows "Adding context" from here until the first token of
    // the answer (`clearContextActivity` in `sendMessages`), the reload and
    // the re-read of the prompt included. Any way out without a grown window
    // takes it down at once.
    const appState = useAppState.getState()
    appState.setContextExpanding({ threadId: this.threadId, from: ctxLen })
    let grown = false
    try {
      const result = await growModelContext({
        providerId: args.providerId,
        modelId: args.modelId,
        serviceHub: this.serviceHub,
        minCtxLen,
      })
      if (!result.ok) {
        if (result.reason === 'at_max') {
          throw new Error(
            `${OUT_OF_CONTEXT_SIZE} The prompt needs about ${needed} tokens (${this.lastPromptSize.toolTokens} of them are tool definitions) but the model's maximum context is ${result.max ?? result.from}. Disable some connectors for this chat or shorten the conversation.`
          )
        }
        if (result.reason === 'fit') {
          throw new Error(
            `${OUT_OF_CONTEXT_SIZE} The prompt needs about ${needed} tokens (${this.lastPromptSize.toolTokens} of them are tool definitions) but the context this device has room for is ${result.from}. Disable some connectors for this chat, shorten the conversation, or turn off "Fit to device memory" in the model settings to set the context by hand.`
          )
        }
        if (
          result.reason === 'insufficient_memory' ||
          result.reason === 'reload_failed'
        ) {
          const why =
            result.reason === 'insufficient_memory'
              ? `a ${result.to ?? minCtxLen}-token context would not fit the free memory`
              : `the model did not load with a ${result.to ?? minCtxLen}-token context`
          throw new Error(
            `${OUT_OF_CONTEXT_SIZE} The prompt needs about ${needed} tokens (${this.lastPromptSize.toolTokens} of them are tool definitions) but the context is ${result.from} and ${why}. Disable some connectors for this chat or shorten the conversation.`
          )
        }
        return ctxLen
      }
      if (args.abortSignal?.aborted) return
      appState.setContextExpanding({
        threadId: this.threadId,
        from: result.from,
        to: result.to,
      })
      await args.recreateModel()
      grown = true
      this.lastPromptSize = { ...this.lastPromptSize, ctxLen: result.to }
      return result.to
    } finally {
      if (!grown || args.abortSignal?.aborted) {
        useAppState.getState().clearContextActivity(this.threadId)
      }
    }
  }

  /**
   * {@link mlxAnswerTokenCap} for this request: the window is the pre-flight's
   * (or the model's `ctx_len` when it did not run), no larger than the model
   * was trained for, since the engine loads no larger. `undefined` leaves
   * mlx-server's default when the window is not known, and when the prompt
   * carries images or audio: the estimate cannot count them, and a cap that
   * overruns the window gets the request refused.
   */
  private async mlxAnswerCap(args: {
    modelId: string
    window: number | undefined
    system: string | undefined
    messages: ModelMessage[]
    tools: Record<string, Tool> | undefined
    sendsAudio: boolean
  }): Promise<number | undefined> {
    if (args.sendsAudio || carriesMediaParts(args.messages)) return undefined
    const selectedModel = useModelProvider.getState().selectedModel
    const configured =
      args.window ??
      (selectedModel?.id === args.modelId
        ? readModelCtxLen(selectedModel)
        : undefined)
    if (!configured) return undefined
    const trainMax = await getModelMaxCtxTrain('mlx', args.modelId)
    return mlxAnswerTokenCap({
      windowTokens:
        trainMax && trainMax > 0 ? Math.min(configured, trainMax) : configured,
      promptTokens: estimatePromptTokensHeuristic({
        system: args.system,
        messages: args.messages,
        tools: args.tools,
      }),
    })
  }

  async sendMessages(
    options: {
      chatId: string
      messages: UIMessage[]
      abortSignal: AbortSignal | undefined
    } & {
      trigger: 'submit-message' | 'regenerate-message'
      messageId: string | undefined
    } & ChatRequestOptions
  ): Promise<ReadableStream<UIMessageChunk>> {
    const requestStartedAt = Date.now()
    ttftMark('gammaStart')
    // A send right after switching on web search would otherwise go out
    // without its tools.
    await settleMcpActivationsBeforeSend(options.abortSignal)
    await this.refreshTools()
    ttftMark('gammaEnd')

    const last = options.messages.at(-1)
    if (
      this.tools[scheduleTool.name] &&
      options.trigger === 'submit-message' &&
      last?.role === 'user' &&
      last.parts.length === 1 &&
      last.parts[0].type === 'text'
    ) {
      const card = await directSchedule(this.threadId ?? options.chatId, last.parts[0].text)
      options.abortSignal?.throwIfAborted()
      if (card) return scheduleStream(card)
    }

    // Capture the effective provider name early so the Anthropic serial
    // tool-use repair later uses the same value that was used to create the
    // model, even if the user switches provider mid-request.
    const modelId = useModelProvider.getState().selectedModel?.id
    const providerId = useModelProvider.getState().selectedProvider
    const effectiveProviderName = providerId
    const provider = useModelProvider.getState().getProviderByName(providerId)
    // Re-creates `this.model` against the provider store's current settings
    // (used after a pre-flight context growth reloads the local session).
    let recreateModel: (() => Promise<void>) | undefined
    // Audio rides outside the model messages (see `audioInputParts` below).
    let sendsAudio = false
    let toolChoice: 'auto' | 'none' = 'auto'
    if (this.serviceHub && modelId && provider) {
      try {
        const updatedProvider = useModelProvider
          .getState()
          .getProviderByName(providerId)

        // Sampling parameters of the assistant this chat is bound to, injected
        // verbatim into local-backend request bodies by ModelFactory. For
        // Gemma 4 QAT, Google's recommended sampler (temp 1.0 / top_p 0.95 /
        // top_k 64) is layered on at request time unless the user has tuned
        // that assistant's sampling — non-destructive, follows the active model.
        const sampling = getSamplingParamsForThread(this.threadId)
        const atomicProfile = atomicDflashProfile(providerId, modelId)
        if (atomicProfile && sampling.params.tool_choice === 'none') toolChoice = 'none'
        const rawSettings = updatedProvider?.settings ?? provider.settings
        const providerSettings =
          providerId === 'llamacpp-upstream' &&
          useDsparkSelection.getState().ids[modelId]
            ? rawSettings?.filter((setting) => setting.key !== 'dflash')
            : rawSettings
        const inferenceParams = modelSamplingParams(
          providerId,
          modelId,
          providerSettings,
          sampling,
          await servedDeepSeek(providerId, modelId)
        )

        // Global "Disable reasoning" setting — best-effort: dispatch the
        // provider-specific flag that skips the thinking phase. Unknown keys
        // are silently ignored by most providers, but we still branch per
        // provider to stay safe with stricter APIs (e.g. Anthropic).
        //
        // The override is kept SEPARATE from `inferenceParams` so local-only
        // fields (top_k, repeat_penalty, …) never leak into cloud-provider
        // request bodies. See ModelFactory for the fetch wiring.
        const { disableReasoning, reasoningBudget } =
          useGeneralSetting.getState()
        const reasoningOverride: Record<string, unknown> = {}
        const reasoningControls =
          useModelProvider.getState().selectedModel?.reasoning
        const allowReasoningDisable = canDisableReasoning(
          effectiveProviderName,
          reasoningControls
        )
        const resolvedReasoningLevels = reasoningLevelsForModel(
          effectiveProviderName,
          reasoningControls
        )
        const firstReasoningLevel = resolvedReasoningLevels[0] ?? 'low'
        const activeReasoningBudget =
          !allowReasoningDisable &&
          (disableReasoning || reasoningBudget === 'off')
            ? firstReasoningLevel
            : reasoningBudget === 'off'
              ? 'low'
              : reasoningBudget
        if (
          allowReasoningDisable &&
          (disableReasoning || reasoningBudget === 'off') &&
          // Muse has no thinking switch. Nano defaults to low if its probe failed.
          !atomicProfile
        ) {
          Object.assign(
            reasoningOverride,
            disabledReasoningRequestFields(effectiveProviderName, modelId, reasoningControls)
          )
        } else if (
          effectiveProviderName === 'llamacpp' ||
          effectiveProviderName === 'llamacpp-upstream' ||
          effectiveProviderName === 'atomic-prism' ||
          effectiveProviderName === 'mlx' ||
          (effectiveProviderName === 'atomic-engine' &&
            reasoningControls?.effortKwarg === 'reasoning_effort') ||
          (effectiveProviderName === 'chatgpt' &&
            reasoningControls?.supportsThinking)
        ) {
          Object.assign(
            reasoningOverride,
            buildReasoningRequestFields(
              activeReasoningBudget,
              effectiveProviderName,
              reasoningControls
            )
          )
        } else if (
          isCloudReasoningProvider(effectiveProviderName) &&
          resolvedReasoningLevels.length > 0
        ) {
          Object.assign(
            reasoningOverride,
            buildCloudReasoningRequestFields(
              activeReasoningBudget,
              effectiveProviderName
            )
          )
        } else if (usesTemplateReasoningKwargs(effectiveProviderName)) {
          // Self-hosted and user-added OpenAI-compatible providers (ATO-527).
          // The "off" path above has always sent these `enable_thinking:
          // false`, and reasoning ships off by default — so a remote llama.cpp
          // server was told to skip thinking on every request, with no control
          // in the composer to say otherwise and no trace to expand. This is
          // that branch's missing other half.
          Object.assign(
            reasoningOverride,
            buildRemoteReasoningRequestFields(activeReasoningBudget)
          )
        }
        const effectiveReasoningOverride: Record<string, unknown> =
          servedSparkModel(providerId, modelId)
            ? {}
            : withUpstreamDflashReasoningOverride(
                providerId,
                providerSettings,
                reasoningOverride
              )
        const hasOverride = Object.keys(effectiveReasoningOverride).length > 0

        // The SDK rejects audio file parts. These local chat endpoints accept
        // the attachment as input_audio after the SDK serializes the message.
        const audioInputParts =
          effectiveProviderName === 'mlx' ||
          effectiveProviderName === 'llamacpp-upstream'
            ? extractAudioInputParts(options.messages)
            : []
        sendsAudio = audioInputParts.length > 0

        ttftMark('deltaStart')
        const effectiveProvider = updatedProvider ?? provider
        if (!isLocalProviderName(effectiveProvider.provider)) {
          await ensureRemoteProviderReady(effectiveProvider, this.serviceHub)
        }
        this.model = await ModelFactory.createModel(
          modelId,
          effectiveProvider,
          inferenceParams ?? {},
          hasOverride ? effectiveReasoningOverride : undefined,
          audioInputParts.length > 0 ? audioInputParts : undefined
        )
        ttftMark('deltaEnd')
        recreateModel = async () => {
          const fresh =
            useModelProvider.getState().getProviderByName(providerId) ??
            effectiveProvider
          this.model = await ModelFactory.createModel(
            modelId,
            fresh,
            inferenceParams ?? {},
            hasOverride ? effectiveReasoningOverride : undefined,
            audioInputParts.length > 0 ? audioInputParts : undefined
          )
        }
        this.lastChatTemplateKwargs =
          effectiveReasoningOverride.chat_template_kwargs as
            | Record<string, unknown>
            | undefined
      } catch (error) {
        console.error('Failed to create model:', error)
        throw new Error(
          `Failed to create model: ${extractModelErrorMessage(error)}`
        )
      }
    } else {
      throw new Error('ServiceHub not initialized or model/provider missing.')
    }

    // Fix for Anthropic serial tool-use (error 400): when an assistant message
    // contains tool parts interleaved with text parts (serial tool calls),
    // split it into separate messages so convertToModelMessages produces the
    // tool_use / tool_result pairing that the Claude API requires
    // (`prepareForModel`).
    // See: https://platform.claude.com/docs/en/agents-and-tools/tool-use/implement-tool-use#parallel-tool-use
    // Mixed-engine hygiene: agent-run tool parts never reach a chat request.
    // A failed turn that produced nothing is kept in the thread only to show
    // why it failed; it is no reply for the model to see. A local engine's
    // chat starts at the thread's compaction (`metadata.compaction`), whose
    // summary rides the system prompt, or later still at the history start
    // of "Shorten history and retry". Turns before it stay in the thread and
    // on the page.
    const conversation = withoutEmptyFailedTurns(options.messages)
    const compaction = compactsHistory(effectiveProviderName)
      ? appliedCompaction(conversation, this.storedCompaction())
      : undefined
    const historyStart = laterHistoryStart(conversation, [
      compaction?.upToMessageId,
      this.historyStartId,
    ])
    const sanitizedMessages = stripAgentRunToolParts(
      withoutHistoryBefore(conversation, historyStart)
    )
    const preparedMessages = this.prepareForModel(
      sanitizedMessages,
      effectiveProviderName
    )
    const baseMessages = convertToModelMessages(preparedMessages)

    // If continuing a truncated response, append the partial assistant content as a
    // prefill so the model resumes from where it left off rather than regenerating.
    const continueContent = this.continueFromContent
    this.continueFromContent = null

    // Local-providers (mlx, llamacpp, llamacpp-upstream, foundation-models):
    // when tools are also active we don't pass a `system` message (gemma-4 and
    // similar local models reliably auto-emit a chain-of-thought block whenever
    // the rendered prompt contains BOTH a system message and tools). Instead of
    // discarding the user's assistant instructions, they are folded into the
    // first user message below so the model still honors them. Without tools
    // there is no CoT risk, so the system prompt is forwarded normally.
    // See LOCAL_INFERENCE_PROVIDERS for rationale. Tool inclusion is
    // independent of the reasoning toggle and governed solely by the tools
    // on/off setting (via refreshTools -> useToolAvailable).
    const {
      isLocalProvider,
      shouldEnableTools,
      activeTools,
      systemWithSkills,
    } = await this.requestFrame(
      options.messages,
      effectiveProviderName,
      modelId,
      provider.settings
    )

    // The request for the history from `from` on: the compaction's summary
    // appended to the system prompt, the continuation's prefill, and the
    // system prompt folded into the first user message when the gemma+tools
    // CoT workaround drops the `system` field, so the instructions still
    // reach the model instead of being silently lost.
    const assemble = (
      from: UIMessage[],
      applied: ThreadCompaction | undefined
    ): AssembledRequest => {
      const base =
        from === preparedMessages ? baseMessages : convertToModelMessages(from)
      const modelMessages = continueContent
        ? [...base, { role: 'assistant' as const, content: continueContent }]
        : base
      // atomic-engine requires a final user turn. Keep this instruction out
      // of thread history, but include it in both context measurement and generation.
      if (continueContent && effectiveProviderName === 'atomic-engine') {
        modelMessages.push({
          role: 'user',
          content:
            'Continue the previous answer exactly where it stopped, in the same language. Do not repeat text or add a preamble.',
        })
      }
      const system = withCompactionSummary(systemWithSkills, applied)
      const dropSystemForTools =
        isLocalProvider && shouldEnableTools && !!system
      return {
        system: dropSystemForTools ? undefined : system,
        messages:
          dropSystemForTools && system
            ? foldSystemIntoFirstUserMessage(modelMessages, system)
            : modelMessages,
      }
    }
    let request = assemble(preparedMessages, compaction)

    // Track stream timing and token count for token speed calculation.
    // We start the clock on the *first generated delta* (text or reasoning),
    // not on the `start` event, so the wall-clock fallback measures decode
    // throughput rather than (TTFT + prefill + decode). Without this, long
    // system prompts and MTP/dflash spin-up artificially deflate the
    // displayed tokens/sec.
    let streamStartTime: number | undefined

    const assistant = getSamplingParamsForThread(this.threadId)
    const maxOutputTokens = assistant.params?.max_output_tokens as number | undefined
    // A ceiling shared across models must not force history compaction or
    // reject a short prompt on a smaller window. Core caps it to free space.
    const atomicLimit = effectiveProviderName === 'atomic-engine'
      ? assistant.atomicEngineMaxOutputTokens
      : undefined

    // Pre-flight (every local engine): measure the rendered prompt — tool
    // schemas included — against the window its session serves, BEFORE the
    // request. Without this a long history or tool catalogue fails with
    // "exceeds the available context size" and the whole prompt is
    // regenerated; with it an engine that reloads in seconds grows once, and
    // any other overflow is compacted, then sent. A cloud model's window is
    // not the app's to manage.
    let preflightWindow: number | undefined
    if (modelId && compactsHistory(effectiveProviderName)) {
      const fitted = await this.ensureContextFits({
        providerId: effectiveProviderName,
        modelId,
        provider,
        request,
        tools: activeTools,
        maxOutputTokens,
        recreateModel,
        abortSignal: options.abortSignal,
        history: {
          conversation,
          prepared: preparedMessages,
          baseSystem: systemWithSkills,
          compaction,
          assemble,
        },
      })
      preflightWindow = fitted?.window
      if (fitted) request = fitted.request
    }

    // An answer length the assistant sets always wins; MLX alone gets one
    // when it sets none, because mlx-server's own default stops every answer
    // at 2048 tokens.
    const requestMaxOutputTokens =
      atomicLimit ??
      maxOutputTokens ??
      (effectiveProviderName === 'mlx' && modelId
        ? await this.mlxAnswerCap({
            modelId,
            window: preflightWindow,
            system: request.system,
            messages: request.messages,
            tools: activeTools,
            sendsAudio,
          })
        : undefined)

    const result = streamText({
      model: this.model,
      messages: request.messages,
      abortSignal: options.abortSignal,
      tools: activeTools,
      toolChoice: shouldEnableTools ? toolChoice : undefined,
      system: request.system,
      maxOutputTokens: requestMaxOutputTokens,
      // Local engines answer a prompt that does not fit with a fast,
      // deterministic error; retrying it (the SDK default for 5xx) only
      // delays the context-growth path. Cloud providers keep the default.
      maxRetries: isLocalProvider ? 0 : undefined,
      experimental_transform: stripSpecialTokensTransform,
      experimental_repairToolCall: async ({ toolCall, error }) => {
        if (NoSuchToolError.isInstance(error)) return null
        const repaired = repairToolCallArguments(toolCall.input)
        if (repaired === null) return null
        return { ...toolCall, input: repaired }
      },
    })

    let tokensPerSecond = 0
    let draftTokensTotal: number | null = null
    let draftTokensAccepted: number | null = null
    // Whether this request failed, so its finish does not count as an answer.
    let requestFailed = false

    // The context work this turn waited on ("Adding context", reading the
    // prompt) ends with the first token of the answer, or with the turn when
    // none comes: a failure or a stop ends the stream without the finish that
    // takes the reading progress back.
    const endContextWork = () =>
      useAppState.getState().clearContextActivity(this.threadId)
    const endReading = () =>
      useAppState.getState().updatePromptProgress(undefined)
    options.abortSignal?.addEventListener(
      'abort',
      () => {
        endContextWork()
        endReading()
      },
      { once: true }
    )

    const uiStream = result.toUIMessageStream({
      messageMetadata: ({ part }) => {
        // Start the wall-clock timer on the first generated delta (text or
        // reasoning), NOT on `start` — the latter fires before prefill, so
        // including it would tank the fallback TPS on long prompts.
        if (
          !streamStartTime &&
          (part.type === 'text-delta' || part.type === 'reasoning-delta')
        ) {
          streamStartTime = Date.now()
          endContextWork()
        }

        if (part.type === 'finish-step') {
          const pm = part.providerMetadata?.providerMetadata as
            | Record<string, unknown>
            | undefined
          tokensPerSecond = (pm?.tokensPerSecond as number) || 0
          draftTokensTotal = (pm?.draftTokensTotal as number) ?? null
          draftTokensAccepted = (pm?.draftTokensAccepted as number) ?? null
        }

        // Add usage and token speed to metadata on finish
        if (part.type === 'finish') {
          const finishPart = part as {
            type: 'finish'
            totalUsage: LanguageModelUsage
            finishReason: string
          }
          const usage = finishPart.totalUsage
          const durationMs = streamStartTime ? Date.now() - streamStartTime : 0
          const durationSec = durationMs / 1000

          // Use provider's outputTokens, or llama.cpp completionTokens, or fall back to text delta count
          const outputTokens = usage?.outputTokens ?? 0
          const inputTokens = usage?.inputTokens

          // Prefer the provider-reported decode TPS (mlx-vlm `generation_tps`
          // or llama.cpp / dflash `predicted_per_second`). Fall back to a
          // wall-clock estimate measured from the first delta — but only if
          // the timer ever started AND we actually produced tokens (e.g. a
          // pure tool-call response yields 0 tokens and no delta, so the
          // fallback would otherwise divide by zero).
          const tokenSpeed = resolveTokenSpeed({
            providerId,
            providerReportedSpeed: tokensPerSecond,
            outputTokens,
            durationSec: streamStartTime === undefined ? 0 : durationSec,
          })

          return {
            finishReason: finishPart.finishReason,
            activityDurationMs: Math.max(0, Date.now() - requestStartedAt),
            // Provider-agnostic time to first token: `streamStartTime` is the
            // first generated delta, set above. The α→θ stage breakdown in
            // `ttft-timing` only spans the Tauri/proxy path, so this is the
            // value that is comparable across local and cloud providers.
            ttftMs: streamStartTime
              ? Math.max(0, streamStartTime - requestStartedAt)
              : null,
            // The model/provider a message was produced by was previously not
            // recorded anywhere, so a finished turn could not be attributed.
            modelId,
            providerId,
            usage: {
              inputTokens: inputTokens,
              outputTokens: outputTokens,
              totalTokens:
                usage?.totalTokens ?? (inputTokens ?? 0) + outputTokens,
            },
            ...(tokenSpeed > 0
              ? {
                  tokenSpeed: {
                    tokenSpeed: Math.round(tokenSpeed * 10) / 10, // Round to 1 decimal
                    tokenCount: outputTokens,
                    durationMs,
                    ...(draftTokensTotal != null && draftTokensTotal > 0
                      ? {
                          draftTokensTotal,
                          draftTokensAccepted: draftTokensAccepted ?? 0,
                        }
                      : {}),
                  },
                }
              : {}),
          }
        }

        return undefined
      },
      onError: (error) => {
        // A provider that says its key is invalid stops reading as "Connected".
        requestFailed = true
        noteProviderRequestError(provider, error)
        endContextWork()
        endReading()
        const errorMessage =
          error == null
            ? 'Unknown error'
            : typeof error === 'string'
              ? error
              : error instanceof Error
                ? error.message
                : JSON.stringify(error)

        // Only the text reaches the chat. An overflow the provider marked by
        // its OpenAI `code` alone keeps the code in it, so the thread still
        // reads it as one.
        if (isContextLimitError(error) && !isContextLimitError(errorMessage)) {
          return `${errorMessage} [${CONTEXT_LENGTH_EXCEEDED}]`
        }
        return errorMessage
      },
      onFinish: ({ responseMessage, isAborted, finishReason }) => {
        endContextWork()
        if (isAborted) endReading()
        // The provider answered in full, so its key works: drop a stale
        // "Key rejected" or "not verified".
        if (!requestFailed && !isAborted && finishReason !== 'error') {
          noteProviderRequestSucceeded(provider)
        }
        // Call the token usage callback with usage data when stream completes
        if (responseMessage) {
          const metadata = responseMessage.metadata as
            | Record<string, unknown>
            | undefined
          const usage = metadata?.usage as LanguageModelUsage | undefined
          if (usage) {
            this.onTokenUsage?.(usage, responseMessage.id)
          }
        }
      },
    })

    // When continuing a truncated response, inject the partial content as the
    // very first text-delta so the new message immediately shows it and the
    // user sees a seamless continuation rather than an empty box.
    const finalStream = continueContent
      ? prependTextDeltaToUIStream(uiStream, continueContent)
      : uiStream

    return finalStream
  }

  async reconnectToStream(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _options: {
      chatId: string
    } & ChatRequestOptions
  ): Promise<ReadableStream<UIMessageChunk> | null> {
    // This function normally handles reconnecting to a stream on the backend, e.g. /api/chat
    // Since this project has no backend, we can't reconnect to a stream, so this is intentionally no-op.
    return null
  }

  /**
   *  Map user messages to include inline attachments in the message parts
   * @param messages
   * @returns
   */
  mapUserInlineAttachments(messages: UIMessage[]): UIMessage[] {
    return messages.map((message) => {
      if (message.role === 'user') {
        const metadata = message.metadata as
          | {
              inline_file_contents?: Array<{ name?: string; content?: string }>
            }
          | undefined
        const inlineFileContents = Array.isArray(metadata?.inline_file_contents)
          ? metadata.inline_file_contents.filter((f) => f?.content)
          : []
        // Tool messages have content as array of ToolResultPart
        if (inlineFileContents.length > 0) {
          if (message.parts.length > 0) {
            const inlineBlock = inlineFileContents
              .map((f) => `File: ${f.name || 'attachment'}\n${f.content ?? ''}`)
              .join('\n\n')
            const lastTextIdx = message.parts.reduce(
              (acc, part, index) => (part.type === 'text' ? index : acc),
              -1
            )
            if (lastTextIdx >= 0) {
              const parts = [...message.parts]
              const part = parts[lastTextIdx]
              if (part.type === 'text') {
                const base = part.text ?? ''
                parts[lastTextIdx] = {
                  type: 'text' as const,
                  text: base ? `${base}\n\n${inlineBlock}` : inlineBlock,
                }
              }
              message.parts = parts
            } else {
              message.parts = [
                ...message.parts,
                { type: 'text' as const, text: inlineBlock },
              ]
            }
          }
        }
      }

      return message
    })
  }
}
