import type { HardwareTierInput } from './hardware-tier'
import {
  sparkProfiles,
  type SparkProfile,
  type SparkValues,
} from './rtx-spark-profiles'

export function sparkMemory(hw: HardwareTierInput) {
  if (
    hw.os_type !== 'windows' ||
    !/^(?:aarch64|arm64)$/i.test(hw.cpu?.arch ?? '')
  )
    return undefined

  const spark = /\b(?:RTX\s+Spark|NVIDIA\s+N1X)\b/i
  const gpu = hw.gpus?.find((g) => spark.test(g.name ?? ''))
  const named = !!gpu || spark.test(hw.cpu?.name ?? '')
  const visible = hw.total_memory ?? 0
  if (!named) {
    // Older hardware snapshots can identify NVIDIA only by vendor or API.
    const anonymousNvidia = hw.gpus?.some(
      (g) =>
        (!g.name || /^NVIDIA$/i.test(g.name)) &&
        (g.nvidia_info ||
          g.vendor?.toUpperCase() === 'NVIDIA' ||
          g.vulkan_info?.vendor_id === 0x10de)
    )
    if (!anonymousNvidia || visible < 40 * 1024) return undefined
  }

  // On N1X, Windows may see only 32 GiB of a 64 GiB system. If CIM is
  // unavailable, use the named GPU's recipe budget as a lower bound.
  const vram = gpu?.total_memory ?? 0
  const minimum = vram >= 78 * 1024 ? 128 : vram >= 28 * 1024 ? 64 : 48
  const ram =
    named && hw.installed_memory
      ? hw.installed_memory / 1024
      : Math.max(visible / 1024, minimum)
  return ram >= 96 ? 128 : ram >= 56 ? 64 : 48
}

export function sparkOffers(memory: number) {
  return sparkProfiles.filter((p) => p.bucket === memory || p.bucket === 0)
}

export function installedSparkProfile(
  memory: number | undefined,
  provider: string,
  model?: Pick<Model, 'id' | 'rtxSparkRecipe'> | null
) {
  if (!memory || provider !== 'llamacpp-upstream' || !model?.rtxSparkRecipe)
    return
  return sparkOffers(memory).find(
    (p) =>
      p.recipe === model.rtxSparkRecipe &&
      p.id === model.id.replaceAll('\\', '/')
  )
}

export const samplingFlags: Record<string, string> = {
  '--temp': 'temperature',
  '--top-p': 'top_p',
  '--top-k': 'top_k',
  '--min-p': 'min_p',
  '--presence-penalty': 'presence_penalty',
  '--repeat-penalty': 'repeat_penalty',
  '--frequency-penalty': 'frequency_penalty',
  '--repeat-last-n': 'repeat_last_n',
}

export function sparkSampling(p: SparkProfile, values: SparkValues = {}) {
  const flags = { ...p.flags, ...values }
  return Object.fromEntries(
    Object.entries(samplingFlags).flatMap(([flag, key]) =>
      flags[flag] == null ? [] : [[key, Number(flags[flag])]]
    )
  )
}
