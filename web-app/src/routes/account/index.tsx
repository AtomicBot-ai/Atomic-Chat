import { createFileRoute, redirect } from '@tanstack/react-router'
import { route } from '@/constants/routes'

export const Route = createFileRoute('/account/')({
  beforeLoad: () => {
    throw redirect({ to: route.account.index, replace: true })
  },
})
