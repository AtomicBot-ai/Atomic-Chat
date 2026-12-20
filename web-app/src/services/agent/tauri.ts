import { invoke } from '@tauri-apps/api/core'
import type {
  AgentWorkspaceEntry,
  AgentWorkspaceFile,
  AgentWorkspaceRequest,
  AgentWorkspaceRoot,
  AgentWorkspaceText,
} from '@/types/agent'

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

export function saveAgentWorkspaceText(
  request: AgentWorkspaceRequest,
  original: string,
  content: string
): Promise<boolean> {
  return invoke<boolean>('agent_workspace_save_text', { request, original, content })
}
