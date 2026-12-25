import { createFileRoute } from '@tanstack/react-router'
import { CircleHelp } from '@/components/icons/lucide'

import { useSidebarDocked } from '@/components/ui/sidebar'
import { useServerPower } from '@/containers/ServerControlPanel'
import { route } from '@/constants/routes'
import { ServerActivityPanel } from '@/containers/server/ServerActivityPanel'
import { ServerAgents } from '@/containers/server/ServerAgents'
import { ServerButton, ServerPage } from '@/containers/server/ServerPageParts'
import { ServerSetupGuide } from '@/containers/server/ServerSetupGuide'
import { TryRequest } from '@/containers/server/TryRequest'
import { useServerSetup, useSetupGuideVisible } from '@/hooks/useServerSetup'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { PlatformFeatures } from '@/lib/platform/const'
import { PlatformFeature } from '@/lib/platform/types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.api.index as any)({
  component: ServerOverviewPage,
})

function OverviewPower() {
  const { t } = useTranslation()
  const { control, power, powerLabel, busy, waitingForModel } = useServerPower()
  return (
    <ServerButton
      primary={!control.isRunning}
      disabled={busy || waitingForModel}
      aria-busy={busy}
      onClick={power}
      title={
        waitingForModel
          ? t('onboarding-server:guide.stillDownloading')
          : undefined
      }
    >
      {powerLabel}
    </ServerButton>
  )
}

export function ServerOverviewPage() {
  const docked = useSidebarDocked()
  const { t } = useTranslation()
  const guideVisible = useSetupGuideVisible()
  const guide = useServerSetup((state) => state.guide)
  const guideRevision = useServerSetup((state) => state.guideRevision)
  const openGuide = useServerSetup((state) => state.openGuide)

  return (
    <ServerPage
      className="management-page"
      layout="wide"
      title={t('common:navigation.overview')}
      actions={
        (!guideVisible || !docked) && (
          <>
            {!guideVisible && (
              <ServerButton
                className="sp-overview-action"
                onClick={() => openGuide()}
              >
                <CircleHelp size={15} />
                {t('api:overview.guideMe')}
              </ServerButton>
            )}
            {!docked && PlatformFeatures[PlatformFeature.LOCAL_API_SERVER] && (
              <OverviewPower />
            )}
          </>
        )
      }
    >
      {PlatformFeatures[PlatformFeature.LOCAL_API_SERVER] && (
        <TryRequest compact />
      )}
      {guideVisible && (
        <ServerSetupGuide
          key={guideRevision}
          entry={guide ?? { path: 'choose' }}
        />
      )}
      <ServerAgents />
      <ServerActivityPanel />
    </ServerPage>
  )
}
