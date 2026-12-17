import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  registry: { error: null as string | null, refresh: vi.fn() },
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
  deletedModels: [] as string[],
}))

vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('@/stores/provider-registry-store', () => ({
  useProviderRegistryStore: { getState: () => mocks.registry },
}))
vi.mock('@/hooks/useModelProvider', () => ({
  useModelProvider: {
    getState: () => ({
      getProviderByName: () => undefined,
      deletedModels: mocks.deletedModels,
    }),
  },
}))

import { refreshProviderModels } from '../refresh-provider-models'

const provider = {
  provider: 'my-vllm',
  base_url: 'http://127.0.0.1:8000/v1',
  models: [],
} as unknown as ProviderObject

const run = (listing: Model[], models: Model[] = []) => {
  const updateProvider = vi.fn()
  const fetchModelsFromProvider = vi.fn().mockResolvedValue(listing)
  return refreshProviderModels({
    provider: { ...provider, models },
    serviceHub: {
      providers: () => ({
        getProviders: async () => [],
        fetchModelsFromProvider,
      }),
    } as never,
    setProviders: vi.fn(),
    updateProvider,
    t: (key) => key,
  }).then(() => ({ updateProvider, fetchModelsFromProvider }))
}

describe('refreshProviderModels with the registry unreachable', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.registry.error = 'registry unreachable'
    mocks.deletedModels = []
  })

  it("still asks the provider's own endpoint and adds what it lists", async () => {
    const { updateProvider, fetchModelsFromProvider } = await run([
      { id: 'served-model' },
    ])

    expect(fetchModelsFromProvider).toHaveBeenCalledTimes(1)
    expect(updateProvider.mock.calls[0]?.[1].models).toEqual([
      expect.objectContaining({
        id: 'served-model',
        capabilities: ['completion', 'tools'],
      }),
    ])
    expect(mocks.toast.success).toHaveBeenCalledTimes(1)
    expect(mocks.toast.error).not.toHaveBeenCalled()
  })

  it('refreshes context for an existing id without replacing user settings', async () => {
    const saved = {
      id: 'served-model',
      displayName: 'Custom',
      capabilities: ['tools'],
      settings: {
        ctx_len: { controller_props: { value: 65536 } } as ProviderSetting,
      },
    }
    const { updateProvider } = await run(
      [{ id: saved.id, contextLength: 262144 }],
      [saved]
    )
    expect(updateProvider.mock.calls[0]?.[1].models).toEqual([
      { ...saved, contextLength: 262144 },
    ])
    expect(mocks.toast.success).not.toHaveBeenCalled()
  })

  it('says the registry could not be asked when nothing new turned up', async () => {
    await run([])

    expect(mocks.toast.warning.mock.calls[0]?.[1]).toEqual({
      description: 'registry unreachable',
    })
    expect(mocks.toast.success).not.toHaveBeenCalled()
  })
})

describe('refreshProviderModels with deleted models', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.registry.error = null
    mocks.deletedModels = ['deleted-model']
  })

  it('does not bring back a model the user deleted while the endpoint still lists it', async () => {
    const { updateProvider } = await run([
      { id: 'deleted-model' },
      { id: 'served-model' },
    ])

    expect(
      updateProvider.mock.calls[0]?.[1].models.map((m: Model) => m.id)
    ).toEqual(['served-model'])
  })

  it('reports no new models when the endpoint only lists deleted ones', async () => {
    const { updateProvider } = await run([{ id: 'deleted-model' }])

    expect(updateProvider).not.toHaveBeenCalled()
    expect(mocks.toast.success.mock.calls[0]?.[1]).toEqual({
      description: 'providers:noNewModels',
    })
  })
})
