import { useState } from 'react'
import { onboardingCardCopy } from '@/lib/onboarding/card-copy'
import { formatBytes } from '@/lib/utils'
import { Check } from '@/components/icons/setup'
import { Switch } from '@/components/ui/switch'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useOnboardingStore } from '@/stores/onboarding-store'
import {
  localCopy,
  recommendationCards,
} from '@/lib/onboarding/recommendation-cards'
import type { DownloadOption, ModelOption } from './useModelOptions'
import type { ReactNode } from 'react'

type Props = {
  recommendations: DownloadOption[]
  strata?: Extract<ModelOption, { kind: 'hardware' }>
  local: ModelOption[]
  selected?: ModelOption
  icon: (option: ModelOption) => ReactNode
}

export function SimpleCards({
  recommendations,
  strata,
  local,
  selected,
  icon,
}: Props) {
  const { t, i18n } = useTranslation()
  const select = useOnboardingStore((state) => state.selectModelOption)
  const [editions, setEditions] = useState<Record<string, boolean>>({})
  const cards = [
    ...recommendationCards(recommendations),
    ...(strata
      ? [
          {
            key: strata.key,
            standard: strata,
            uncensored: undefined,
            defaultUncensored: false,
          },
        ]
      : []),
  ]
  return (
    <div className="ob-cards" data-count={cards.length}>
      {cards.map(({ key, standard, uncensored, defaultUncensored }) => {
        const active =
          !!selected && (selected === standard || selected === uncensored)
        const edited =
          !!uncensored &&
          (!standard ||
            (active
              ? selected === uncensored
              : (editions[key] ?? defaultUncensored)))
        const option =
          (edited ? uncensored : standard) ?? standard ?? uncensored!
        const flash = option.kind === 'hardware'
        const copy = onboardingCardCopy(
          flash ? 'strata:qwen38' : key,
          i18n?.language
        )
        const label = flash
          ? 'Qwen3.8 Flash Next'
          : (standard?.title ?? option.title)
        const installed = flash ? option.installed : localCopy(option, local)
        return (
          <article className="ob-card" key={key} data-active={active}>
            <button
              type="button"
              className="ob-card-pick"
              aria-pressed={active}
              onClick={() => select(option.key)}
            >
              <span className="ob-model-icon">{icon(option)}</span>
              {copy && <span className="ob-card-purpose">{copy.label}</span>}
              <span className="ob-card-tick">
                {active && <Check size={14} />}
              </span>
              <strong>
                {label}
                {!standard && !/uncensored/i.test(label) && ' · Uncensored'}
              </strong>
              <span className="ob-card-description">
                {copy?.description ??
                  (flash ? t('onboarding:model.flashNext') : option.detail)}
              </span>
            </button>
            <div className="ob-card-details">
              {flash && <span className="ob-strata-badge">Strata</span>}
              {standard && uncensored && (
                <label className="ob-edition">
                  <Switch
                    checked={edited}
                    aria-label={label + ' · Uncensored'}
                    onCheckedChange={(value) => {
                      setEditions((old) => ({ ...old, [key]: value }))
                      select(value ? uncensored.key : standard.key)
                    }}
                  />
                  Uncensored
                </label>
              )}
              <span>
                {installed
                  ? t('onboarding:model.downloaded')
                  : flash
                    ? formatBytes(option.bytes ?? 0)
                    : option.sizeLabel}
              </span>
            </div>
          </article>
        )
      })}
    </div>
  )
}
