import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, HardDrive } from 'lucide-react'
import { Check } from '@/components/icons/setup'
import { modelSourceLabel } from '@/components/ModelSourceBadge'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { quantFromModelId } from '@/lib/telemetry'
import { getProviderTitle } from '@/lib/utils'
import { useOnboardingStore } from '@/stores/onboarding-store'
import type { ModelOption } from './useModelOptions'

type DeviceModel = Exclude<ModelOption, { kind: 'download' }>

export function DeviceModels({
  models,
  picked,
  icon,
}: {
  models: DeviceModel[]
  picked?: ModelOption
  icon: (model: DeviceModel) => ReactNode
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const listId = useId()
  const panel = useRef<HTMLElement>(null)
  const activeRow = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (!expanded) return
    activeRow.current?.scrollIntoView?.({ block: 'nearest' })
    panel.current?.scrollIntoView?.({ block: 'nearest' })
  }, [expanded])
  const select = useOnboardingStore((state) => state.selectModelOption)
  const selected = models.find((model) => model.key === picked?.key)
  const label = t('onboarding:model.onDevice')

  if (!models.length) return null
  return (
    <section ref={panel} className="ob-local" aria-label={label}>
      <button
        type="button"
        className="ob-local-toggle"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setExpanded((open) => !open)}
      >
        <HardDrive size={17} aria-hidden="true" />
        <span>{label}</span>
        <span className="ob-local-count">{models.length}</span>
        {!expanded && selected && (
          <span className="ob-local-choice" title={selected.title}>
            <Check size={14} aria-hidden="true" />
            <span>{selected.title}</span>
          </span>
        )}
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <div id={listId} className="ob-local-list" hidden={!expanded}>
        {expanded &&
          models.map((model) => {
            const active = model.key === selected?.key
            const source =
              model.kind === 'scan'
                ? (modelSourceLabel(model.candidate.source) ??
                  model.candidate.source)
                : getProviderTitle(model.provider)
            const quant = quantFromModelId(model.matchIds[0])
            const meta = [
              quant &&
                !model.title.toLowerCase().includes(quant.toLowerCase()) &&
                quant,
              source,
            ]
              .filter(Boolean)
              .join(' · ')
            return (
              <button
                type="button"
                className="ob-local-item"
                ref={active ? activeRow : undefined}
                key={model.key}
                aria-pressed={active}
                onClick={() => select(model.key)}
              >
                <span className="ob-local-logo">{icon(model)}</span>
                <span className="ob-local-name" title={model.title}>
                  {model.title}
                </span>
                <span className="ob-local-meta">{meta}</span>
                {active && <Check size={16} aria-hidden="true" />}
              </button>
            )
          })}
      </div>
    </section>
  )
}
