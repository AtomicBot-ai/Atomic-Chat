import { useState } from 'react'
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
  local: ModelOption[]
  selected?: ModelOption
  icon: (option: ModelOption) => ReactNode
}

export function SimpleCards({ recommendations, local, selected, icon }: Props) {
  const { t } = useTranslation()
  const select = useOnboardingStore((state) => state.selectModelOption)
  const [editions, setEditions] = useState<Record<string, boolean>>({})
  const cards = recommendationCards(recommendations)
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
        const label = standard?.title ?? option.title
        const installed = localCopy(option, local)
        return (
          <article className="ob-card" key={key} data-active={active}>
            <button
              type="button"
              className="ob-card-pick"
              aria-pressed={active}
              onClick={() => select(option.key)}
            >
              <span className="ob-model-icon">{icon(option)}</span>
              <span className="ob-card-tick">
                {active && <Check size={14} />}
              </span>
              <strong>
                {label}
                {!standard && !/uncensored/i.test(label) && ' · Uncensored'}
              </strong>
              <span className="ob-card-description">{option.detail}</span>
            </button>
            <div className="ob-card-details">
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
                  : option.sizeLabel}
              </span>
            </div>
          </article>
        )
      })}
    </div>
  )
}
