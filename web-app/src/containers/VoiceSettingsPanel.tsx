import { useCallback, useEffect, useState } from 'react'
import { IconLoader2, IconPlayerStopFilled, IconRefresh } from '@/components/icons/tabler'

import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Card, CardItem } from '@/containers/Card'
import { SettingsChoice } from '@/containers/SettingsChoice'
import { VoicePermissionBlock } from '@/containers/dialogs/VoiceSetupDialog'
import VoiceModelCard from '@/containers/VoiceModelCard'
import VoiceLevelMeter from '@/containers/chatInput/VoiceLevelMeter'
import {
  VOICE_LANGUAGES,
  voiceModelDownloadBytes,
  VOICE_MODEL_NAME,
  type VoiceLanguage,
} from '@/constants/voice'
import { useMicMonitor } from '@/hooks/useMicMonitor'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useVoiceInput } from '@/hooks/useVoiceInput'
import { useVoiceModel } from '@/hooks/useVoiceModel'
import { useVoiceSetting } from '@/hooks/useVoiceSetting'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { cn } from '@/lib/utils'
import type { VoiceInputDevice } from '@/services/voice/types'

/** Stable across renders: the meter re-subscribes whenever this changes. */
const monitorLevel = (onLevel: (level: number) => void) =>
  useMicMonitor.subscribe((state) => onLevel(state.level))

const PERMISSION_LABEL = {
  granted: 'settings:voice.permissionGranted',
  denied: 'settings:voice.permissionDenied',
  undetermined: 'settings:voice.permissionPrompt',
  unsupported: 'settings:voice.permissionUnsupported',
  unknown: 'settings:voice.permissionPrompt',
} as const

/**
 * Voice input settings. Renders no page chrome, matching `LocalApiServerPanel`,
 * so it stays embeddable.
 */
export function VoiceSettingsPanel() {
  const { t } = useTranslation()
  const serviceHub = useServiceHub()
  const { installed } = useVoiceModel()

  const permission = useVoiceInput((state) => state.permission)
  const openSetup = useVoiceInput((state) => state.openSetup)

  const {
    inputDeviceId,
    setInputDeviceId,
    languageHint,
    setLanguageHint,
    liveTranscription,
    setLiveTranscription,
    unloadChatModelWhileDictating,
    setUnloadChatModelWhileDictating,
  } = useVoiceSetting()

  const [devices, setDevices] = useState<VoiceInputDevice[]>([])
  const [loadingDevices, setLoadingDevices] = useState(false)

  const monitorActive = useMicMonitor((state) => state.active)
  const monitorStarting = useMicMonitor((state) => state.starting)
  const monitorErrorKey = useMicMonitor((state) => state.errorKey)
  const startMonitor = useMicMonitor((state) => state.start)
  const stopMonitor = useMicMonitor((state) => state.stop)

  // Never leave the microphone open behind a navigation.
  useEffect(() => () => void useMicMonitor.getState().stop(), [])

  // Restart the test on the newly picked device, so switching devices while
  // testing shows the new one rather than silently monitoring the old.
  useEffect(() => {
    if (!monitorActive) return
    void (async () => {
      await useMicMonitor.getState().stop()
      await useMicMonitor.getState().start(inputDeviceId)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputDeviceId])

  const refreshDevices = useCallback(async () => {
    setLoadingDevices(true)
    try {
      setDevices(await serviceHub.voice().listInputDevices())
    } catch {
      // Enumeration can legitimately fail (no audio host, permission not yet
      // granted). An empty list already says "no microphones found".
      setDevices([])
    } finally {
      setLoadingDevices(false)
    }
  }, [serviceHub])

  useEffect(() => {
    void refreshDevices()
  }, [refreshDevices])

  // The host can report a device without a stable ID. It can only be
  // addressed through System default, so keep that selection unique.
  const deviceOptions = [
    {
      value: '',
      label: !devices.length && !loadingDevices
        ? t('settings:voice.deviceNone')
        : t('settings:voice.deviceSystemDefault'),
    },
    ...devices.flatMap((device) =>
      device.id ? [{ value: device.id, label: device.name }] : []
    ),
  ]

  const languageLabel = (value: VoiceLanguage) =>
    value === 'auto' ? t('settings:voice.languageAuto') : value.toUpperCase()

  return (
    <div className="flex flex-col gap-4">
      <p className="settings-support-text">{t('settings:voice.subtitle')}</p>

      <Card title={t('settings:voice.modelTitle')}>
        <CardItem
          title={VOICE_MODEL_NAME}
          description={
            installed
              ? t('settings:voice.modelDescription', {
                  size: `${(voiceModelDownloadBytes() / 1024 ** 3).toFixed(2)} GB`,
                })
              : t('settings:voice.modelMissing')
          }
          actions={<VoiceModelCard variant="settings" />}
        />
      </Card>

      <Card title={t('settings:voice.microphoneTitle')}>
        <CardItem
          title={t('settings:voice.permission')}
          actions={
            <span
              className={cn(
                'text-xs font-medium',
                permission === 'granted' &&
                  'text-emerald-600 dark:text-emerald-400',
                permission === 'denied' && 'text-destructive',
                (permission === 'undetermined' ||
                  permission === 'unknown' ||
                  permission === 'unsupported') &&
                  'text-muted-foreground'
              )}
            >
              {t(PERMISSION_LABEL[permission])}
            </span>
          }
          descriptionOutside={
            permission === 'denied' ? (
              <VoicePermissionBlock variant="settings" />
            ) : undefined
          }
        />

        <CardItem
          title={t('settings:voice.device')}
          description={t('settings:voice.deviceDescription')}
          actions={
            <div className="flex items-center gap-2">
              <SettingsChoice
                label={t('settings:voice.device')}
                value={inputDeviceId ?? ''}
                options={deviceOptions}
                disabled={loadingDevices || devices.length === 0}
                onChange={(value) => setInputDeviceId(value || null)}
              />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('settings:voice.refreshDevices')}
                onClick={() => void refreshDevices()}
              >
                <IconRefresh size={16} className="text-muted-foreground" />
              </Button>
            </div>
          }
        />

        <CardItem
          title={t('settings:voice.testTitle')}
          description={t('settings:voice.testDescription')}
          actions={
            <div className="flex items-center gap-3">
              {monitorActive && (
                <VoiceLevelMeter source={monitorLevel} tone="neutral" />
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={monitorStarting || permission === 'denied'}
                onClick={() =>
                  void (monitorActive
                    ? stopMonitor()
                    : startMonitor(inputDeviceId))
                }
              >
                {monitorStarting ? (
                  <>
                    <IconLoader2 size={14} className="animate-spin" />
                    {t('settings:voice.testStarting')}
                  </>
                ) : monitorActive ? (
                  <>
                    <IconPlayerStopFilled size={14} />
                    {t('settings:voice.testStop')}
                  </>
                ) : (
                  t('settings:voice.testStart')
                )}
              </Button>
            </div>
          }
          descriptionOutside={
            monitorErrorKey ? (
              <span className="text-destructive">{t(monitorErrorKey)}</span>
            ) : undefined
          }
        />
      </Card>

      <Card title={t('settings:voice.transcriptionTitle')}>
        <CardItem
          title={t('settings:voice.language')}
          description={t('settings:voice.languageDescription')}
          actions={
            <SettingsChoice
              label={t('settings:voice.language')}
              value={languageHint}
              options={VOICE_LANGUAGES.map((value) => ({
                value,
                label: languageLabel(value),
              }))}
              onChange={setLanguageHint}
            />
          }
        />

        <CardItem
          title={t('settings:voice.liveMode')}
          description={t('settings:voice.liveModeDescription')}
          actions={
            <Switch
              aria-label={t('settings:voice.liveMode')}
              checked={liveTranscription}
              onCheckedChange={setLiveTranscription}
            />
          }
        />

        <CardItem
          title={t('settings:voice.unloadChatModel')}
          description={t('settings:voice.unloadChatModelDescription')}
          actions={
            <Switch
              aria-label={t('settings:voice.unloadChatModel')}
              checked={unloadChatModelWhileDictating}
              onCheckedChange={setUnloadChatModelWhileDictating}
            />
          }
        />
      </Card>

      <Card title={t('settings:voice.setupTitle')}>
        <CardItem
          title={t('settings:voice.runSetupAgain')}
          description={t('settings:voice.runSetupAgainDescription')}
          actions={
            <Button variant="outline" size="sm" onClick={() => openSetup(0)}>
              {t('settings:voice.runSetupAgain')}
            </Button>
          }
        />
      </Card>
    </div>
  )
}
