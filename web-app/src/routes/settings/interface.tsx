import { createFileRoute } from '@tanstack/react-router'
import { route } from '@/constants/routes'
import HeaderPage from '@/containers/HeaderPage'
import { Card, CardItem } from '@/containers/Card'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { ThemeSwitcher } from '@/containers/ThemeSwitcher'
import { FontSizeSwitcher } from '@/containers/FontSizeSwitcher'
import { Switch } from '@/components/ui/switch'
import { ChevronDown } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useInterfaceSettings } from '@/hooks/useInterfaceSettings'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.settings.interface as any)({
  component: InterfaceSettings,
})

function ComposerLayoutSwitcher() {
  const { t } = useTranslation()
  const layout = useInterfaceSettings((state) => state.composerLayout)
  const setLayout = useInterfaceSettings((state) => state.setComposerLayout)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant="secondary"
          aria-label={t('settings:interface.composerLayout')}
        >
          {t(
            layout === 'compact'
              ? 'settings:interface.composerCompact'
              : 'settings:interface.composerStandard'
          )}
          <ChevronDown size={14} aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={layout}
          onValueChange={(value) =>
            setLayout(value === 'compact' ? 'compact' : 'standard')
          }
        >
          <DropdownMenuRadioItem value="standard">
            {t('settings:interface.composerStandard')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="compact">
            {t('settings:interface.composerCompact')}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function InterfaceSettings() {
  const { t } = useTranslation()
  const {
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
                title={t('settings:interface.fontSize')}
                description={t('settings:interface.fontSizeDesc')}
                actions={<FontSizeSwitcher />}
              />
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
                          error
                        )
                        toast.error(
                          t('settings:interface.resetInterfaceFailed')
                        )
                        return
                      }
                      toast.success(
                        t('settings:interface.resetInterfaceSuccess'),
                        {
                          id: 'reset-interface',
                          description: t(
                            'settings:interface.resetInterfaceSuccessDesc'
                          ),
                        }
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
