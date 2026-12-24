import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Card, CardItem } from '@/containers/Card'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  useGeneralSetting,
  type ReasoningBudgetLevel,
} from '@/hooks/useGeneralSetting'
import { ChevronsUpDown } from '@/components/icons/lucide'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

const THINKING_EFFORT_LABELS = {
  off: 'settings:general.thinkingOff',
  low: 'settings:general.thinkingLow',
  medium: 'settings:general.thinkingMedium',
  high: 'settings:general.thinkingHigh',
  xhigh: 'settings:general.thinkingXhigh',
  max: 'settings:general.thinkingMax',
} as const satisfies Record<ReasoningBudgetLevel, string>

export function ChatPreferences() {
  const { t } = useTranslation()
  const {
    spellCheckChatInput,
    setSpellCheckChatInput,
    reasoningBudget,
    setReasoningBudget,
    disableReasoning,
    setDisableReasoning,
  } = useGeneralSetting()
  const thinkingEffort = disableReasoning ? 'off' : reasoningBudget
  function changeThinkingEffort(value: string) {
    if (!Object.hasOwn(THINKING_EFFORT_LABELS, value)) return
    if (value !== 'off') setReasoningBudget(value as ReasoningBudgetLevel)
    setDisableReasoning(value === 'off')
  }
  return (
    <Card title={t('settings:chatBehavior.title')}>
      <CardItem
        title={t('settings:others.spellCheck', {
          ns: 'settings',
        })}
        description={t('settings:others.spellCheckDesc', {
          ns: 'settings',
        })}
        actions={
          <Switch
            aria-label={t('settings:others.spellCheck')}
            checked={spellCheckChatInput}
            onCheckedChange={(e) => setSpellCheckChatInput(e)}
          />
        }
      />
      <CardItem
        title={t('settings:general.thinkingEffort')}
        description={t('settings:general.thinkingEffortDesc')}
        classNameWrapperAction="w-48 max-w-[50%]"
        actions={
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="w-full justify-between"
                aria-label={`${t('settings:general.thinkingEffort')} · ${t(THINKING_EFFORT_LABELS[thinkingEffort])}`}
              >
                <span className="truncate">
                  {t(THINKING_EFFORT_LABELS[thinkingEffort])}
                </span>
                <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup
                value={thinkingEffort}
                onValueChange={changeThinkingEffort}
              >
                {Object.entries(THINKING_EFFORT_LABELS).map(
                  ([value, label]) => (
                    <DropdownMenuRadioItem key={value} value={value}>
                      {t(label)}
                    </DropdownMenuRadioItem>
                  )
                )}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
    </Card>
  )
}
