import { SettingsChoice } from './SettingsChoice'
import {
  fontSizeOptions,
  useInterfaceSettings,
} from '@/hooks/useInterfaceSettings'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Label } from '@/components/ui/label'
import { Card, CardContent } from '@/components/ui/card'

export function FontSizeSwitcher({
  renderAsRadio = false,
}: {
  renderAsRadio?: boolean
}) {
  const { fontSize, setFontSize } = useInterfaceSettings()
  const { t } = useTranslation()

  if (renderAsRadio) {
    return (
      <RadioGroup
        value={fontSize}
        onValueChange={(value) => setFontSize(value as FontSize)}
        className="grid grid-cols-1 gap-3"
      >
        {fontSizeOptions.map((item) => (
          <Label
            key={item.value}
            htmlFor={item.value}
            className="cursor-pointer [&:has([data-state=checked])>div]:bg-primary/5"
          >
            <Card className="w-full border-0 transition-colors shadow-none">
              <CardContent className="flex flex-row items-center justify-start gap-4 p-4">
                <RadioGroupItem value={item.value} id={item.value} />
                <span className="text-sm font-medium">{item.label}</span>
              </CardContent>
            </Card>
          </Label>
        ))}
      </RadioGroup>
    )
  }

  return (
    <SettingsChoice
      label={t('settings:interface.fontSize')}
      title={t('common:adjustFontSize')}
      options={fontSizeOptions}
      value={fontSize}
      onChange={setFontSize}
    />
  )
}
