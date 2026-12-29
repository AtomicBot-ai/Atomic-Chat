import { isEngineExcluded } from '@/lib/platform/engine'
import { isAtomicV5Quant } from '@/lib/atomic-engine-model-id'
import {
  parseHubFileUrl,
  prismCatalogRequest,
  routeForVerdict,
} from '@/lib/model-setup'
import {
  BACKEND_BUILD_UNAVAILABLE,
  type CoreCallError,
  type ModelSetupService,
} from '@/services/model-setup/types'
import { LOCAL_LLAMACPP_PROVIDER } from '@/lib/utils'
import type { EngineId, EngineVersions } from '@/services/engines/types'
import type { HardwareModel } from './hardware-models'
import type { OnboardingChoice } from '@/stores/onboarding-store'

export type FirstRunEngine =
  | 'llamacpp-upstream'
  | 'llamacpp'
  | 'atomic-prism'
  | 'mlx'
  | 'atomic-engine'
  | 'vllm'
  | 'sglang'
  | 'tensorrt-llm'
  | HardwareModel['provider']
export type EngineOption = {
  id: FirstRunEngine
  description:
    | 'managed'
    | 'bundled'
    | 'gpu'
    | 'prism'
    | 'mlx'
    | 'atomic'
    | HardwareModel['provider']
  managedRevision?: string
  hardwareModel?: HardwareModel
  /** A validated build for this host. MLX uses the managed engine installer. */
  install?: string
  downloadBytes?: number
  hardware?: string
}
export function fitsBundledEngine(choice: OnboardingChoice | null) {
  return (
    !choice ||
    choice.provider === LOCAL_LLAMACPP_PROVIDER ||
    choice.provider === 'llamacpp'
  )
}

/** Resolve the exact quant in a Prism family, including ordinary GGUFs from the same repo. */
export async function resolvePrismFile(
  service: ModelSetupService,
  url: string
) {
  const file = parseHubFileUrl(url)
  if (!file || !service.isSupported()) return { provider: 'atomic-prism' }
  const verdict = await service.checkCompatibility({
    ...file,
    provider: 'atomic-prism',
  })
  const route = routeForVerdict(verdict)
  if (route === 'refuse') throw new Error(verdict.reason)
  if (route === 'download' && verdict.outcome === 'compatible')
    return { provider: LOCAL_LLAMACPP_PROVIDER }
  if (
    verdict.outcome === 'engine_required' ||
    verdict.outcome === 'engine_update_required'
  ) {
    const catalog = await service
      .prismCatalog(prismCatalogRequest(verdict))
      .catch((error: unknown) => {
        if ((error as CoreCallError | null)?.code === BACKEND_BUILD_UNAVAILABLE)
          return null
        throw error
      })
    return {
      provider: 'atomic-prism',
      prismBuild: catalog?.recommended ?? null,
    }
  }
  return { provider: 'atomic-prism' }
}

export function onboardingEngines({
  choice,
  engines,
  providers,
  gpu,
  appleSilicon,
  atomicSupported,
  hardwareModels = [],
}: {
  choice: OnboardingChoice | null
  engines: Partial<Record<EngineId, EngineVersions>>
  providers: string[]
  hardwareModels?: readonly HardwareModel[]
  atomicSupported: boolean
  gpu: { recommendedCategory: string; recommendedBackend: string } | null
  appleSilicon: boolean
}): EngineOption[] {
  const options: EngineOption[] = []
  for (const entry of hardwareModels) {
    if (
      choice &&
      providers.includes(entry.provider) &&
      !options.some((row) => row.id === entry.provider)
    )
      options.push({
        id: entry.provider,
        description: entry.provider,
        hardwareModel: entry,
      })
  }
  const offer = (
    id: FirstRunEngine,
    description: EngineOption['description']
  ) => {
    const builds = engines[id]
    if (isEngineExcluded(id) || !providers.includes(id) || !builds) return
    if (builds.active) options.push({ id, description })
    else if (builds.latest)
      options.push({
        id,
        description,
        install: `${builds.latest.version}/${builds.latest.variant}`,
      })
  }
  if (fitsBundledEngine(choice)) {
    if (gpu)
      options.push({
        id: LOCAL_LLAMACPP_PROVIDER,
        description: 'gpu',
        hardware: gpu.recommendedCategory,
        install: gpu.recommendedBackend,
      })
    options.push({ id: LOCAL_LLAMACPP_PROVIDER, description: 'bundled' })
    // An active build lists its full matrix even if the current catalog
    // withdrew a v5 file. Existing library entries remain usable offline.
    const needsSelection =
      choice?.source === 'download' && choice.matchIds.some(isAtomicV5Quant)
    if (
      (atomicSupported && (!needsSelection || choice?.atomicEngineFile)) ||
      (choice?.atomicEngineFile && !engines['atomic-engine']?.active)
    )
      offer('atomic-engine', 'atomic')
  } else if (choice?.provider === 'mlx' && appleSilicon) offer('mlx', 'mlx')
  else if (
    choice?.provider === 'atomic-prism' &&
    providers.includes('atomic-prism')
  ) {
    if (choice.prismBuild === undefined) offer('atomic-prism', 'prism')
    else if (choice.prismBuild) {
      const active = engines['atomic-prism']?.active
      const installed =
        active && choice.prismBuild === `${active.version}/${active.variant}`
      options.push({
        id: 'atomic-prism',
        description: 'prism',
        ...(!installed && { install: choice.prismBuild }),
      })
    }
  }
  return options
}
