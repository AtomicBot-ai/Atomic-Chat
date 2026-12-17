import { activeSparkProfile } from './active-spark'
import { sparkSampling } from './rtx-spark'
import { useDsparkSelection } from '@/services/drafters'
import { useModelProvider } from '@/hooks/useModelProvider'
import { withRecommendedSampling } from '@/lib/predefinedParams'
import type { ResolvedSamplingParams } from '@/lib/samplingParams'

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
  return withUpstreamDflashSampling(
    providerId,
    settings,
    withRecommendedSampling(modelId, sampling.params, sampling.overridden),
    modelId
  )
}
