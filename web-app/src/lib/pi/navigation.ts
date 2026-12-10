import { useAgentMode } from '@/hooks/useAgentMode'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const AGENT_HOME_DRAFT = 'pi-agent-home'
export const taskDraftKey = (projectId?: string) =>
  projectId ? 'pi-agent-project:' + projectId : AGENT_HOME_DRAFT
export type ChatMode = 'chat' | 'agent'
type Memory = {
  mode: ChatMode
  threadId?: string
  select: (mode: ChatMode, threadId?: string) => void
}
export const useChatMode = create<Memory>()(
  persist(
    (set) => ({
      mode: 'chat',
      select: (mode, threadId) =>
        set((state) =>
          state.mode === mode && state.threadId === threadId
            ? state
            : { mode, threadId }
        ),
    }),
    { name: 'atomic-chat-mode' }
  )
)

export const homeFor = (mode: ChatMode) => (mode === 'agent' ? '/agent' : '/')
export function projectDestination(
  projectId: string,
  mode: ChatMode,
  view?: 'new'
) {
  return {
    to: '/project/$projectId' as const,
    params: { projectId },
    search: { ...(mode === 'agent' && { mode }), ...(view && { view }) },
  }
}

export const currentModeHome = () => homeFor(useChatMode.getState().mode)
export function resetStandaloneDraft() {
  useAgentMode.getState().removeThread(AGENT_HOME_DRAFT)
}

export function startProjectChat(projectId: string, mode: ChatMode) {
  if (mode === 'agent')
    useAgentMode.getState().setPlanMode(taskDraftKey(projectId), false)
  return projectDestination(projectId, mode, 'new')
}

export function startNewChat() {
  const mode = useChatMode.getState().mode
  if (mode === 'agent') resetStandaloneDraft()
  return homeFor(mode)
}

export const threadRoute = (thread: Pick<Thread, 'metadata'> | undefined) =>
  thread?.metadata?.kind === 'agent' ? '/agent/$threadId' : '/threads/$threadId'
