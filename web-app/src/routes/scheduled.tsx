import { createFileRoute, redirect } from '@tanstack/react-router'
import { currentDesktopPlatform } from '@/constants/integrations'
import { ScheduledPage } from '@/containers/scheduled/ScheduledPage'

export const Route = createFileRoute('/scheduled')({
  beforeLoad: () => {
    if (!currentDesktopPlatform()) throw redirect({ to: '/' })
  },
  component: ScheduledPage,
})
