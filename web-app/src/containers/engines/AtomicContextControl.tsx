import { useEffect, useState, type ComponentProps } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'
import type { DynamicControllerSetting } from '@/containers/dynamicControllerSetting'
import { useAppState } from '@/hooks/useAppState'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'

type ModelCheck = {
  id: string
  activeContextLength?: number
  contextPlan: { recommendedCtx: number }
}

export function AtomicContextControl({
  controllerProps,
  onChange,
}: ComponentProps<typeof DynamicControllerSetting>) {
  const { t, i18n } = useTranslation()
  const providerId = 'atomic-engine'
  const activeIds = useAppState((state) => state.activeModels)
  const provider = useModelProvider((state) =>
    state.getProviderByName(providerId)
  )
  const selectedId = useModelProvider((state) => state.selectedModel?.id)
  const models = provider?.models
  const activeId = models?.find((model) => activeIds.includes(model.id))?.id
  const modelId =
    activeId ??
    models?.find((model) => model.id === selectedId)?.id ??
    models?.[0]?.id
  const build = useEngineVersionsStore(
    (state) => state.engines[providerId]?.active?.version
  )
  const mtp = provider?.settings.find((setting) => setting.key === 'mtp')
    ?.controller_props.value
  const [resolved, setResolved] = useState<number>()
  const value = Number(controllerProps.value) || 0
  const automatic = value === 0

  useEffect(() => {
    let current = true
    setResolved(undefined)
    if (modelId && build) {
      void invoke<{ models: ModelCheck[] }>('atomic_core_call', {
        method: 'POST',
        path: '/models/atomic-engine/check',
        body: { model_id: modelId },
      })
        .then(({ models }) => {
          const model = models.find((row) => row.id === modelId)
          if (current && model)
            setResolved(
              model.activeContextLength ?? model.contextPlan.recommendedCtx
            )
        })
        .catch(() => {})
    }
    return () => {
      current = false
    }
  }, [modelId, activeId, build, mtp, automatic])

  return (
    <div className="flex items-center gap-3">
      <label className="flex items-center gap-2 text-sm">
        <Switch
          checked={automatic}
          onCheckedChange={(enabled) =>
            onChange(enabled ? 0 : (resolved ?? 16384))
          }
        />
        {t('hub:atomicEngine.autoContext')}
      </label>
      {automatic ? (
        resolved ? (
          <output className="font-mono text-sm tabular-nums">
            {resolved.toLocaleString(i18n.language)}
          </output>
        ) : null
      ) : (
        <Input
          key={value}
          type="number"
          aria-label={t('hub:atomicEngine.manualContext')}
          className="w-24 font-mono text-xs!"
          defaultValue={value}
          min={1}
          max={controllerProps.max}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
          onBlur={({ currentTarget }) => {
            const next = currentTarget.valueAsNumber
            if (
              currentTarget.validity.valid &&
              Number.isSafeInteger(next) &&
              next > 0
            ) {
              if (next !== value) onChange(next)
            } else {
              currentTarget.value = String(value)
            }
          }}
        />
      )}
    </div>
  )
}
