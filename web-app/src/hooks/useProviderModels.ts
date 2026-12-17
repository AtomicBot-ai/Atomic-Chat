import { useState, useEffect, useCallback, useRef } from 'react'
import type { DiscoveredModel } from '@/services/providers/types'
import { useServiceHub } from './useServiceHub'

type UseProviderModelsState = {
  models: DiscoveredModel[]
  loading: boolean
  error: string | null
  refetch: () => void
}

const modelsCache = new Map<
  string,
  { models: DiscoveredModel[]; timestamp: number }
>()
const CACHE_DURATION = 5 * 60 * 1000 // 5 minutes

export const useProviderModels = (provider?: ModelProvider): UseProviderModelsState => {
  const serviceHub = useServiceHub()
  const [models, setModels] = useState<DiscoveredModel[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const prevProviderKey = useRef<string>('')
  const requestIdRef = useRef(0)

  const fetchModels = useCallback(async () => {
    if (!provider || !provider.base_url) {
      // Clear models if provider is invalid (base_url is required, api_key is optional)
      setModels([])
      setError(null)
      setLoading(false)
      return
    }

    // Clear any previous state when starting a new fetch for a different provider
    const currentProviderKey = `${provider.provider}-${provider.base_url}`
    if (currentProviderKey !== prevProviderKey.current) {
      setModels([])
      setError(null)
      setLoading(false)
      prevProviderKey.current = currentProviderKey
    }

    const cacheKey = `${provider.provider}-${provider.base_url}`
    const cached = modelsCache.get(cacheKey)

    // Every call supersedes the one before it, a cache hit included: a request
    // still in flight for an earlier address would otherwise pass the check
    // below when it lands and replace the list just shown from the cache.
    const currentRequestId = ++requestIdRef.current

    // Check cache first
    if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
      setModels(cached.models)
      setLoading(false)
      return
    }

    setLoading(true)
    setError(null)

    try {
      const fetchedModels = await serviceHub.providers().fetchModelsFromProvider(provider)
      if (currentRequestId !== requestIdRef.current) return
      const sortedModels = [...fetchedModels].sort((a, b) => a.id.localeCompare(b.id))

      setModels(sortedModels)

      // Cache the results
      modelsCache.set(cacheKey, {
        models: sortedModels,
        timestamp: Date.now(),
      })
    } catch (err) {
      if (currentRequestId !== requestIdRef.current) return
      const errorMessage = err instanceof Error ? err.message : 'Failed to fetch models'
      setError(errorMessage)
      console.error(`Error fetching models from ${provider.provider}:`, err)
    } finally {
      if (currentRequestId === requestIdRef.current) setLoading(false)
    }
  }, [provider, serviceHub])

  const refetch = useCallback(() => {
    if (provider) {
      const cacheKey = `${provider.provider}-${provider.base_url}`
      modelsCache.delete(cacheKey)
      fetchModels()
    }
  }, [provider, fetchModels])

  useEffect(() => {
    fetchModels()
  }, [fetchModels])

  return {
    models,
    loading,
    error,
    refetch,
  }
}
