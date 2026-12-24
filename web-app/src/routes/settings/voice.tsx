import { createFileRoute } from '@tanstack/react-router'
import { route } from '@/constants/routes'
import { settingsSectionSearch } from '@/lib/settings-navigation'
import { VoiceSettingsPanel } from '@/containers/VoiceSettingsPanel'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.settings.voice as any)({
  validateSearch: settingsSectionSearch,
  component: VoiceSettingsPanel,
})
