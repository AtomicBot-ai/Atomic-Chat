export type AgentToolStatus = 'ok' | 'error' | 'denied' | 'cancelled'

export type AgentLoopLevel = 'warn' | 'critical' | 'breaker'

export type AgentLoopDetector = 'generic_repeat' | 'no_progress' | 'wandering'

export type AgentTurnFinishReason =
  | 'reply'
  | 'finish'
  | 'max_steps'
  | 'cancelled'
  | 'failed'

export type AgentWorkspaceRequest = {
  workingDir?: string
  rootId?: string
  rootPath?: string
  relativePath?: string
  path?: string
  maxBytes?: number
}

export type AgentWorkspaceRoot = {
  rootId: string
  path: string
  name: string
}

export type AgentWorkspaceEntry = {
  name: string
  path: string
  kind: 'directory' | 'file' | 'unknown'
  size?: number
  modifiedMs?: number
}

export type AgentWorkspaceFile = {
  path: string
  absolutePath: string
  size: number
  modifiedMs?: number
  extension: string
}

export type AgentWorkspaceText = {
  path: string
  content: string
  truncated: boolean
}

export type AgentApprovalResolution = 'deny' | 'allow_once' | 'always_allow'

export type AgentApprovalResource = {
  kind: string
  value: string
  operation: string
}

export type AgentApprovalRequestEvent = {
  type: 'approval_requested'
  run_id: string
  approval_id: string
  tool: string
  reason: string
  preview: unknown
  affected_resources: AgentApprovalResource[]
  can_remember: boolean
}

export type AgentRunStatus =
  | 'idle'
  | 'running'
  | 'awaiting_approval'
  | 'awaiting_folder_access'
  | 'finished'
  | 'failed'
  | 'cancelled'

export type AgentRunLoopTrace = {
  level: AgentLoopLevel
  detector: AgentLoopDetector
  message: string
}

export type AgentRunError = {
  category: string
  message: string
}

export type AgentRunSummary = {
  run_id: string
  status: AgentRunStatus
  finish_reason?: AgentTurnFinishReason
  step_count?: number
  duration_ms?: number
  tools: Array<{
    tool: string
    status?: AgentToolStatus
    batch_index: number
    batch_size: number
  }>
  loops: AgentRunLoopTrace[]
  error?: AgentRunError
}
