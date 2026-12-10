import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardItem } from '@/containers/Card'
import { InstalledEngineBuilds } from '@/containers/engines/InstalledEngineBuilds'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { formatBytes } from '@/lib/utils'
import {
  engineBuildTaskId,
  installEngineBuildWithProgress,
} from '@/services/engine-builds/install'
import {
  engineUpdateTaskId,
  updateEngineWithProgress,
} from '@/services/engines/update'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'

export function SplashEnginePanel() {
  const { t } = useTranslation()
  const versions = useEngineVersionsStore((state) => state.engines.splash)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const update = versions?.update.needed ? versions.update.target : null
  const available = versions?.active ? update : versions?.latest

  async function apply() {
    if (!available || busy) return
    setBusy(true)
    setError(undefined)
    try {
      if (update) {
        await updateEngineWithProgress('splash', {
          taskId: engineUpdateTaskId('splash', update.version),
          backend: `${update.version}/${update.variant}`,
        })
      } else {
        await installEngineBuildWithProgress('splash', {
          taskId: engineBuildTaskId('splash', available.version),
        })
      }
    } catch (error) {
      const refusal = error as { code?: string; message?: string } | null
      if (refusal?.code !== 'CANCELLED') {
        setError(refusal?.message ?? String(error))
      }
    } finally {
      setBusy(false)
      void useEngineVersionsStore.getState().refresh()
    }
  }

  return (
    <Card>
      <CardItem
        title="Splash"
        description={
          available?.download_bytes
            ? formatBytes(available.download_bytes)
            : versions?.source_error
        }
        actions={
          available && (
            <Button size="sm" disabled={busy} onClick={() => void apply()}>
              {t(
                update ? 'hub:splash.updateEngine' : 'hub:splash.installEngine',
                { tag: available.version }
              )}
            </Button>
          )
        }
      />
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <InstalledEngineBuilds engine="splash" />
    </Card>
  )
}
