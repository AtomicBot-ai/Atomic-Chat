import type { StrataModelDescriptor } from '@atomic-chat/core/contracts'
import type { HardwareProfile } from '@/lib/hardware-tier'
import { DEFAULT_STRATA_QWEN38 } from '@/services/strata/catalog'

// Only the original Flash Next DFlash2 recipes. Swift, Coder and ready packs
// share the qwen38 family but use different checkpoints or memory plans.
const compact = ['q2-0-dflash2']
const balanced = ['iq2-xs-dflash2', ...compact]
const standard = [DEFAULT_STRATA_QWEN38, ...balanced]
const large = ['iq3-s-dflash2', ...standard]
const none: string[] = []

export function flashNextProfiles(profile: HardwareProfile | null) {
  if (!profile || profile.sparkMemory || profile.memoryKind !== 'vram')
    return none
  // Nominal capacities allow for memory reserved by the OS and GPU driver.
  const gpu = Math.round((profile.dedicatedVramMib ?? profile.vramMib) / 1024)
  const ram = Math.round(profile.systemRamMib / 1024)
  if (gpu < 8 || ram < 16) return none
  if (gpu >= 24 && ram >= 64) return large
  if (gpu >= 16 && ram >= 32) return standard
  if (gpu >= 12 && ram >= 24) return balanced
  return compact
}

// Before engine installation the core returns no estimates. Bound its CUDA
// packing plan with a second copy of the weights and 10 GiB for dense tensors,
// draft conversion, metadata and scratch space. The core rechecks after install.
export function flashNextDiskBytes(descriptor: StrataModelDescriptor) {
  const weights = descriptor.files.reduce(
    (total, file) => total + (file.role === 'weights' ? file.size : 0),
    0
  )
  return descriptor.requirements.download_bytes + weights + 10 * 1024 ** 3
}
