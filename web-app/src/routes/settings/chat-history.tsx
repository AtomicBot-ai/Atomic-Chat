import { createFileRoute, redirect } from '@tanstack/react-router'
import { route } from '@/constants/routes'
import AgentHistoryCard from '@/containers/AgentHistoryCard'
import { PlatformFeatures } from '@/lib/platform/const'
import { PlatformFeature } from '@/lib/platform/types'

export const Route = createFileRoute('/settings/chat-history')({
  beforeLoad: () => {
    if (!PlatformFeatures[PlatformFeature.SYSTEM_INTEGRATIONS])
      throw redirect({ to: route.settings.general })
  },
  component: AgentHistoryCard,
})
