import { createFileRoute } from '@tanstack/react-router'
import { isEnabled as isAutostartEnabled } from '@tauri-apps/plugin-autostart'
import { Switch } from '@/components/ui/switch'
import { Card, CardItem } from '@/containers/Card'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useThreadNotifications } from '@/hooks/useThreadNotifications'
import { useEffect, useState, useCallback } from 'react'
import { useServiceHub } from '@/hooks/useServiceHub'
import { toast } from 'sonner'
import { isDev } from '@/lib/utils'
import LanguageSwitcher from '@/containers/LanguageSwitcher'
import { setLaunchAtStartup } from '@/lib/launchAtStartup'

export const Route = createFileRoute('/settings/general')({
  component: General,
})

function General() {
  const { t } = useTranslation()
  const { preloadModelOnStartup, setPreloadModelOnStartup } =
    useGeneralSetting()
  const notificationsGloballyEnabled = useThreadNotifications(
    (state) => state.globallyEnabled !== false
  )
  const setNotificationsGloballyEnabled = useThreadNotifications(
    (state) => state.setGloballyEnabled
  )
  const serviceHub = useServiceHub()
  const [autostartEnabled, setAutostartEnabled] = useState<boolean | null>(null)
  const canManageAutostart = IS_TAURI && !isDev()
  useEffect(() => {
    if (!canManageAutostart) return
    isAutostartEnabled()
      .then(setAutostartEnabled)
      .catch(() => setAutostartEnabled(false))
  }, [canManageAutostart])

  const handleToggleAutostart = useCallback(
    async (next: boolean) => {
      if (!canManageAutostart) return
      try {
        setAutostartEnabled(await setLaunchAtStartup(serviceHub.app(), next))
      } catch (error) {
        console.error('Failed to toggle launch at startup:', error)
        toast.error(t('settings:general.launchAtStartupError'))
        setAutostartEnabled(await isAutostartEnabled().catch(() => !next))
      }
    },
    [canManageAutostart, serviceHub, t]
  )
  return (
    <>
      <Card title={t('common:general')}>
        <CardItem title={t('common:language')} actions={<LanguageSwitcher />} />
      </Card>
      <Card title={t('settings:general.startupTitle')}>
        {canManageAutostart && (
          <CardItem
            title={t('settings:general.launchAtStartup')}
            description={t('settings:general.launchAtStartupDesc')}
            actions={
              <Switch
                aria-label={t('settings:general.launchAtStartup')}
                checked={autostartEnabled ?? false}
                disabled={autostartEnabled === null}
                onCheckedChange={handleToggleAutostart}
              />
            }
          />
        )}
        <CardItem
          title={t('settings:general.preloadModelOnStartup')}
          description={t('settings:general.preloadModelOnStartupDesc')}
          actions={
            <Switch
              aria-label={t('settings:general.preloadModelOnStartup')}
              checked={preloadModelOnStartup}
              onCheckedChange={setPreloadModelOnStartup}
            />
          }
        />
      </Card>
      <Card title={t('common:settingsWindow.notifications')}>
        <CardItem
          title={t('settings:chatBehavior.desktopNotifications')}
          description={t('settings:chatBehavior.desktopNotificationsDesc')}
          actions={
            <Switch
              aria-label={t('settings:chatBehavior.desktopNotifications')}
              checked={notificationsGloballyEnabled}
              onCheckedChange={setNotificationsGloballyEnabled}
            />
          }
        />
      </Card>
    </>
  )
}
