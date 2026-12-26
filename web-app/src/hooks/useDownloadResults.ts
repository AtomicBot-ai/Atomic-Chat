import { create } from 'zustand'
import type { EngineUpdateOffer } from '@/lib/engineUpdateOffer'
import type { PullModelOptions } from '@/services/models/types'
import { classifyDownloadFailure } from '@/lib/telemetry'

// Session only. Re-read credentials on retry and keep finished operations out
// of the active queue, byte totals and interrupted-download journal.
export type RetryTarget =
  | {
      kind: 'model'
      path: string
      projector?: string
      origin?: string
      options: PullModelOptions
      skipVerification: boolean
      resume: boolean
    }
  | { kind: 'mlx'; repo: string; revision?: string; resume: boolean }
  | { kind: 'engine'; offer: EngineUpdateOffer }

export type DownloadResult = {
  id: string
  registeredId?: string
  failure?: { reason: 'network' | 'disk'; target: RetryTarget }
}

export const useDownloadResults = create<{ results: DownloadResult[] }>(() => ({
  results: [],
}))

export function dismissResult(id: string) {
  const matches = (item: DownloadResult) =>
    item.id === id || item.registeredId === id
  useDownloadResults.setState((state) =>
    state.results.some(matches)
      ? { results: state.results.filter((item) => !matches(item)) }
      : state
  )
}

export function recordReady(id: string, registeredId?: string) {
  useDownloadResults.setState(({ results }) => ({
    results: [
      { id, ...(registeredId && registeredId !== id ? { registeredId } : {}) },
      ...results.filter((item) => item.id !== id && !item.failure).slice(0, 4),
      ...results.filter((item) => item.id !== id && item.failure),
    ],
  }))
}

export function recordFailure(
  id: string,
  message: string,
  target: RetryTarget
) {
  const cause = classifyDownloadFailure(message)
  if (cause === 'cancelled') return
  const diskFull =
    cause === 'disk_full' ||
    /\bENOSPC\b|no space left on device|not enough disk space/i.test(message)
  const network =
    cause === 'network' ||
    cause === 'proxy' ||
    /\boffline\b|no data received/i.test(message)
  const reason = diskFull ? 'disk' : network ? 'network' : undefined
  if (!reason) return
  useDownloadResults.setState(({ results }) => ({
    results: [
      { id, failure: { reason, target } },
      ...results.filter((item) => item.id !== id),
    ],
  }))
}
