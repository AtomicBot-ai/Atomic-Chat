import { useState } from 'react'
import { toast } from 'sonner'

import { UpdateBanner } from '@/containers/UpdateBanner'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { isFirstLaunch } from '@/lib/onboarding-telemetry'
import { formatBytes, getProviderTitle } from '@/lib/utils'
import {
  engineBuildTaskId,
  installEngineBuildWithProgress,
} from '@/services/engine-builds/install'
import { useOnboardingStore } from '@/stores/onboarding-store'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'
import { useUpdateBannerSlot } from '@/stores/update-banner-store'

const engine = 'atomic-engine'

export default function AtomicEngineInstallBanner() {
  const { t } = useTranslation()
  const versions = useEngineVersionsStore((state) => state.engines[engine])
  const choseEngine = useOnboardingStore((state) => !!state.engineProvider)
  const latest = versions?.latest
  const taskId = latest && engineBuildTaskId(engine, latest.version)
  const downloading = useDownloadStore(
    (state) => !!(taskId && state.downloads[taskId])
  )
  const [hidden, setHidden] = useState(false)
  const mayRender = useUpdateBannerSlot(
    'install',
    isFirstLaunch() &&
      !choseEngine &&
      !!latest &&
      !versions.error &&
      !versions.active &&
      versions.builds.length === 0 &&
      !downloading &&
      !hidden
  )
  if (!mayRender || !latest || !taskId) return null

  const name = getProviderTitle(engine)
  const subtitle = [latest.variant]
  if (latest.download_bytes) {
    subtitle.push(
      t('updater:engine.downloadSize', {
        size: formatBytes(latest.download_bytes, 1000),
      })
    )
  }
  const dismiss = () => setHidden(true)
  async function download(id: string) {
    setHidden(true)
    try {
      await installEngineBuildWithProgress(engine, { taskId: id })
      await useEngineVersionsStore.getState().refresh()
    } catch (error) {
      if ((error as { code?: string } | null)?.code === 'CANCELLED') return
      toast.error(t('settings:decision.engineInstallFailed', { engine: name }))
      setHidden(false)
    }
  }

  return (
    <UpdateBanner
      title={t('hub:atomicEngine.install')}
      miniLabel={name}
      toVersion={latest.version}
      subtitle={subtitle.join(' · ')}
      remindLaterLabel={t('common:skip')}
      onRemindLater={dismiss}
      updateLabel={t('hub:download')}
      onUpdate={() => void download(taskId)}
      dismissLabel={t('updater:dismiss')}
      onDismiss={dismiss}
      collapseLabel={t('common:cornerCard.collapse')}
    />
  )
}
