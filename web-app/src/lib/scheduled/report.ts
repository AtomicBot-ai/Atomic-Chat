import type { UIMessage } from 'ai'
import { piMessageTimestamp, proposedPlan } from '@/lib/pi/protocol'
import { agentTextExtensions } from '@/lib/pi/attachments'
import { completedFileOperation } from '@/lib/pi/file-results'
import type { Report } from './store'

function visibleText(message?: UIMessage) {
  return (
    message?.parts
      ?.filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('\n')
      .trim() ?? ''
  )
}

// Only archive output from this turn. Never open paths mentioned in model
// prose or resolve a file against a workspace that may already have changed.
export function captureReport(messages: UIMessage[]): Report | undefined {
  const last = messages.at(-1)
  if (last?.role !== 'assistant' || proposedPlan(last)) return
  const text = visibleText(last)
  const files = new Map<string, string>()
  const start = messages.findLastIndex((message) => message.role === 'user')
  for (const message of messages.slice(start + 1)) {
    for (const part of message.parts ?? []) {
      if (part.type === 'tool-schedule_task') return
      const operation = completedFileOperation(part)
      if (!operation || operation.source === 'read' || !('input' in part))
        continue
      const { path } = operation
      if (
        !agentTextExtensions.includes(
          path.split('.').at(-1)?.toLowerCase() ?? ''
        )
      )
        continue
      const content = (part.input as { content?: unknown }).content
      // An incremental edit invalidates an earlier full write.
      files.delete(path)
      if (part.type.endsWith('write') && typeof content === 'string')
        files.set(path, content)
    }
  }
  if (!text && !files.size) return
  return {
    text,
    files: Array.from(files, ([name, content]) => ({ name, content })),
  }
}

export function scheduleSource(messages: UIMessage[], executeLabels: string[]) {
  const index = messages.findLastIndex((message) => message.role === 'user')
  if (index < 0) return
  const report = captureReport(messages)
  if (!report) return
  const instruction = visibleText(messages[index])
  // Use the submitted revision, including edits made in the plan preview.
  const [label, ...body] = instruction.split('\n\n')
  const approvedPlan =
    proposedPlan(messages[index - 1]) && executeLabels.includes(label)
      ? body.join('\n\n').trim() || undefined
      : undefined
  const prompt = approvedPlan
    ? visibleText(
        messages.slice(0, index - 1).findLast((m) => m.role === 'user')
      )
    : instruction
  if (!prompt) return
  const at = piMessageTimestamp(messages.at(-1)!)
  return {
    prompt,
    approvedPlan,
    report,
    completed: Number.isFinite(at) ? at : Date.now(),
  }
}
