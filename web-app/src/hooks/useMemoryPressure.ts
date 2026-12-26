import { create } from 'zustand'

export const MEMORY_CRITICAL_PERCENT = 95
const RECOVERY_PERCENT = 90
const CRITICAL_FOR_MS = 10_000
const MAX_SAMPLE_GAP_MS = 9_000

type Pressure = 'normal' | 'warning' | 'critical'
export const useMemoryPressureLevel = create<{ pressure: Pressure }>(() => ({
  pressure: 'normal',
}))

let highSince: number | null = null
let lastSampleAt: number | null = null

/** Share the indicator's samples with the notice, including across sidebar folds. */
export function reportMemorySample(percent: number | null, now = Date.now()) {
  const { pressure } = useMemoryPressureLevel.getState()
  const continuous =
    lastSampleAt !== null &&
    now >= lastSampleAt &&
    now - lastSampleAt <= MAX_SAMPLE_GAP_MS
  lastSampleAt = percent === null ? null : now
  if (!continuous || percent === null || percent < MEMORY_CRITICAL_PERCENT)
    highSince = null
  if (percent !== null && percent >= MEMORY_CRITICAL_PERCENT) highSince ??= now
  const sustained = highSince !== null && now - highSince >= CRITICAL_FOR_MS
  const next =
    percent === null || percent < RECOVERY_PERCENT
      ? 'normal'
      : sustained || (continuous && pressure === 'critical')
        ? 'critical'
        : 'warning'
  if (next !== pressure) useMemoryPressureLevel.setState({ pressure: next })
}
