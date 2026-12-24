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
      startView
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
        <ConversationHeader mode={piAgent ? 'agent' : 'chat'}>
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

  const project = projectName !== undefined
  const chatTitle = project ? projectName : t(`chat:${chatKey}`)
  const agentTitle = project
    ? t('chat:agentHeadings.project', { name: projectName })
    : t(`chat:${agentKey}`)
  const [before, accent, after] =
    !project && agentKey === 'agentMode.agent'
      ? ['', agentTitle]
      : splitAgentHeading(agentTitle)
  const agentLabel = (
    <>
      {before}
      {accent && <span className="agent-heading-accent">{accent}</span>}
      {after}
    </>
  )
  return (
    <div
      className="chat-start flex min-h-0 flex-1 flex-col overflow-y-auto px-3"
      data-home-start={projectName === undefined || undefined}
    >
      <div className="chat-start-column mx-auto w-full shrink-0 md:w-4/5 xl:w-4/6">
        <div className="chat-introduction">
          <div className="home-heading flex min-w-0 flex-1 items-center gap-2.5">
            <img
              className="home-introduction-mark shrink-0"
              src="/images/transparent-logo.png"
              width={projectName === undefined ? 32 : 28}
              height={projectName === undefined ? 32 : 28}
              alt="Atomic Chat"
            />
            <h1
              className={
                projectName
                  ? 'min-w-0 flex-1 wrap-anywhere'
                  : 'min-w-0 flex-1 truncate'
              }
              ref={setHeading}
            >
              <span className="home-title-line" aria-hidden={agent}>
                {chatTitle}
              </span>
              <span className="home-title-line" aria-hidden={!agent}>
                {agentLabel}
              </span>
            </h1>
          </div>
        </div>
        {children}
      </div>
    </div>
  )
}
