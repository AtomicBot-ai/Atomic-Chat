import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { modelReasoningEffort } from '@/lib/reasoning-effort'

/**
 * The reasoning effort as the composer shows it: the scale the selected model
 * can express and the level the stored preference lands on within it.
 *
 * The Add menu, chip and effort panel all use the effective model level.
 * A model that requires thinking can have a level even with the preference off.
 */
export const useReasoningEffort = () => {
  const { t } = useTranslation()
  const disableReasoning = useGeneralSetting((state) => state.disableReasoning)
  const reasoningBudget = useGeneralSetting((state) => state.reasoningBudget)
  const selectedModel = useModelProvider((state) => state.selectedModel)
  const selectedProvider = useModelProvider((state) => state.selectedProvider)

  const { enabled, canDisable, levels, level, shownLevel } =
    modelReasoningEffort(
      selectedProvider,
      selectedModel,
      disableReasoning,
      reasoningBudget
    )
  const levelLabel = shownLevel
    ? t(`common:reasoningEffort.${shownLevel}`)
    : undefined

  const canToggle = canDisable && levels.length > 0
  const setReasoningEnabled = (on: boolean) => {
    if (!canToggle) return
    // Keep the last effort across toggles. Older profiles may store Off as
    // the budget itself, in which case there is no previous level to restore.
    useGeneralSetting.setState(({ reasoningBudget }) => ({
      disableReasoning: !on,
      reasoningBudget:
        on && reasoningBudget === 'off' ? 'medium' : reasoningBudget,
    }))
  }

  return {
    canToggle,
    setReasoningEnabled,
    enabled,
    canDisable,
    preferenceDisabled: disableReasoning,
    hasModel: Boolean(selectedModel),
    levels,
    level,
    shownLevel,
    levelLabel,
  }
}
