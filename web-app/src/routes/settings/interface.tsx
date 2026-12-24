import { createFileRoute } from '@tanstack/react-router'
import { route } from '@/constants/routes'
import HeaderPage from '@/containers/HeaderPage'
import { Card, CardItem } from '@/containers/Card'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { ThemeSwitcher } from '@/containers/ThemeSwitcher'
import { FontSizeSwitcher } from '@/containers/FontSizeSwitcher'
import { Switch } from '@/components/ui/switch'
import { SettingsChoice } from '@/containers/SettingsChoice'
import { useInterfaceSettings } from '@/hooks/useInterfaceSettings'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.settings.interface as any)({
  component: InterfaceSettings,
})

function FontFamilySwitcher() {
  const { t } = useTranslation()
  const { fontFamily, setFontFamily } = useInterfaceSettings()
  return (
    <SettingsChoice
      label={t('settings:interface.fontFamily')}
      value={fontFamily}
      onChange={setFontFamily}
      options={[
        { value: 'system', label: t('settings:interface.fontSystem') },
        { value: 'swiss', label: t('settings:interface.fontSwiss') },
      ]}
    />
  )
}

function WindowBehaviorSettings() {
  const { t } = useTranslation()
  const keepTabs = useInterfaceSettings((state) => state.keepTabsOnClose)
  const setKeepTabs = useInterfaceSettings((state) => state.setKeepTabsOnClose)
  const confirmQuit = useInterfaceSettings((state) => state.confirmQuit)
  const setConfirmQuit = useInterfaceSettings((state) => state.setConfirmQuit)
  const tabsLabel = t('settings:interface.tabsOnClose')
  const keepLabel = t('settings:interface.keepTabs')
  const clearLabel = t('settings:interface.clearTabs')
  const quitLabel = t('settings:interface.confirmQuit')

  return (
    <Card title={t('settings:interface.windowBehavior')}>
      <CardItem
        title={tabsLabel}
        actions={
          <SettingsChoice
            label={tabsLabel}
            value={keepTabs ? 'keep' : 'clear'}
            onChange={(value) => setKeepTabs(value === 'keep')}
            options={[
              { value: 'keep', label: keepLabel },
              { value: 'clear', label: clearLabel },
            ]}
          />
        }
      />
      <CardItem
        title={quitLabel}
        actions={
          <Switch
            aria-label={quitLabel}
            checked={confirmQuit}
            onCheckedChange={setConfirmQuit}
          />
        }
      />
    </Card>
  )
}

function ComposerLayoutSwitcher() {
  const { t } = useTranslation()
  const { composerLayout, setComposerLayout } = useInterfaceSettings()
  return (
    <SettingsChoice
      label={t('settings:interface.composerLayout')}
      value={composerLayout}
      onChange={setComposerLayout}
      options={[
        { value: 'standard', label: t('settings:interface.composerStandard') },
        { value: 'compact', label: t('settings:interface.composerCompact') },
      ]}
    />
  )
}

function InterfaceSettings() {
  const { t } = useTranslation()
  const {
    fontFamily,
    swissAlternateA,
    swissAlternateAsterisk,
    setSwissAlternateA,
    setSwissAlternateAsterisk,
    resetInterface,
    reduceMotion,
    setReduceMotion,
    reduceTransparency,
    setReduceTransparency,
  } = useInterfaceSettings()

  return (
    <div className="flex flex-col h-svh w-full">
      <HeaderPage>
        <div className="flex items-center gap-2 w-full">
          <span className="font-medium text-base font-studio">
            {t('common:settings')}
          </span>
        </div>
      </HeaderPage>
      <div className="flex h-[calc(100%-var(--page-header-height))]">
        <div className="p-4 pt-0 w-full overflow-y-auto">
          <div className="flex flex-col justify-between gap-4 gap-y-3 w-full">
            <Card title={t('common:settingsWindow.typography')}>
              <CardItem
                title={t('settings:interface.fontFamily')}
                actions={<FontFamilySwitcher />}
              />
              <CardItem
                title={t('settings:interface.fontSize')}
                description={t('settings:interface.fontSizeDesc')}
                actions={<FontSizeSwitcher />}
              />
              {fontFamily === 'swiss' && (
                <>
                  <CardItem
                    title={t('settings:interface.swissAlternateA')}
                    actions={
                      <div className="inline-flex items-center gap-3">
                        <span
                          aria-hidden="true"
                          className="w-5 text-center text-xl leading-none"
                        >
                          a
                        </span>
                        <Switch
                          aria-label={t('settings:interface.swissAlternateA')}
                          checked={swissAlternateA}
                          onCheckedChange={setSwissAlternateA}
                        />
                      </div>
                    }
                  />
                  <CardItem
                    title={t('settings:interface.swissAlternateAsterisk')}
                    actions={
                      <div className="inline-flex items-center gap-3">
                        <span
                          aria-hidden="true"
                          className="w-5 text-center text-xl leading-none"
                        >
                          *
                        </span>
                        <Switch
                          aria-label={t(
                            'settings:interface.swissAlternateAsterisk',
                          )}
                          checked={swissAlternateAsterisk}
                          onCheckedChange={setSwissAlternateAsterisk}
                        />
                      </div>
                    }
                  />
                </>
              )}
            </Card>
            <Card title={t('common:settingsWindow.appearance')}>
              <CardItem
                title={t('settings:interface.theme')}
                description={t('settings:interface.themeDesc')}
                actions={<ThemeSwitcher />}
              />
              <CardItem
                title={t('settings:interface.reduceTransparency')}
                description={t('settings:interface.reduceTransparencyDesc')}
                actions={
                  <Switch
                    aria-label={t('settings:interface.reduceTransparency')}
                    checked={reduceTransparency}
                    onCheckedChange={setReduceTransparency}
                  />
                }
              />
              <CardItem
                title={t('settings:interface.reduceMotion')}
                description={t('settings:interface.reduceMotionDesc')}
                actions={
                  <Switch
                    aria-label={t('settings:interface.reduceMotion')}
                    checked={reduceMotion}
                    onCheckedChange={setReduceMotion}
                  />
                }
              />
            </Card>
            <Card title={t('settings:interface.layoutTitle')}>
              <CardItem
                title={t('settings:interface.composerLayout')}
                actions={<ComposerLayoutSwitcher />}
              />
            </Card>
            {IS_TAURI && (IS_MACOS || IS_WINDOWS || IS_LINUX) && (
                <WindowBehaviorSettings />
              )}
            <Card>
              <CardItem
                title={t('settings:interface.resetToDefault')}
                description={t('settings:interface.resetToDefaultDesc')}
                actions={
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={async () => {
                      try {
                        await resetInterface()
                      } catch (error) {
                        console.error(
                          'Failed to reset interface settings:',
                          error,
                        )
                        toast.error(
                          t('settings:interface.resetInterfaceFailed'),
                        )
                        return
                      }
                      toast.success(
                        t('settings:interface.resetInterfaceSuccess'),
                        {
                          id: 'reset-interface',
                          description: t(
                            'settings:interface.resetInterfaceSuccessDesc',
                          ),
                        },
                      )
                    }}
                  >
                    {t('common:reset')}
                  </Button>
                }
              />
            </Card>
          </div>
        </div>
      </div>
    </div>
  )
}
