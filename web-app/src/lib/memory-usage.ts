import type { SystemUsage } from '@/hooks/useHardware'

/** Hardware capacity is in MiB. Live providers report used and total in the
 * same unit, which can differ from the unit of the hardware inventory. */
export function memoryUsageInMiB(totalMiB: number, sample: SystemUsage) {
  if (!Number.isFinite(totalMiB) || totalMiB <= 0) return null
  const sampleTotal = sample.total_memory ?? totalMiB
  const sampleUsed = sample.used_memory
  if (
    !Number.isFinite(sampleTotal) ||
    sampleTotal <= 0 ||
    !Number.isFinite(sampleUsed) ||
    sampleUsed < 0 ||
    sampleUsed > sampleTotal
  )
    return null
  return { total: totalMiB, used: (sampleUsed / sampleTotal) * totalMiB }
}
