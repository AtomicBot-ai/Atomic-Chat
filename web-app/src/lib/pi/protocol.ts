import { readPromptFiles } from './attachments'
import type { UIMessage } from 'ai'

export type Block = {
  type: string
  text?: string
  thinking?: string
  id?: string
  name?: string
  arguments?: unknown
  mimeType?: string
  data?: string
}
type ToolDetails = {
  atomicFileChange?: 'created' | 'updated'
  atomicExternalFolder?: string
}
export type PiMessage = {
  details?: ToolDetails
  role: string
  timestamp: number
  content: Block[] | string
  toolCallId?: string
  isError?: boolean
  usage?: { totalTokens?: number; output?: number }
  atomicStreamError?: string
  atomicPlanning?: boolean
  atomicContinue?: boolean
  atomicLimits?: { outputLimit?: number; reasoningBudget?: number }
  stopReason?: string
  errorMessage?: string
}
export type Entry = { type: string; id: string; message?: PiMessage }
export type Dialog = {
  id: string
  method: string
  title?: string
  prefill?: string
  placeholder?: string
  options?: string[]
  message?: string
}
export type PiEvent = Partial<Omit<Dialog, 'message'>> & {
  type: string
  message?: string | PiMessage
  modelId?: string
  provider?: string
  contextWindow?: number
  tokens?: number
  usage?: { totalTokens?: number }
  args?: unknown
  toolName?: string
  toolCallId?: string
  isError?: boolean
  result?: { content?: Block[]; details?: ToolDetails }
  partialResult?: { content?: Block[] }
  assistantMessageEvent?: {
    type: string
    id?: string
    toolName?: string
    contentIndex: number
    delta?: string
    content?: string
    toolCall?: Block
  }
  steering?: string[]
  followUp?: string[]
  code?: number
  stderrTail?: string
  name?: string
}

export function piMessageTimestamp(message: UIMessage) {
  const live = (message.metadata as { createdAt?: number } | undefined)
    ?.createdAt
  const saved = (message as UIMessage & { createdAt?: Date }).createdAt
  return live ?? saved?.getTime() ?? Number.POSITIVE_INFINITY
}

export function planDocumentId(threadId: string, message: UIMessage) {
  const timestamp = piMessageTimestamp(message)
  return `plan:${threadId}:${Number.isFinite(timestamp) ? timestamp : message.id}`
}

export type PiInterruption = 'outputLimit' | 'streamInterrupted'
export function piInterruption(message: PiMessage): PiInterruption | undefined {
  if (message.role !== 'assistant') return
  if (message.stopReason === 'length') return 'outputLimit'
  if (
    message.stopReason === 'error' &&
    (message.atomicStreamError ?? message.errorMessage)?.includes(
      'Stream ended without finish_reason'
    )
  )
    return 'streamInterrupted'
}

type Part = UIMessage['parts'][number]

/** An incomplete final snapshot can omit text already delivered by the stream. */
export function keepPiPartial(final: UIMessage, live?: UIMessage): UIMessage {
  if (!live) return final
  const parts = [...final.parts]
  for (const [index, item] of live.parts.entries()) {
    if ((item.type !== 'reasoning' && item.type !== 'text') || !item.text)
      continue
    const saved = parts[index]
    if (
      !saved ||
      (saved.type === item.type && item.text.startsWith(saved.text))
    )
      parts[index] = item
  }
  return { ...final, parts: parts.filter(Boolean) }
}
function part(block: Block): Part | undefined {
  if (block.type === 'text') return { type: 'text', text: block.text ?? '' }
  if (block.type === 'thinking')
    return { type: 'reasoning', text: block.thinking ?? '' }
  if (block.type === 'image' && block.data && block.mimeType)
    return {
      type: 'file',
      mediaType: block.mimeType,
      url: `data:${block.mimeType};base64,${block.data}`,
    }
  if (block.type === 'toolCall' && block.id && block.name)
    return {
      type: `tool-${block.name}`,
      toolCallId: block.id,
      input: block.arguments ?? {},
      state: 'input-available',
    }
}
// Pi expands a skill command into its file contents for the model. Show the
// invocation in the transcript while the original pi session retains the body.
function userSkillText(text: string) {
  const block =
    /^<skill name="([a-z0-9-]+)" location="[^"\n]+">\nReferences are relative to [^\n]+\.\n\n[\s\S]*?\n<\/skill>(?:\n\n|$)/.exec(
      text
    )
  return block
    ? ('/' + block[1] + ' ' + text.slice(block[0].length)).trimEnd()
    : text
}

// Count text parts only. Reasoning and tool parts can change on restore.
export function planMetadata(message: UIMessage) {
  const metadata = message.metadata as
    | { proposedPlan?: boolean; planTextIndex?: number }
    | undefined
  if (message.role !== 'assistant' || !metadata?.proposedPlan) return
  return { proposedPlan: true, planTextIndex: metadata.planTextIndex ?? 0 }
}

/** Only a finalized planning response may supply the executable text. */
export function proposedPlan(message?: UIMessage): string | undefined {
  if (!message) return
  const plan = planMetadata(message)
  if (plan)
    return message.parts.filter((part) => part.type === 'text')[
      plan.planTextIndex
    ]?.text
}

function splitPlan(text: string) {
  // Reject ambiguous or nested proposals, and examples inside Markdown fences.
  if (text.match(/<\/?proposed_plan>/g)?.length !== 2) return
  const block =
    /^ {0,3}<proposed_plan>[ \t]*\r?\n([\s\S]*?)\r?\n {0,3}<\/proposed_plan>[ \t]*$/m.exec(
      text
    )
  const markdown = block?.[1].trim()
  if (!block || !markdown) return
  const before = text.slice(0, block.index).trim()
  let fence: string | undefined
  for (const [, marker, rest] of before.matchAll(
    /^ {0,3}(`{3,}|~{3,})(.*)$/gm
  )) {
    if (!fence) fence = marker
    else if (marker.startsWith(fence) && !rest.trim()) fence = undefined
  }
  if (fence) return
  const after = text.slice(block.index + block[0].length).trim()
  return {
    texts: [before, markdown, after].filter(Boolean),
    planTextIndex: before ? 1 : 0,
  }
}

export function messageToUi(
  message: PiMessage,
  id: string
): UIMessage | undefined {
  if (message.role !== 'user' && message.role !== 'assistant') return
  const parts =
    typeof message.content === 'string'
      ? [{ type: 'text' as const, text: message.content }]
      : (message.content ?? [])
          .map(part)
          .filter((p): p is Part => p !== undefined)
  const question =
    message.role === 'user' && parts.find((p) => p.type === 'text')
  const files = question && readPromptFiles(question.text)
  if (files && question) question.text = files.text
  let planTextIndex: number | undefined
  if (
    message.role === 'assistant' &&
    message.atomicPlanning &&
    message.stopReason === 'stop'
  ) {
    const visible = parts.filter((p) => p.type === 'text')
    const text = visible
      .map((p) => p.text)
      .join('')
      .trim()
    const plan = splitPlan(text)
    if (plan) {
      planTextIndex = plan.planTextIndex
      const first = parts.indexOf(visible[0])
      for (const part of visible.slice(1)) parts.splice(parts.indexOf(part), 1)
      parts.splice(
        first,
        1,
        ...plan.texts.map((text) => ({ type: 'text' as const, text }))
      )
    }
  }
  return {
    id,
    role: message.role,
    parts:
      message.role === 'user'
        ? parts.map((p) =>
            p.type === 'text' ? { ...p, text: userSkillText(p.text) } : p
          )
        : parts,
    metadata: {
      createdAt: message.timestamp,
      ...(files && { piAttachments: files.attachments }),
      ...(planTextIndex !== undefined && { proposedPlan: true, planTextIndex }),
    },
  }
}
function output(
  messages: UIMessage[],
  call: string | undefined,
  content: Block[] | string,
  failed?: boolean,
  partial = false,
  details?: ToolDetails
) {
  return messages.map((message) => {
    const matched = message.parts.findIndex(
      (p) => 'toolCallId' in p && p.toolCallId === call
    )
    if (matched < 0) return message
    const parts = [...message.parts]
    const text =
      typeof content === 'string'
        ? content
        : content.map((block) => block.text ?? '').join('\n')
    parts[matched] = {
      ...parts[matched],
      ...(failed
        ? { state: 'output-error', errorText: text }
        : {
            state: partial ? 'input-available' : 'output-available',
            output: details?.atomicFileChange
              ? { text, atomicFileChange: details.atomicFileChange }
              : text,
          }),
    } as Part
    return { ...message, parts }
  })
}
// Pi records each tool round as a separate assistant message. Combine adjacent
// steps for display, keeping visible replies and user turns as boundaries.
export function groupPiSteps(messages: UIMessage[]): UIMessage[] {
  const result: UIMessage[] = []
  let steps: UIMessage | undefined
  for (const message of messages) {
    // Keep a finished plan's identity and metadata when it follows tool-only steps.
    if (message.role !== 'assistant' || proposedPlan(message)) {
      steps = undefined
      result.push(message)
      continue
    }
    if (!steps && !message.parts.length) {
      steps = { ...message, parts: [] }
      result.push(steps)
    }
    let hasReply = false
    for (const [index, item] of message.parts.entries()) {
      // Question results occupy their own place in both the live and saved transcript.
      if (item.type === 'tool-ask_user') {
        result.push({
          ...message,
          id: 'pi-question-' + item.toolCallId,
          parts: [item],
        })
        steps = undefined
        hasReply = false
        continue
      }
      if (!steps) {
        steps = {
          ...message,
          id: index ? message.id + '-step-' + index : message.id,
          parts: [],
        }
        result.push(steps)
      }
      const visible =
        item.type === 'file' ||
        (item.type === 'text' && Boolean(item.text.trim()))
      if (hasReply && !visible) {
        // A tool call after commentary begins the next activity group.
        steps = { ...message, id: message.id + '-step-' + index, parts: [] }
        result.push(steps)
        hasReply = false
      }
      steps.parts.push(item)
      if (visible) hasReply = true
    }
    if (hasReply) steps = undefined
  }
  return result
}

export function historyFromEntries(entries: Entry[]): UIMessage[] {
  let messages: UIMessage[] = []
  for (const entry of entries) {
    if (entry.type !== 'message' || !entry.message) continue
    const message = messageToUi(entry.message, entry.id)
    if (message) messages.push(message)
    else if (entry.message.role === 'toolResult')
      messages = output(
        messages,
        entry.message.toolCallId,
        entry.message.content,
        entry.message.isError,
        false,
        entry.message.details
      )
  }
  return messages
}
export function reducePiEvent(
  messages: UIMessage[],
  event: PiEvent
): UIMessage[] {
  if (event.type === 'message_start' || event.type === 'message_end') {
    const msg = event.message
    if (!msg || typeof msg === 'string') return messages
    const id = `pi-live-${msg.role}-${msg.timestamp}`
    const next = messageToUi(msg, id)
    if (!next) return messages
    const index = messages.findIndex((m) => m.id === id)
    return index < 0
      ? [...messages, next]
      : messages.map((m, i) =>
          i === index
            ? piInterruption(msg)
              ? keepPiPartial(next, m)
              : next
            : m
        )
  }
  if (
    event.type === 'tool_execution_start' &&
    event.toolCallId &&
    event.toolName
  ) {
    const tool = part({
      type: 'toolCall',
      id: event.toolCallId,
      name: event.toolName,
      arguments: event.args,
    })
    if (!tool) return messages
    const owner = messages.findLastIndex((message) =>
      message.parts.some(
        (p) => 'toolCallId' in p && p.toolCallId === event.toolCallId
      )
    )
    const index =
      owner >= 0 ? owner : messages.findLastIndex((m) => m.role === 'assistant')
    if (index < 0) return messages
    return messages.map((message, i) =>
      i !== index
        ? message
        : {
            ...message,
            parts:
              owner < 0
                ? [...message.parts, tool]
                : message.parts.map((p) =>
                    'toolCallId' in p && p.toolCallId === event.toolCallId
                      ? tool
                      : p
                  ),
          }
    )
  }
  if (
    event.type === 'tool_execution_update' ||
    event.type === 'tool_execution_end'
  ) {
    return output(
      messages,
      event.toolCallId,
      (event.partialResult ?? event.result)?.content ?? [],
      event.isError,
      event.type === 'tool_execution_update',
      event.result?.details
    )
  }
  const delta = event.assistantMessageEvent
  const last = messages.at(-1)
  if (event.type !== 'message_update' || !delta || last?.role !== 'assistant')
    return messages
  const parts = [...last.parts]
  const previous = parts[delta.contentIndex]
  const type = delta.type.split('_')[0]
  if (type === 'text' || type === 'thinking') {
    const text =
      delta.content ??
      (previous && 'text' in previous ? previous.text : '') +
        (delta.delta ?? '')
    parts[delta.contentIndex] = {
      type: type === 'text' ? 'text' : 'reasoning',
      text,
    }
  } else if (delta.type === 'toolcall_start' && delta.id && delta.toolName) {
    parts[delta.contentIndex] = {
      type: `tool-${delta.toolName}`,
      toolCallId: delta.id,
      state: 'input-streaming',
      input: {},
    }
  } else if (delta.toolCall) {
    const tool = part(delta.toolCall)
    if (tool) parts[delta.contentIndex] = tool
  } else return messages
  return [...messages.slice(0, -1), { ...last, parts }]
}
