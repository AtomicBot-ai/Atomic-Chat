import { usePackageSelection } from '@/stores/pi-packages'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useEffect } from 'react'
import { ConversationHome } from '@/components/ConversationHome'
import { useThreads } from '@/hooks/useThreads'
import { AGENT_HOME_DRAFT, resetStandaloneDraft } from '@/lib/pi/navigation'
import { currentDesktopPlatform } from '@/constants/integrations'
import { enteringAgentFromComposer } from '@/lib/pi/composer-switch'
import { TaskComposer } from '@/containers/TaskComposer'

import { returningFromPackageCatalog } from '@/stores/pi-packages'

export const Route = createFileRoute('/agent/')({
  beforeLoad: () => {
    if (!currentDesktopPlatform()) throw redirect({ to: '/' })
  },
  onEnter: () => {
    if (!returningFromPackageCatalog() && !enteringAgentFromComposer()) {
      resetStandaloneDraft()
      usePackageSelection.getState().clearChat(AGENT_HOME_DRAFT)
    }
  },
  component: AgentHome,
})
function AgentHome() {
  useEffect(() => {
    useThreads.getState().setCurrentThreadId(undefined)
  }, [])
  return (
    <ConversationHome workspaceKey={AGENT_HOME_DRAFT} piAgent>
      <TaskComposer />
    </ConversationHome>
  )
}
