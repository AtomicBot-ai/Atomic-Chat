import type { ThreadFolder } from '@/services/projects/types'
import { useState, type ReactNode } from 'react'
import {
  AGENT_HEADING_KEYS,
  homeHeadingKey,
  splitAgentHeading,
  useAgentHeading,
  useFittingHomeHeading,
  useHomeHeading,
  useHomeHeadingClock,
} from '@/hooks/useHomeHeading'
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
        <ChatStart projectName={project?.name} agent={piAgent}>
          {children}
        </ChatStart>
      </div>
    </AgentWorkspaceLayout>
  )
}

export function ChatStart({
  children,
  projectName,
  agent = false,
}: {
  children: ReactNode
  projectName?: string
  agent?: boolean
}) {
  const { t, i18n } = useTranslation()
  const [heading, setHeading] = useState<HTMLHeadingElement | null>(null)
  const chatKey = useHomeHeading(({ index, period }) =>
    index === null ? 'homeHeading' : homeHeadingKey(index, period)
  )
  const agentKey = useAgentHeading(({ index }) =>
    index === null ? 'agentMode.agent' : AGENT_HEADING_KEYS[index]
  )
  useHomeHeadingClock(!agent && projectName === undefined)
  useFittingHomeHeading(
    heading,
    t,
    i18n,
    projectName === undefined,
    agent ? 'agent' : 'chat'
  )

  const title =
    projectName !== undefined
      ? agent
        ? t('chat:agentHeadings.project', { name: projectName })
        : projectName
      : t(`chat:${agent ? agentKey : chatKey}`)
  const parts =
    agent && projectName === undefined && agentKey === 'agentMode.agent'
      ? ['', title]
      : agent
        ? splitAgentHeading(title)
        : [title]
  return (
    <div className="chat-start flex min-h-0 flex-1 flex-col overflow-y-auto px-3">
      <div className="mx-auto w-full max-w-3xl shrink-0 md:w-4/5 xl:w-4/6">
        <div className="chat-introduction">
          <img
            className="ml-px mb-[14px] brightness-0 dark:invert"
            src="/images/transparent-logo.png"
            width={36}
            height={36}
            alt="Atomic Chat"
          />
          <h1 ref={setHeading} className="truncate" title={parts.join('')}>
            {parts[0]}
            {parts[1] && (
              <span className="agent-heading-accent">{parts[1]}</span>
            )}
            {parts[2]}
          </h1>
        </div>
        {children}
      </div>
    </div>
  )
}
