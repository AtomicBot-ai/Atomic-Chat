import { createFileRoute } from '@tanstack/react-router'
import { CircleHelp } from 'lucide-react'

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

export function ServerOverviewPage() {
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
        !guideVisible && (
          <ServerButton
            className="sp-overview-action"
            onClick={() => openGuide()}
          >
            <CircleHelp size={15} />
            {t('api:overview.guideMe')}
          </ServerButton>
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
