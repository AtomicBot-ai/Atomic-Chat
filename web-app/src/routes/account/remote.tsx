import { createFileRoute, redirect } from '@tanstack/react-router'
import { route } from '@/constants/routes'

export const Route = createFileRoute('/account/remote')({
  beforeLoad: () => {
    throw redirect({ to: route.account.remote, replace: true })
  },
})
