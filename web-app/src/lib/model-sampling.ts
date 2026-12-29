import { activeSparkProfile } from './active-spark'
import { atomicEngineModelId } from './atomic-engine-model-id'
import { sparkSampling } from './rtx-spark'
import { useDsparkSelection } from '@/services/drafters'
import { defaultAssistant } from '@/hooks/useAssistant'
import { useModelProvider } from '@/hooks/useModelProvider'
import { withRecommendedSampling } from '@/lib/predefinedParams'
import type { ResolvedSamplingParams } from '@/lib/samplingParams'

// Core accepts the qualified catalog id or the same id without its publisher.
export function atomicDflashProfile(provider: string, modelId: string) {
  if (provider !== 'atomic-engine') return
  const id = atomicEngineModelId(modelId).replace(/^AtomicChat\//, '')
  if (/^NemoChonk-Nano-95B-A7B-Preview-(IQ2_M|Q4_K_M|MXFP4_MOE)$/.test(id))
    return 'nemochonk'
  if (/^Muse-Glimmer-1\.5-30B-(IQ4_XS|GSQ-RCO-7460M-IQ2_XXS_XS)$/.test(id))
    return 'muse-glimmer'
}

export function servedSparkModel(provider: string, id?: string) {
  if (provider !== 'llamacpp-upstream' || !id) return
  const store = useModelProvider.getState()
  const model =
    store.getProviderByName?.(provider)?.models?.find((m) => m.id === id) ??
    (store.selectedModel?.id === id ? store.selectedModel : undefined)
  const profile = activeSparkProfile(provider, model)
  if (profile) return { profile, values: model?.sparkOverrides }
}

export function shouldSuppressToolsForUpstreamDflash(
  providerId: string,
  settings: readonly ProviderSetting[] | undefined,
  modelId = useModelProvider.getState().selectedModel?.id
): boolean {
  if (servedSparkModel(providerId, modelId)) return false
  return (
    !(modelId && useDsparkSelection.getState().ids[modelId]) &&
    providerId === 'llamacpp-upstream' &&
    settings?.some(
      (setting) =>
        setting.key === 'dflash' && setting.controller_props.value === true
    ) === true
  )
}

export function withUpstreamDflashSampling(
  providerId: string,
  settings: readonly ProviderSetting[] | undefined,
  params: Record<string, unknown>,
  modelId?: string
): Record<string, unknown> {
  if (!shouldSuppressToolsForUpstreamDflash(providerId, settings, modelId))
    return params
  return {
    ...params,
    temperature: 0,
    top_k: 1,
    repeat_penalty: 1,
    presence_penalty: 0,
    frequency_penalty: 0,
  }
}

/** Apply the actual served model's family and engine policies for both chat and pi. */
export function modelSamplingParams(
  providerId: string,
  modelId: string,
  settings: readonly ProviderSetting[] | undefined,
  sampling: ResolvedSamplingParams
) {
  const spark = servedSparkModel(providerId, modelId)
  if (spark) return sparkSampling(spark.profile, spark.values)
  if (atomicDflashProfile(providerId, modelId)) {
    const params = { ...sampling.params }
    // The local fetch merges saved assistant parameters after SDK serialization.
    // Only the transport may supply tool schemas or choose a tool for this turn.
    for (const key of ['tools', 'tool_choice', 'parallel_tool_calls', 'functions', 'function_call'])
      delete params[key]
    // Older assistants could save zero. Native divides by this penalty.
    for (const key of ['repeat_penalty', 'repetition_penalty']) {
      const value = params[key]
      if (
        value === 0 ||
        (typeof value === 'string' && value.trim() && Number(value) === 0)
      )
        params[key] = 1
    }
    // Greedy skips all probability filters, including those saved before
    // sampling_overridden existed. Only apply it to untouched settings.
    const untouched = [
      'temperature',
      'top_p',
      'top_k',
      'min_p',
      'repeat_penalty',
    ].every(
      (key) =>
        params[key] === undefined || params[key] === defaultAssistant.parameters[key]
    )
    if (
      !sampling.overridden &&
      untouched &&
      params.repetition_penalty === undefined &&
      !params.presence_penalty &&
      !params.frequency_penalty
    )
      return { ...params, temperature: 0, repeat_penalty: 1 }
    return params
  }
  return withUpstreamDflashSampling(
    providerId,
    settings,
    withRecommendedSampling(modelId, sampling.params, sampling.overridden),
    modelId
  )
}
