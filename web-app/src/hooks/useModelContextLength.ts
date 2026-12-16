import { useEffect, useMemo, useState } from 'react'
import debounce from 'lodash.debounce'
import { EngineManager, type AIEngine } from '@janhq/core'

import { activeSparkProfile } from '@/lib/active-spark'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useServiceHub } from '@/hooks/useServiceHub'
import { deviceContextLimit, fetchContextPlan } from '@/lib/context-plan'
import type { ContextPlan } from '@/lib/core-context-contract'
import {
  CTX_LEN_USER_SET_KEY,
  ctxLenUserSetSetting,
} from '@/lib/planned-context-window'
import { readProviderFit } from '@/lib/provider-fit'
import { trackSettingsRestart } from '@/lib/settings-restart'
import { syncActiveModelsFromEngines } from '@/utils/activeModelsSync'

/** Providers whose models expose a `ctx_len` knob the app can restart with. */
export const LOCAL_CONTEXT_PROVIDERS = new Set([
  'llamacpp',
  'llamacpp-upstream',
  'atomic-prism',
  'mlx',
])
const FALLBACK_MAX_CONTEXT = 512 * 1024

type NumericControllerProps = ControllerProps & {
  min?: number
  max?: number
  step?: number
}

export function formatContextSize(value: number): string {
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)}M`
  if (value >= 1024) return `${(value / 1024).toFixed(1)}K`
  return value.toString()
}

/**
 * The selected local model's context length as an editable value: a draft the
 * slider drags, the resolved slider bounds (the engine's trained maximum when
 * it reports one), and `commit`, which persists the value and restarts the
 * model if it is loaded. `available` is false for providers with no context
 * knob, in which case the rest is inert.
 *
 * `fitAvailable` / `fitEnabled` / `setFit` expose llama.cpp's `--fit`: while
 * it is on the engine sizes the context itself, the slider is disabled and
 * shows the value the engine settled on (mirrored back from `/props` after
 * each load), and `setFit(false)` hands the slider back (ATO-465).
 */
export function useModelContextLength() {
  const selectedProvider = useModelProvider((state) => state.selectedProvider)
  const selectedModel = useModelProvider((state) => state.selectedModel)
  const updateProvider = useModelProvider((state) => state.updateProvider)
  const serviceHub = useServiceHub()

  const spark = activeSparkProfile(selectedProvider, selectedModel)
  const contextValue = Number(
    spark
      ? (selectedModel?.sparkOverrides?.['--ctx-size'] ??
          spark.flags['--ctx-size'])
      : selectedModel?.settings?.ctx_len?.controller_props?.value
  )
  const selectedContextProps = selectedModel?.settings?.ctx_len
    ?.controller_props as NumericControllerProps | undefined
  const configuredMax = Number(selectedContextProps?.max)
  const fallbackMaxContext = Math.max(
    FALLBACK_MAX_CONTEXT,
    configuredMax > 0 ? configuredMax : 0
  )
  const [strataLimit, setStrataLimit] = useState<{ model: Model; max: number }>()
  const [maxContext, setMaxContext] = useState(fallbackMaxContext)
  // What the engine and the core said about the selected model: its training
  // maximum and the core's plan for this device (none from an older core).
  // Keyed by provider and model id, so a commit (a new model object) keeps it.
  const [deviceContext, setDeviceContext] = useState<{
    key: string
    plan?: ContextPlan
    trainedMax?: number
  }>()
  const [draft, setDraft] = useState(contextValue > 0 ? contextValue : 0)

  const restartModel = useMemo(
    () =>
      debounce(async (modelId: string, providerName: string) => {
        try {
          // A turn this restart cuts off says the settings change did it.
          await trackSettingsRestart(providerName, modelId, async () => {
            await serviceHub.models().stopModel(modelId)
            const freshProvider = useModelProvider
              .getState()
              .getProviderByName(providerName)
            if (freshProvider) {
              await serviceHub.models().startModel(freshProvider, modelId, true)
            }
          })
          const activeModels = await serviceHub.models().getActiveModels()
          syncActiveModelsFromEngines(activeModels || [])
        } catch (error) {
          console.error(
            'Failed to restart model after context size change:',
            error
          )
        }
      }, 500),
    [serviceHub]
  )

  useEffect(() => () => restartModel.cancel(), [restartModel])

  useEffect(() => {
    setDraft(contextValue > 0 ? contextValue : 0)
    setMaxContext(fallbackMaxContext)

    if (!selectedProvider || !selectedModel) return
    const usesContextPlan =
      LOCAL_CONTEXT_PROVIDERS.has(selectedProvider) ||
      selectedProvider === 'atomic-engine'
    if (!usesContextPlan && selectedProvider !== 'strata') return

    let cancelled = false
    const planned = usesContextPlan
      ? fetchContextPlan(selectedProvider, selectedModel.id)
      : Promise.resolve(undefined)
    const resolveMaxContext = async () => {
      let resolvedMax = fallbackMaxContext
      let trainedMax: number | undefined
      try {
        const engine = EngineManager.instance().get(selectedProvider) as
          | (AIEngine & {
              getMaxCtxTrain?: (id: string) => Promise<number | undefined>
            })
          | undefined
        if (engine && typeof engine.getMaxCtxTrain === 'function') {
          const modelMax = await engine.getMaxCtxTrain(selectedModel.id)
          if (typeof modelMax === 'number' && modelMax > 0) {
            resolvedMax = modelMax
            trainedMax = modelMax
            if (!cancelled && selectedProvider === 'strata') {
              setStrataLimit({ model: selectedModel, max: modelMax })
            }
          }
        }
      } catch (error) {
        console.warn(
          `Failed to resolve maximum context for ${selectedProvider}/${selectedModel?.id}:`,
          error
        )
      }
      if (!cancelled) setMaxContext(resolvedMax)
      const plan = await planned
      if (!cancelled) {
        setDeviceContext({
          key: `${selectedProvider}::${selectedModel.id}`,
          plan,
          trainedMax,
        })
      }
    }

    void resolveMaxContext()
    return () => {
      cancelled = true
    }
  }, [
    configuredMax,
    contextValue,
    fallbackMaxContext,
    selectedModel,
    selectedProvider,
  ])

  // Subscribed to the provider list rather than read through
  // `getProviderByName` (a stable function, so a settings change would not
  // re-render): the fit switch flips a provider setting and must reflect it.
  const provider = useModelProvider((state) =>
    selectedProvider
      ? state.providers.find((p) => p.provider === selectedProvider)
      : undefined
  )
  const contextSetting = selectedModel?.settings?.ctx_len as
    | ProviderSetting
    | undefined
  const available = Boolean(
    selectedProvider &&
      LOCAL_CONTEXT_PROVIDERS.has(selectedProvider) &&
      selectedModel &&
      provider &&
      contextSetting
  )

  const fitValue = readProviderFit(provider)
  const fitAvailable = !spark && available && fitValue !== null
  const fitEnabled = fitAvailable && fitValue === true

  /** Flip the engine's fit flag; a loaded model restarts so it takes effect. */
  const setFit = (next: boolean) => {
    if (!fitAvailable || !provider || !selectedModel) return
    const settings = provider.settings.map((s) =>
      s.key === 'fit'
        ? { ...s, controller_props: { ...s.controller_props, value: next } }
        : s
    )
    void serviceHub.providers().updateSettings(provider.provider, settings)
    updateProvider(provider.provider, { settings })

    serviceHub
      .models()
      .getActiveModels()
      .then((activeModels) => {
        if (activeModels.includes(selectedModel.id)) {
          restartModel(selectedModel.id, provider.provider)
        }
      })
      .catch((error) => {
        console.error('Failed to check active models:', error)
      })
  }

  const contextControllerProps = (contextSetting?.controller_props ??
    {}) as NumericControllerProps
  const currentContext = contextValue || 0
  const sliderMin = Math.max(1, Number(contextControllerProps.min) || 1024)
  const sliderMax = Math.max(sliderMin, currentContext, maxContext || 0)
  const sliderStep = Math.max(1, Number(contextControllerProps.step) || 1024)

  const commit = (value: string | boolean | number) => {
    if (!available || !provider || !selectedModel || !contextSetting) return
    const modelIndex = provider.models.findIndex(
      (model) => model.id === selectedModel.id
    )
    if (modelIndex === -1) return

    const updatedModels = [...provider.models]
    if (spark) {
      const sparkOverrides = { ...selectedModel.sparkOverrides }
      if (String(value) === spark.flags['--ctx-size'])
        delete sparkOverrides['--ctx-size']
      else sparkOverrides['--ctx-size'] = String(value)
      updatedModels[modelIndex] = { ...selectedModel, sparkOverrides }
    } else {
      updatedModels[modelIndex] = {
        ...selectedModel,
        settings: {
          ...selectedModel.settings,
          ctx_len: {
            ...contextSetting,
            controller_props: {
              ...contextSetting.controller_props,
              value,
            },
          },
          // Chosen by hand, so every load sends it, the old default included.
          [CTX_LEN_USER_SET_KEY]: ctxLenUserSetSetting(),
        },
      } as Model
    }

    updateProvider(provider.provider, { models: updatedModels })

    serviceHub
      .models()
      .getActiveModels()
      .then((activeModels) => {
        if (activeModels.includes(selectedModel.id)) {
          restartModel(selectedModel.id, provider.provider)
        }
      })
      .catch((error) => {
        console.error('Failed to check active models:', error)
      })
  }

  return {
    available,
    provider,
    selectedModel,
    contextSetting,
    strataMax: selectedModel && strataLimit?.model === selectedModel ? strataLimit.max : undefined,
    recommendedContext:
      selectedModel && deviceContext?.key === `${selectedProvider}::${selectedModel.id}`
        ? deviceContext.plan?.recommendedCtx
        : undefined,
    /**
     * The largest window this device holds for the model, from the core's
     * context plan, and the training maximum when the device holds less;
     * `undefined` without a plan (an older core).
     */
    deviceLimit:
      available &&
      selectedModel &&
      deviceContext?.key === `${selectedProvider}::${selectedModel.id}`
        ? deviceContextLimit(deviceContext.plan, deviceContext.trainedMax)
        : undefined,
    draft,
    setDraft,
    commit,
    sliderMin,
    sliderMax,
    sliderStep,
    fitAvailable,
    fitEnabled,
    setFit,
  }
}
