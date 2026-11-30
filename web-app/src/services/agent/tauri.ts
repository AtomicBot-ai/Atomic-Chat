import { Channel, invoke } from '@tauri-apps/api/core'
import type {
  AgentApprovalDecision,
  AgentFolderAccessDecision,
  AgentEvent,
  AgentReseedMessage,
  AgentTurnRequest,
  AgentWorkspaceEntry,
  AgentWorkspaceFile,
  AgentWorkspaceRequest,
  AgentWorkspaceRoot,
  AgentWorkspaceText,
} from '@/types/agent'

export type AgentEventHandler = (event: AgentEvent) => void

export function runAgentTurn(
  request: AgentTurnRequest,
  onEvent: AgentEventHandler
): Promise<void> {
  const channel = new Channel<AgentEvent>()
  channel.onmessage = onEvent
  return invoke<void>('agent_run_turn', { request, onEvent: channel })
}

export function cancelAgentTurn(runId: string): Promise<void> {
  return invoke<void>('agent_cancel_turn', { runId })
}

/**
 * Re-seed the durable agent transcript from the authoritative frontend
 * message list — after edit/delete/regenerate, or lazily when the thread has
 * turns the agent engine never saw (legacy chat history, fallback turns).
 * Cancel or await any active run first.
 */
export function reseedAgentSession(
  sessionId: string,
  messages: AgentReseedMessage[]
): Promise<void> {
  return invoke<void>('agent_session_reseed', { sessionId, messages })
}

/**
 * Kill every process the agent started with `os.proc.spawn` for this session.
 *
 * Not called on turn cancellation on purpose: a dev server the agent started
 * should outlive the turn that started it. It should not outlive the thread.
 */
export function killAgentSessionProcs(sessionId: string): Promise<number> {
  return invoke<number>('agent_kill_session_procs', { sessionId })
}

export function resolveAgentApproval(
  decision: AgentApprovalDecision
): Promise<void> {
  return invoke<void>('agent_resolve_approval', { decision })
}

export function resolveAgentFolderAccess(
  decision: AgentFolderAccessDecision
): Promise<void> {
  return invoke<void>('agent_resolve_folder_access', { decision })
}

export function resolveAgentWorkspaceRoot(
  path?: string,
  threadId?: string
): Promise<AgentWorkspaceRoot> {
  return invoke<AgentWorkspaceRoot>('agent_workspace_root', {
    request: { path, threadId },
  })
}

export function listAgentWorkspace(
  request: AgentWorkspaceRequest
): Promise<AgentWorkspaceEntry[]> {
  return invoke<AgentWorkspaceEntry[]>('agent_workspace_list', { request })
}

export function statAgentWorkspaceFile(
  request: AgentWorkspaceRequest
): Promise<AgentWorkspaceFile> {
  return invoke<AgentWorkspaceFile>('agent_workspace_stat', { request })
}

export function resolveAgentWorkspacePath(
  request: AgentWorkspaceRequest
): Promise<string> {
  return invoke<string>('agent_workspace_resolve_path', { request })
}

export function readAgentWorkspaceText(
  request: AgentWorkspaceRequest
): Promise<AgentWorkspaceText> {
  return invoke<AgentWorkspaceText>('agent_workspace_read_text', { request })
}

export function isStaleAgentApprovalError(error: unknown): boolean {
  const message = String(error).toLowerCase()
  return (
    message.includes('approval') &&
    (message.includes('is not pending') ||
      message.includes('is no longer active'))
  )
}

export function isStaleAgentFolderAccessError(error: unknown): boolean {
  const message = String(error).toLowerCase()
  return (
    message.includes('folder access') &&
    (message.includes('is not pending') ||
      message.includes('is no longer active'))
  )
}
