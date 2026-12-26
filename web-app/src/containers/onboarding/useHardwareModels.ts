import { useEffect, useRef, useState } from 'react'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useModelProvider } from '@/hooks/useModelProvider'
import {
  discoverHardwareModels,
  hardwareProviders,
  matchesHardwareWeight,
  type HardwareModel,
  type HardwareRecommendationRequest,
} from '@/lib/onboarding/hardware-models'

type Host = { id: HardwareModel['provider']; installed: string[] }

export function useHardwareModels(
  weights: HardwareRecommendationRequest['weights'],
  freeBytes: number | null,
  memoryBytes: number | null,
  flashNext?: readonly string[]
) {
  const hasToken = useGeneralSetting((state) => !!state.huggingfaceToken)
  const hosts = useModelProvider((state) =>
    JSON.stringify(
      hardwareProviders.flatMap((id) => {
        const provider = state.providers.find(
          (p) => p.provider === id && p.active !== false
        )
        return provider
          ? [
              {
                id,
                installed: provider.models
                  .filter((m) => !m.missing)
                  .map((m) => m.id),
              },
            ]
          : []
      })
    )
  )
  const files = JSON.stringify(weights)
  const [results, setResults] = useState<
    Partial<Record<HardwareModel['provider'], HardwareModel[]>>
  >({})
  const pending = useRef(
    new Map<HardwareModel['provider'], Promise<HardwareModel[]>>()
  )
  useEffect(() => {
    let current = true
    const requests = new Map<
      HardwareModel['provider'],
      Promise<HardwareModel[]>
    >()
    pending.current = requests
    const catalogWeights: HardwareRecommendationRequest['weights'] =
      JSON.parse(files)
    const available: Host[] = JSON.parse(hosts)
    for (const { id, installed } of available) {
      const result = discoverHardwareModels(id, {
        installed,
        weights: catalogWeights,
        hasToken,
        freeBytes,
        memoryBytes,
        flashNext,
      }).catch(() => [])
      requests.set(id, result)
      void result.then((models) => {
        if (current) setResults((previous) => ({ ...previous, [id]: models }))
      })
    }
    return () => {
      current = false
    }
  }, [hosts, files, freeBytes, memoryBytes, hasToken, flashNext])

  const models = (JSON.parse(hosts) as Host[]).flatMap(
    ({ id }) => results[id] ?? []
  )
  // Only these engines can use the exact same GGUF. Other catalogs (e.g.
  // Microsoft's network listing) need never delay the GGUF's Continue button.
  function matchingWeights(
    url: string,
    revision?: string,
    projector?: string,
    mlxWeights?: string[]
  ) {
    const requests = [
      !mlxWeights ? pending.current.get('geniex') : undefined,
      pending.current.get('splash'),
      !mlxWeights ? pending.current.get('strata') : undefined,
    ].filter((request): request is Promise<HardwareModel[]> => !!request)
    if (!requests.length) return null
    return Promise.all(requests).then((groups) =>
      groups
        .flat()
        .filter((entry) =>
          matchesHardwareWeight(entry, url, revision, projector, mlxWeights)
        )
    )
  }
  return { models, matchingWeights }
}
