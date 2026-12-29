import type { OptimalBackendCacheRecord } from '@/hooks/useBackendUpdater'
import { useHardware } from '@/hooks/useHardware'
import { useModelProvider } from '@/hooks/useModelProvider'
import { ExtensionManager } from '@/lib/extension'
import { checkAtomicEngineModel } from '@/lib/hub-model-engines'
import { matchesAtomicQuant } from '@/lib/atomic-engine-model-id'
import {
  LOCAL_LLAMACPP_EXTENSION_NAME,
  LOCAL_LLAMACPP_PROVIDER,
} from '@/lib/utils'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'
import type { OnboardingChoice } from '@/stores/onboarding-store'
import {
  fitsBundledEngine,
  onboardingEngines,
  type EngineOption,
} from './engines'
import { hardwareChoiceAvailable } from './hardware-models'

type Probe = {
  refreshOptimalBackendCache?: () => Promise<OptimalBackendCacheRecord | null>
}

export async function recommendedLlama(): Promise<EngineOption> {
  const id = LOCAL_LLAMACPP_PROVIDER
  if (IS_WINDOWS || IS_LINUX) {
    try {
      const probe = ExtensionManager.getInstance().getByName(
        LOCAL_LLAMACPP_EXTENSION_NAME
      ) as Probe | undefined
      const result = await probe?.refreshOptimalBackendCache?.()
      if (
        result?.detectionKind === 'gpu' &&
        result.recommendedBackend &&
        result.recommendedBackend !== result.currentBackend
      ) {
        return { id, description: 'gpu', install: result.recommendedBackend }
      }
    } catch {
      // The bundled backend works offline and without a completed GPU probe.
    }
  }
  return { id, description: 'bundled' }
}

// ROCm adds about 1 GB on disk. Offer the existing build alongside it so
// even Simple setup waits for an explicit choice before starting the install.
function llamaOptions(recommended: EngineOption): EngineOption[] {
  if (!recommended.install?.includes('rocm')) return [recommended]
  return [recommended, { id: recommended.id, description: 'bundled' }]
}

export async function resolveEngines(
  choice: OnboardingChoice,
  simple: boolean,
  llama: Promise<EngineOption>
) {
  const compatible = fitsBundledEngine(choice)
  if (simple && compatible) return llamaOptions(await llama)
  const providers = useModelProvider.getState().providers
  const native = choice.hardwareModels ?? []
  const checks = native.map(async (entry) => {
    const installed =
      choice.source === 'library' && entry.provider === choice.provider
    return (await hardwareChoiceAvailable(entry, installed).catch(() => false))
      ? [entry]
      : []
  })
  const [, hardware, gguf] = await Promise.all([
    useEngineVersionsStore.getState().refresh(),
    Promise.all(checks),
    compatible ? llama : null,
  ])
  const { engines } = useEngineVersionsStore.getState()
  const arch = useHardware.getState().hardwareData.cpu.arch
  const atomicSupported =
    compatible &&
    !!engines['atomic-engine']?.active &&
    (await checkAtomicEngineModel(choice.modelId)
      .then(({ quants }) => matchesAtomicQuant(quants, choice.matchIds))
      .catch(() => false))
  const rows = onboardingEngines({
    choice,
    engines,
    providers: providers.map((p) => p.provider),
    hardwareModels: hardware.flat(),
    gpu: null,
    atomicSupported,
    appleSilicon:
      IS_MACOS && (IS_ARM64 || arch === 'arm64' || arch === 'aarch64'),
  })
  // A size from another version or variant would misstate the download.
  const withSize = (row: EngineOption): EngineOption => {
    const versions = engines[row.id]
    const latest = versions?.latest
    if (!row.install || !latest?.download_bytes) return row
    if (row.install !== latest.version + '/' + latest.variant) return row
    if (
      versions?.builds?.some(
        (build) =>
          build.version === latest.version && build.variant === latest.variant
      )
    )
      return row
    return { ...row, downloadBytes: latest.download_bytes }
  }
  if (!gguf) return rows.map(withSize)
  const alternatives = rows.filter((row) => row.id !== gguf.id)
  const turbo = engines.llamacpp
  if (
    providers.some((p) => p.provider === 'llamacpp') &&
    (turbo?.active || turbo?.latest)
  ) {
    const latest = turbo.latest
    alternatives.push({
      id: 'llamacpp',
      description: 'bundled',
      ...(!turbo.active &&
        latest && { install: latest.version + '/' + latest.variant }),
    })
  }
  return [...llamaOptions(gguf), ...alternatives].map(withSize)
}
