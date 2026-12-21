import type { ThreadFolder } from '@/services/projects/types'
import type { ReactNode } from 'react'
import { ConversationTabs } from '@/containers/ConversationTabs'
import ConversationHeader from '@/components/ConversationHeader'
import { TaskWorkspacePicker } from '@/containers/TaskWorkspacePicker'
import { AgentWorkspaceLayout } from '@/containers/AgentWorkspaceLayout'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { addExternalAgentFolder } from '@/lib/agent-workspace-actions'

export function ConversationHome({
  workspaceKey,
  piAgent = false,
  project,
  secureProject = false,
  children,
}: {
  workspaceKey: string
  piAgent?: boolean
  project?: ThreadFolder
  secureProject?: boolean
  children: ReactNode
}) {
  const hub = useServiceHub()
  const workspace = useAgentMode((state) => state.workspaces[workspaceKey])
  return (
    <AgentWorkspaceLayout
      threadId={workspaceKey}
      projectId={project?.id}
      workspace={workspace ?? { externalRoots: [] }}
      piAgent={piAgent}
      workspacePicker={
        piAgent && <TaskWorkspacePicker projectId={project?.id} />
      }
      filesEnabled={
        !secureProject &&
        Boolean(
          project ||
            piAgent ||
            workspace?.primaryRoot ||
            workspace?.externalRoots.length
        )
      }
      onAddExternal={() => void addExternalAgentFolder(hub, workspaceKey)}
      refreshKey={0}
    >
      <div className="chat-home flex h-full w-full min-w-0 flex-col">
        <ConversationHeader
          mode={piAgent ? 'agent' : 'chat'}
          showModeSwitch={Boolean(project)}
          projectId={project?.id}
        >
          {!project && <ConversationTabs mode={piAgent ? 'agent' : 'chat'} />}
        </ConversationHeader>
        <ChatStart projectName={project?.name}>{children}</ChatStart>
      </div>
    </AgentWorkspaceLayout>
  )
}

export function ChatStart({
  children,
  projectName,
}: {
  children: ReactNode
  projectName?: string
}) {
  const { t } = useTranslation()
  return (
    <div className="chat-start flex min-h-0 flex-1 flex-col overflow-y-auto px-3">
      <div className="mx-auto w-full max-w-3xl shrink-0 md:w-4/5 xl:w-4/6">
        <div className="chat-introduction">
          <img
            className="ml-px mb-[14px] dark:invert"
            src="/images/chat-logo.svg"
            width={36}
            height={36}
            alt="Atomic Chat"
          />
          <h1
            className={projectName ? 'truncate' : undefined}
            title={projectName}
          >
            {projectName ?? t('chat:homeHeading')}
          </h1>
        </div>
        {children}
      </div>
    </div>
  )
}
