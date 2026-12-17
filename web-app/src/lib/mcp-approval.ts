import { useAgentMode } from '@/hooks/useAgentMode'
import { useToolApproval } from '@/hooks/useToolApproval'
import { offeredChatExecToolNames } from '@/lib/chat-exec-tools'

/**
 * New threads capture the composer's mode at Send. Older threads without a
 * recorded mode still follow the global switch for MCP and RAG tools.
 */
export function resolveMcpAutoApprove(threadId: string): boolean {
  const explicit = useAgentMode.getState().approvalModes[threadId]
  if (explicit) return explicit === 'skip'
  return useToolApproval.getState().allowAllMCPPermissions
}

/** Commands and scripts require Auto on the thread itself. */
export function resolveExecAutoApprove(threadId: string): boolean {
  return useAgentMode.getState().approvalModes[threadId] === 'skip'
}

/** The chat pipeline's approval step for one tool call. */
export function approveChatToolCall(
  toolName: string,
  threadId: string,
  input: object
): Promise<boolean> {
  const autoApprove = offeredChatExecToolNames().has(toolName)
    ? resolveExecAutoApprove(threadId)
    : resolveMcpAutoApprove(threadId)
  return autoApprove
    ? Promise.resolve(true)
    : useToolApproval.getState().showApprovalModal(toolName, threadId, input, {
        bypassGlobalAutoApprove: true,
      })
}
