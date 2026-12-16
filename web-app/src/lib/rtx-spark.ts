import type { HardwareTierInput } from './hardware-tier'
import {
  sparkProfiles,
  type SparkProfile,
  type SparkValues,
} from './rtx-spark-profiles'

export function sparkMemory(hw: HardwareTierInput) {
  const ram = (hw.total_memory ?? 0) / 1024
  if (
    hw.os_type !== 'windows' ||
    !/^(?:aarch64|arm64)$/i.test(hw.cpu?.arch ?? '') ||
    !hw.gpus?.some(
      (gpu) =>
        gpu.nvidia_info ||
        gpu.vendor?.toUpperCase() === 'NVIDIA' ||
        gpu.vulkan_info?.vendor_id === 0x10de
    ) ||
    !(ram >= 40)
  )
    return undefined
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
