import {
  beginChatTurn,
  captureChatRequest,
  captureChatResponse,
  lengthBucket,
  type ChatOutcome,
} from '@/lib/chat-telemetry'
import { captureHandledError } from '@/lib/sentry'
import { classifyChatFailure, normalizeModelId } from '@/lib/telemetry'
import { queuedCapture } from '@/lib/telemetry-queue'
import type { PiEvent, PiMessage } from './protocol'
import type { Delivery } from './queue'

const mode = {
  source: 'agent',
  engine: 'agent-ipc',
  is_agent_mode: true,
} as const

export function capturePiMessage(
  id: string,
  delivery: Delivery | 'prompt',
  text: string,
  images: number
) {
  queuedCapture('atomic_agent_message_sent', {
    ...mode,
    thread_id: id,
    delivery_mode: delivery,
    prompt_len_bucket: lengthBucket(text.length),
    attachment_count: images,
    has_attachments: images > 0,
    used_skill: /^\/skill:/.test(text),
  })
}

export function capturePiFailure(
  stage: 'task_creation' | 'preparation' | 'submission',
  error: unknown,
  threadId?: string
) {
  queuedCapture('atomic_agent_send_failed', {
    ...mode,
    failure_stage: stage,
    error_kind: classifyChatFailure(error),
    thread_id: threadId ?? null,
  })
}

export function capturePiStreamInterruption(
  message: PiMessage,
  model?: ThreadModel
) {
  // Imported IDs can be full filesystem paths. Report only ordinary model identifiers.
  const id = normalizeModelId(model?.id)
  const slug = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)?$/
  captureHandledError(
    'Agent stream ended without finish_reason',
    'warning',
    {
      feature: 'pi_stream',
      provider: model && slug.test(model.provider) ? model.provider : undefined,
      model_id: id && slug.test(id) ? id : undefined,
      finish_reason: 'missing',
    },
    {
      max_output_tokens: message.atomicLimits?.outputLimit,
      reasoning_budget_tokens: message.atomicLimits?.reasoningBudget,
      output_tokens: message.usage?.output || undefined,
    }
  )
}

type Run = {
  turnId: string
  started: number
  model?: ThreadModel
  firstOutput?: number
  outcome?: ChatOutcome
  failureKind?: ReturnType<typeof classifyChatFailure>
  steps: number
  tokens?: number
  tools: number
  toolErrors: number
  toolKinds: Set<string>
  retries: number
  compactions: number
  hasReasoning: boolean
  replyLength: number
}

const active = new Map<string, Run>()
const builtinTools = new Set([
  'read',
  'write',
  'edit',
  'bash',
  'powershell',
  'grep',
  'find',
  'ls',
])

function assistantOutcome(message: PiMessage): ChatOutcome | undefined {
  if (message.stopReason === 'aborted') return 'aborted'
  if (message.stopReason === 'error' || message.errorMessage) return 'error'
  if (message.stopReason === 'length') return 'truncated_stopped'
  if (message.stopReason === 'stop') return 'success'
}

export function finishPiRun(id: string, override?: ChatOutcome) {
  const run = active.get(id)
  if (!run) return
  active.delete(id)
  const outcome = override ?? run.outcome ?? 'unobserved'
  captureChatResponse({
    ...mode,
    thread_id: id,
    turn_id: run.turnId,
    model_id: run.model?.id,
    provider: run.model?.provider,
    outcome,
    classified_error_kind: outcome === 'error' ? run.failureKind : undefined,
    total_duration_ms: Math.max(0, Date.now() - run.started),
    ttft_ms:
      run.firstOutput === undefined
        ? null
        : Math.max(0, run.firstOutput - run.started),
    response_len_bucket: lengthBucket(run.replyLength),
    has_reasoning: run.hasReasoning,
    assistant_step_count: run.steps,
    tokens_total: run.tokens,
    tool_call_count: run.tools,
    tool_names: [...run.toolKinds].sort(),
    tool_error_count: run.toolErrors,
    auto_retry_count: run.retries,
    compaction_count: run.compactions,
  })
}

// Called only for live events from the current IPC generation. Reading saved
// messages or reattaching to a running agent must never invent a new request.
export function observePiEvent(
  id: string,
  event: PiEvent,
  model?: ThreadModel,
  pending?: { text: string; files?: readonly unknown[] }
) {
  if (event.type === 'agent_start' && !active.has(id)) {
    const turnId = beginChatTurn(id)
    active.set(id, {
      turnId,
      model,
      started: Date.now(),
      steps: 0,
      tools: 0,
      toolErrors: 0,
      toolKinds: new Set(),
      retries: 0,
      compactions: 0,
      hasReasoning: false,
      replyLength: 0,
    })
    captureChatRequest({
      ...mode,
      thread_id: id,
      turn_id: turnId,
      attachment_count: pending ? (pending.files?.length ?? 0) : undefined,
      prompt_len_bucket: pending
        ? lengthBucket(pending.text.length)
        : undefined,
      model_id: model?.id,
      provider: model?.provider,
    })
    return
  }
  const run = active.get(id)
  if (!run) return
  const msg = event.message
  switch (event.type) {
    case 'message_update': {
      const delta = event.assistantMessageEvent
      if (
        delta?.delta &&
        (delta.type === 'text_delta' || delta.type === 'thinking_delta')
      ) {
        run.firstOutput ??= Date.now()
        if (delta.type === 'thinking_delta') run.hasReasoning = true
      }
      break
    }
    case 'message_end':
      if (!msg || typeof msg === 'string' || msg.role !== 'assistant') break
      run.steps++
      run.outcome = assistantOutcome(msg)
      run.failureKind =
        run.outcome === 'error'
          ? classifyChatFailure(msg.errorMessage, run.model?.provider)
          : undefined
      if (typeof msg.usage?.totalTokens === 'number')
        run.tokens = (run.tokens ?? 0) + msg.usage.totalTokens
      if (typeof msg.content === 'string') run.replyLength += msg.content.length
      else
        for (const block of msg.content ?? []) {
          if (block.type === 'text') run.replyLength += block.text?.length ?? 0
          if (block.type === 'thinking') run.hasReasoning = true
        }
      break
    case 'tool_execution_end':
      run.tools++
      if (event.isError) run.toolErrors++
      run.toolKinds.add(
        event.toolName && builtinTools.has(event.toolName)
          ? event.toolName
          : 'other'
      )
      break
    case 'auto_retry_start':
      run.retries++
      break
    case 'compaction_start':
      run.compactions++
      break
    case 'agent_settled':
      finishPiRun(id)
      break
    case 'exit':
      finishPiRun(id, 'error')
      break
  }
}
