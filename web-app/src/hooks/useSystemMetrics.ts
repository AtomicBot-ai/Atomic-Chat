import { useEffect, useState } from 'react'
import { modelStopKey } from '@/hooks/useAppState'
import { useHardware, type SystemUsage } from '@/hooks/useHardware'
import { useServiceHub } from '@/hooks/useServiceHub'
import { reportMemorySample } from '@/hooks/useMemoryPressure'
import { withTimeout } from '@/lib/utils'
import type { ModelProcessMemory } from '@/services/hardware/types'

export type SystemMetrics = {
  memory: { used: number; total: number } | null
  cpu: number | null
  gpu: { name: string; unifiedMemory: boolean } | null
  modelMemory: Record<string, ModelProcessMemory>
}

function usageMetrics(usage: SystemUsage | null) {
  if (!usage) return null
  const { used_memory: used, total_memory: total, cpu } = usage
  const memory =
    Number.isFinite(total) &&
    total > 0 &&
    Number.isFinite(used) &&
    used >= 0 &&
    used <= total
      ? { used, total }
      : null
  const load = Number.isFinite(cpu) && cpu >= 0 && cpu <= 100 ? cpu : null
  return memory || load !== null ? { memory, cpu: load } : null
}

export function useSystemMetrics(expanded: boolean) {
  const hub = useServiceHub()
  const paused = useHardware((s) => s.pollingPaused)
  const hardware = useHardware((s) => (s.hardwareReady ? s.hardwareData : null))
  const [usage, setUsage] = useState<ReturnType<typeof usageMetrics>>()
  const [modelMemory, setModelMemory] = useState<SystemMetrics['modelMemory']>(
    {}
  )

  useEffect(() => {
    if (!expanded)
      setModelMemory((previous) =>
        Object.keys(previous).length ? {} : previous
      )
    let generation = 0
    let interval: ReturnType<typeof setInterval>
    const update = () => {
      clearInterval(interval)
      const current = ++generation
      if (paused || document.visibilityState === 'hidden') {
        setUsage(null)
        setModelMemory({})
        reportMemorySample(null)
        return
      }

      let pending = false
      let samplingModels = false
      const readUsage = async () => {
        if (pending) return
        pending = true
        let sample = null
        try {
          sample = usageMetrics(await hub.hardware().getSystemUsage())
        } catch {
          // A failed probe invalidates the last reading.
        } finally {
          pending = false
        }
        if (generation !== current) return
        const memory = sample?.memory
        reportMemorySample(memory ? (memory.used * 100) / memory.total : null)
        setUsage(sample)
      }
      const readModels = async () => {
        if (!expanded || samplingModels) return
        samplingModels = true
        const next: SystemMetrics['modelMemory'] = {}
        try {
          const samples = await withTimeout(
            hub.hardware().getModelProcessMemory(),
            3000,
            'Model memory timeout'
          )
          for (const sample of samples) {
            if (Number.isFinite(sample.bytes) && sample.bytes > 0) {
              next[modelStopKey(sample.providerName, sample.modelId)] = sample
            }
          }
        } catch {
          // Some runtimes have no measurable host process.
        } finally {
          samplingModels = false
        }
        if (generation === current) setModelMemory(next)
      }
      const tick = () => {
        void readUsage()
        void readModels()
      }
      tick()
      interval = setInterval(tick, expanded ? 1000 : 5000)
    }
    update()
    document.addEventListener('visibilitychange', update)
    return () => {
      generation++
      clearInterval(interval)
      document.removeEventListener('visibilitychange', update)
    }
  }, [hub, expanded, paused])

  // The core reports the SoC name and no separate GPU on Apple silicon.
  const unifiedMemory =
    hardware?.os_type === 'macos' && /^(arm64|aarch64)$/.test(hardware.cpu.arch)
  const name =
    hardware?.gpus
      .map((gpu) => gpu.name)
      .filter(Boolean)
      .join(', ') || (unifiedMemory ? hardware.cpu.name : null)
  const metrics: SystemMetrics = {
    memory: usage?.memory ?? null,
    cpu: usage?.cpu ?? null,
    gpu: name ? { name, unifiedMemory } : null,
    modelMemory,
  }
  return {
    metrics,
    status: usage === undefined ? 'loading' : usage ? 'ready' : 'unavailable',
  }
}
