import { createFileRoute, Outlet, redirect } from '@tanstack/react-router'
import { route } from '@/constants/routes'
import { PlatformFeatures } from '@/lib/platform/const'
import { PlatformFeature } from '@/lib/platform/types'

export const Route = createFileRoute('/settings/account')({
  beforeLoad: () => {
    if (!PlatformFeatures[PlatformFeature.ACCOUNTS]) {
      throw redirect({ to: route.home, replace: true })
    }
  },
  component: () => (
    <div className="account-settings-body">
      <Outlet />
    </div>
  ),
})
