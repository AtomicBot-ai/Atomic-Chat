import { createFileRoute } from '@tanstack/react-router'
import { route } from '@/constants/routes'
import { settingsSectionSearch } from '@/lib/settings-navigation'
import { MediaSettingsPanel } from '@/containers/images/MediaSettingsPanel'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.settings.media as any)({
  validateSearch: settingsSectionSearch,
  component: MediaSettingsPanel,
})
