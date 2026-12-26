import type { UIMessage } from 'ai'
import { proposedPlan } from '@/lib/pi/protocol'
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
