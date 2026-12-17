import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { useProviderModels } from '../useProviderModels'
import type { ProvidersService } from '@/services/providers/types'
import { seedServiceHub } from '@/test/service-hub'

// Local minimal provider type for tests
type MockModelProvider = {
  active: boolean
  provider: string
  base_url?: string
  api_key?: string
  settings: any[]
  models: any[]
}

describe('useProviderModels', () => {
  const mockProvider: MockModelProvider = {
    active: true,
    provider: 'openai',
    base_url: 'https://api.openai.com/v1',
    api_key: 'test-api-key',
    settings: [],
    models: [],
  }

  const mockModels = [
    { id: 'gpt-4', contextLength: 8192 },
    { id: 'gpt-3.5-turbo' },
    { id: 'gpt-4-turbo' },
  ]

  let fetchModelsSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
    const mockedFetch = vi.fn()
    seedServiceHub({
      providers: {
        fetchModelsFromProvider: mockedFetch,
      } as ProvidersService,
    })
    fetchModelsSpy = mockedFetch
  })

  it('should initialize with empty state', () => {
    const { result } = renderHook(() => useProviderModels())

    expect(result.current.models).toEqual([])
    expect(result.current.loading).toBe(false)
    expect(result.current.error).toBe(null)
    expect(typeof result.current.refetch).toBe('function')
  })

  it('should not fetch models when provider is undefined', () => {
    renderHook(() => useProviderModels(undefined))
    expect(fetchModelsSpy).not.toHaveBeenCalled()
  })

  it('should not fetch models when provider has no base_url', () => {
    const providerWithoutUrl = { ...mockProvider, base_url: undefined }
    renderHook(() => useProviderModels(providerWithoutUrl))
    expect(fetchModelsSpy).not.toHaveBeenCalled()
  })

  it('should fetch and sort models', async () => {
    fetchModelsSpy.mockResolvedValueOnce(mockModels)

    const { result } = renderHook(() => useProviderModels(mockProvider))

    await waitFor(() => {
      expect(result.current.models).toEqual([
        mockModels[1],
        mockModels[0],
        mockModels[2],
      ])
    })

    expect(result.current.error).toBe(null)
    expect(fetchModelsSpy).toHaveBeenCalledWith(mockProvider)
  })

  it('should clear models when switching to invalid provider', async () => {
    fetchModelsSpy.mockResolvedValueOnce(mockModels)

    const { result, rerender } = renderHook(
      ({ provider }) => useProviderModels(provider),
      { initialProps: { provider: mockProvider } }
    )

    await waitFor(
      () => {
        expect(result.current.models).toEqual([
          mockModels[1],
          mockModels[0],
          mockModels[2],
        ])
        expect(result.current.loading).toBe(false)
      },
      { timeout: 500 }
    )

    // Switch to invalid provider
    rerender({ provider: { ...mockProvider, base_url: undefined } })

    expect(result.current.models).toEqual([])
    expect(result.current.error).toBe(null)
    expect(result.current.loading).toBe(false)
  })

  it('should not refetch when provider is undefined', () => {
    const { result } = renderHook(() => useProviderModels(undefined))

    result.current.refetch()

    expect(fetchModelsSpy).not.toHaveBeenCalled()
  })
})
