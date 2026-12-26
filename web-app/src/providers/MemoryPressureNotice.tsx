import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useAppState } from '@/hooks/useAppState'
import {
  MEMORY_CRITICAL_PERCENT,
  useMemoryPressureLevel,
} from '@/hooks/useMemoryPressure'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { PlatformFeatures } from '@/lib/platform/const'
import { PlatformFeature } from '@/lib/platform/types'

const NOTICE_ID = 'critical-memory-pressure'

export function MemoryPressureNotice() {
  const { t } = useTranslation()
  const hub = useServiceHub()
  const { pressure } = useMemoryPressureLevel()
  const serverRunning = useAppState((state) => state.serverStatus === 'running')
  const canStop =
    PlatformFeatures[PlatformFeature.LOCAL_API_SERVER] && serverRunning
  const [ignored, setIgnored] = useState(false)
  const [stopping, setStopping] = useState(false)
  const stopInFlight = useRef(false)

  useEffect(
    () => () => {
      toast.dismiss(NOTICE_ID)
    },
    []
  )

  useEffect(() => {
    if (pressure === 'normal' && ignored) setIgnored(false)
    if (pressure !== 'critical' || ignored) {
      toast.dismiss(NOTICE_ID)
      return
    }

    const reading = t('common:resources.pressureMeasured', {
      percent: MEMORY_CRITICAL_PERCENT,
    })
    toast.error(t('common:resources.pressureCritical'), {
      id: NOTICE_ID,
      duration: Infinity,
      closeButton: false,
      description: stopping
        ? t('common:resources.pressureStopping')
        : `${reading} ${t(
            canStop
              ? 'common:resources.pressureStopHint'
              : 'common:resources.pressureFreeHint'
          )}`,
      dismissible: false,
      cancel: (
        <button
          type="button"
          data-button
          data-cancel
          onClick={() => setIgnored(true)}
        >
          {t('common:resources.pressureIgnore')}
        </button>
      ),
      action:
        canStop || stopping
          ? {
              label: t(
                stopping
                  ? 'common:resources.pressureStoppingLabel'
                  : 'common:resources.pressureStop'
              ),
              onClick: (event) => {
                event.preventDefault()
                if (
                  stopInFlight.current ||
                  useAppState.getState().serverStatus !== 'running'
                )
                  return
                stopInFlight.current = true
                setStopping(true)
                void import('@/utils/turnOffLocalApiServer')
                  .then(({ turnOffLocalApiServer }) =>
                    turnOffLocalApiServer(hub)
                  )
                  .then(() => {
                    setIgnored(true)
                  })
                  .catch(async () => {
                    toast.error(t('common:resources.pressureStopFailed'))
                    try {
                      const running = await hub.app().getServerStatus()
                      useAppState
                        .getState()
                        .setServerStatus(running ? 'running' : 'stopped')
                    } catch {
                      // The stop operation's own status remains if the server cannot be reached.
                    }
                  })
                  .finally(() => {
                    stopInFlight.current = false
                    setStopping(false)
                  })
              },
            }
          : undefined,
    })
  }, [pressure, canStop, ignored, stopping, t, hub])

  return null
}
