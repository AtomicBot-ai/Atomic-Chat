import type { UIMessage } from 'ai'
import type { AgentWorkspace } from '@/hooks/useAgentMode'
import { resolveWorkspaceFile } from '../agent-file-links'
import { workspacePathKey } from '../agent-path'

export function completedFileOperation(part: UIMessage['parts'][number]) {
  if (!('state' in part) || part.state !== 'output-available') return
  const tool = /^tool-(?:os\.fs\.)?(read|write|edit|patch)$/.exec(
    part.type
  )?.[1]
  if (!tool) return
  const output = part.output as
    | {
        ok?: boolean
        error?: unknown
        isError?: boolean
        atomicFileChange?: string
      }
    | undefined
  if (output?.ok === false || output?.error || output?.isError) return
  const path = (part.input as { path?: unknown })?.path
  if (typeof path !== 'string') return
  const change = output?.atomicFileChange
  const source =
    tool === 'read'
      ? 'read'
      : tool !== 'write'
        ? 'updated'
        : change === 'created' || change === 'updated'
          ? change
          : 'saved'
  return { path, source } as const
}

type Result = {
  file: NonNullable<ReturnType<typeof resolveWorkspaceFile>>
  source: 'created' | 'updated' | 'saved'
}

// Commentary and questions can split a single run into several display groups.
// A file created and then edited in that run still counts as a new document.
export function resultsByTurn(
  messages: UIMessage[],
  workspace?: AgentWorkspace
) {
  const turns = new Map<number, Result[]>()
  const files = new Map<string, Result>()
  function flush(index: number) {
    if (files.size) turns.set(index, [...files.values()])
    files.clear()
  }
  for (const [index, message] of messages.entries()) {
    if (message.role === 'user') flush(index - 1)
    if (message.role !== 'assistant') continue
    for (const part of message.parts) {
      const op = completedFileOperation(part)
      if (!op || op.source === 'read') continue
      const file = resolveWorkspaceFile(op.path, workspace)
      if (!file) continue
      const key =
        file.rootId + ':' + workspacePathKey(file.rootPath, file.relativePath)
      const prior = files.get(key)
      if (!prior || prior.source === 'saved')
        files.set(key, { file, source: op.source })
    }
  }
  flush(messages.length - 1)
  return turns
}
