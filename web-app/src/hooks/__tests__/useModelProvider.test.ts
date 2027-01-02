import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useModelProvider } from '../useModelProvider'
import { openAIProviderSettings } from '@/constants/providers'
import type { PathService } from '@/services/path/types'
import { seedServiceHub } from '@/test/service-hub'

vi.mock('@/services/provider-registry', async (original) => {
  const { BASELINE_PROVIDERS } = await import('@/constants/providers')
  return {
    ...(await original<typeof import('@/services/provider-registry')>()),
    getProvidersOrFallback: async () => ({ providers: BASELINE_PROVIDERS, source: 'baseline' }),
  }
})

// Mock the localStorage key constants
vi.mock('@/constants/localStorage', () => ({
  localStorageKey: {
    modelProvider: 'jan-model-provider',
  },
}))

// Mock localStorage
const localStorageMock = {
  getItem: vi.fn(() => null),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  clear: vi.fn(),
  length: 0,
  key: vi.fn(() => null),
}
Object.defineProperty(window, 'localStorage', {
  value: localStorageMock,
  writable: true,
})

describe('useModelProvider - displayName functionality', () => {
  beforeEach(() => {
    seedServiceHub({
      path: {
        sep: () => '/',
      } as PathService,
    })
    // Reset the mock implementations instead of clearing them
    localStorageMock.getItem.mockReturnValue(null)
    localStorageMock.setItem.mockClear()
    localStorageMock.removeItem.mockClear()
    localStorageMock.clear.mockClear()

    // Reset Zustand store to default state
    act(() => {
      useModelProvider.setState({
        providers: [],
        selectedProvider: 'llamacpp',
        selectedModel: null,
        deletedModels: [],
      })
    })
  })

  it('resolves DeepSeek aliases only for atomic-engine and keeps Uncensored v2 separate', () => {
    const id = 'AtomicChat/DeepSeek-V4.1-Flash-1214-Uncensored-GSQ-RCO-v2-IQ2_XS'
    const alias = id.split('/')[1].replace('4.1', '4_1')
    const standard = id.replace('Uncensored-GSQ-RCO-v2-', 'GSQ-RCO-')
    const previous = id.replace('v2-', '')
    const models = [previous, standard, alias].map((id) => ({ id })) as Model[]
    const provider = { provider: 'atomic-engine', active: true, settings: [], models } as ModelProvider
    useModelProvider.setState({
      providers: [provider, { ...provider, provider: 'llamacpp-upstream' }],
    })
    const store = useModelProvider.getState()
    expect(store.selectModelProvider('llamacpp-upstream', id)).toBeUndefined()
    expect(store.selectModelProvider('atomic-engine', id)?.id).toBe(alias)
    expect(store.getModelBy(id)?.id).toBe(alias)
    store.updateProvider('atomic-engine', { models: [...models, { id } as Model] })
    expect(store.getModelBy(id)?.id).toBe(id)
    store.updateProvider('atomic-engine', { models: models.slice(0, 2) })
    expect(useModelProvider.getState().selectedModel).toBeNull()
  })

  it('requires fresh atomic-engine tools on restore and drops them on downgrade', () => {
    const selectedModel = { id: 'nano', capabilities: ['reasoning', 'tools'] }
    const provider = {
      provider: 'atomic-engine', active: true, persist: true, settings: [],
      models: [selectedModel],
    }
    const restored = useModelProvider.persist.getOptions().merge!({
      providers: [provider, { ...provider, provider: 'llamacpp-upstream' }],
      selectedProvider: provider.provider,
      selectedModel,
    }, useModelProvider.getState())
    expect(restored.providers[0].models[0].capabilities).toEqual(['reasoning'])
    expect(restored.providers[1].models[0].capabilities).toContain('tools')
    expect(restored.selectedModel?.capabilities).toEqual(['reasoning'])
    useModelProvider.setState(restored)
    useModelProvider.getState().setProviders([provider])
    expect(useModelProvider.getState().selectedModel?.capabilities).toContain('tools')
    useModelProvider.getState().setProviders([restored.providers[0]])
    expect(useModelProvider.getState().selectedModel?.capabilities).toEqual(['reasoning'])
  })

  it('refreshes only the exact selected Splash binding when two owners share a model ID', () => {
    const binding = {
      model_id: 'fixtures/shared', variant_id: 'q4', fingerprint: 'original',
      release_id: 'fixture',
      owner: { provider: 'splash' as const, model_id: 'first', variant_id: 'q4' },
    }
    const selected = { id: binding.model_id, splash: binding, displayName: 'First name' }
    const samePublicId = {
      id: binding.model_id,
      splash: { ...binding, fingerprint: 'other', owner: { ...binding.owner, model_id: 'second' } },
    }
    const provider = {
      provider: 'splash', active: true, persist: true, settings: [],
      models: [selected, samePublicId],
    } as ModelProvider
    useModelProvider.setState({ providers: [provider], selectedProvider: 'splash', selectedModel: selected })
    const prepared = { ...selected, splash: { ...binding, fingerprint: 'replacement' } }
    useModelProvider.getState().setProviders([{ ...provider, models: [samePublicId, prepared] }])
    expect(useModelProvider.getState().selectedModel?.splash).toEqual(prepared.splash)
    expect(useModelProvider.getState().providers[0].models[0].displayName).toBeUndefined()
    useModelProvider.getState().setProviders([{ ...provider, models: [samePublicId] }])
    expect(useModelProvider.getState().selectedModel).toBeNull()
    expect(useModelProvider.getState().providers[0].models[0].splash).toEqual(samePublicId.splash)
  })

  it('should handle models without displayName property', () => {
    const { result } = renderHook(() => useModelProvider())

    const provider = {
      provider: 'llamacpp',
      active: true,
      models: [
        {
          id: 'test-model.gguf',
          capabilities: ['completion'],
        },
      ],
      settings: [],
    } as any

    // First add the provider, then update it (since updateProvider only updates existing providers)
    act(() => {
      result.current.addProvider(provider)
    })

    const updatedProvider = result.current.getProviderByName('llamacpp')
    expect(updatedProvider?.models[0].displayName).toBeUndefined()
    expect(updatedProvider?.models[0].id).toBe('test-model.gguf')
  })

  it('should preserve displayName when merging providers in setProviders', () => {
    const { result } = renderHook(() => useModelProvider())

    // First, set up initial state with displayName via direct state manipulation
    // This simulates the scenario where a user has already customized a display name
    act(() => {
      useModelProvider.setState({
        providers: [
          {
            provider: 'llamacpp',
            active: true,
            models: [
              {
                id: 'test-model.gguf',
                displayName: 'My Custom Model',
                capabilities: ['completion'],
              },
            ],
            settings: [],
          },
        ] as any,
        selectedProvider: 'llamacpp',
        selectedModel: null,
        deletedModels: [],
      })
    })

    // Now simulate setProviders with fresh data (like from server refresh)
    const freshProviders = [
      {
        provider: 'llamacpp',
        active: true,
        persist: true,
        models: [
          {
            id: 'test-model.gguf',
            capabilities: ['completion'],
            // Note: no displayName in fresh data
          },
        ],
        settings: [],
      },
    ] as any

    act(() => {
      result.current.setProviders(freshProviders)
    })

    // The displayName should be preserved from existing state
    const provider = result.current.getProviderByName('llamacpp')
    expect(provider?.models[0].displayName).toBe('My Custom Model')
  })

  it('keeps a provider’s media models when a refresh rebuilds the list', () => {
    const { result } = renderHook(() => useModelProvider())
    const media = {
      image_api: 'openai-images',
      models: [{ id: 'gpt-image-2', kind: 'image' }],
    }
    act(() => {
      useModelProvider.setState({
        providers: [
          {
            provider: 'openai',
            active: true,
            api_key: 'sk-test',
            models: [{ id: 'gpt-5', capabilities: ['completion'] }],
            settings: [],
            media,
          },
        ] as any,
      })
    })

    // The registry refresh knows nothing of what the user enabled for media.
    act(() => {
      result.current.setProviders([
        {
          provider: 'openai',
          active: true,
          models: [{ id: 'gpt-5', capabilities: ['completion'] }],
          settings: [],
        },
      ] as any)
    })

    expect(result.current.getProviderByName('openai')?.media).toEqual(media)
  })

  it('should preserve existing model settings by exact id in setProviders', () => {
    const { result } = renderHook(() => useModelProvider())

    act(() => {
      useModelProvider.setState({
        providers: [
          {
            provider: 'llamacpp',
            active: true,
            models: [
              {
                id: 'Qwen3_5-9B-IQ4_XS',
                capabilities: ['completion'],
                settings: {
                  ctx_len: {
                    controller_props: {
                      value: 48000,
                    },
                  },
                },
              },
            ],
            settings: [],
          },
        ] as any,
        selectedProvider: 'llamacpp',
        selectedModel: null,
        deletedModels: [],
      })
    })

    const freshProviders = [
      {
        provider: 'llamacpp',
        active: true,
        persist: true,
        models: [
          {
            id: 'Qwen3_5-9B-IQ4_XS',
            capabilities: ['completion'],
            settings: {
              ctx_len: {
                controller_props: {
                  value: 16384,
                },
              },
            },
          },
        ],
        settings: [],
      },
    ] as any

    act(() => {
      result.current.setProviders(freshProviders)
    })

    const provider = result.current.getProviderByName('llamacpp')
    expect(provider?.models[0].settings?.ctx_len?.controller_props?.value).toBe(
      48000
    )
  })

  it('should provide basic functionality without breaking existing behavior', () => {
    const { result } = renderHook(() => useModelProvider())

    // Test that basic provider operations work
    expect(result.current.providers).toEqual([])
    expect(result.current.selectedProvider).toBe('llamacpp')
    expect(result.current.selectedModel).toBeNull()

    // Test addProvider functionality
    const provider = {
      provider: 'openai',
      active: true,
      models: [],
      settings: [],
    } as any

    act(() => {
      result.current.addProvider(provider)
    })

    expect(result.current.providers).toHaveLength(1)
    expect(result.current.getProviderByName('openai')).toBeDefined()
  })

  it('should handle provider operations with models that have displayName', () => {
    const { result } = renderHook(() => useModelProvider())

    // Test that we can at least get and set providers with displayName models
    const providerWithDisplayName = {
      provider: 'llamacpp',
      active: true,
      models: [
        {
          id: 'test-model.gguf',
          displayName: 'Custom Model Name',
          capabilities: ['completion'],
        },
      ],
      settings: [],
    } as any

    // Set the state directly (simulating what would happen in real usage)
    act(() => {
      useModelProvider.setState({
        providers: [providerWithDisplayName],
        selectedProvider: 'llamacpp',
        selectedModel: null,
        deletedModels: [],
      })
    })

    const provider = result.current.getProviderByName('llamacpp')
    expect(provider?.models[0].displayName).toBe('Custom Model Name')
    expect(provider?.models[0].id).toBe('test-model.gguf')
  })

  it('keeps selectedModel in sync when updateProvider changes model settings', () => {
    const { result } = renderHook(() => useModelProvider())

    const provider = {
      provider: 'llamacpp',
      active: true,
      models: [
        {
          id: 'test-model.gguf',
          capabilities: ['completion'],
          settings: {
            ctx_len: {
              controller_props: {
                value: 16384,
              },
            },
          },
        },
      ],
      settings: [],
    } as any

    act(() => {
      useModelProvider.setState({
        providers: [provider],
        selectedProvider: 'llamacpp',
        selectedModel: provider.models[0],
        deletedModels: [],
      })
    })

    act(() => {
      result.current.updateProvider('llamacpp', {
        models: [
          {
            ...provider.models[0],
            settings: {
              ctx_len: {
                controller_props: {
                  value: 32768,
                },
              },
            },
          },
        ],
      } as any)
    })

    expect(
      result.current.selectedModel?.settings?.ctx_len?.controller_props?.value
    ).toBe(32768)
  })

  it('keeps selectedModel in sync when setProviders rebuilds providers', () => {
    const { result } = renderHook(() => useModelProvider())

    const provider = {
      provider: 'llamacpp',
      active: true,
      persist: true,
      models: [
        {
          id: 'test-model.gguf',
          capabilities: ['completion'],
          settings: {
            ctx_len: {
              controller_props: {
                value: 32768,
              },
            },
          },
        },
      ],
      settings: [],
    } as any

    const staleSelectedModel = {
      ...provider.models[0],
      settings: {
        ctx_len: {
          controller_props: {
            value: 16384,
          },
        },
      },
    }

    act(() => {
      useModelProvider.setState({
        providers: [provider],
        selectedProvider: 'llamacpp',
        selectedModel: staleSelectedModel,
        deletedModels: [],
      })
    })

    act(() => {
      result.current.setProviders([
        {
          ...provider,
          models: [
            {
              ...provider.models[0],
              settings: {},
            },
          ],
        },
      ] as any)
    })

    expect(
      result.current.selectedModel?.settings?.ctx_len?.controller_props?.value
    ).toBe(32768)
  })

  it.each([
    {
      name: 'subscription catalogue is removed',
      provider: {
        provider: 'chatgpt',
        active: true,
        api_key: '',
        models: [{ id: 'gpt-5.1-codex', capabilities: ['completion'] }],
        settings: [],
      },
      update: { models: [] },
    },
    {
      name: 'cloud API key is removed',
      provider: {
        provider: 'openai',
        active: true,
        api_key: 'sk-test',
        models: [{ id: 'gpt-5', capabilities: ['completion'] }],
        settings: [{ key: 'api-key' }],
      },
      update: { api_key: '' },
    },
  ])(
    'clears the provider and model together when $name',
    ({ provider, update }) => {
      const { result } = renderHook(() => useModelProvider())

      act(() => {
        useModelProvider.setState({
          providers: [provider] as ModelProvider[],
          selectedProvider: provider.provider,
          selectedModel: provider.models[0] as Model,
          deletedModels: [],
        })
        result.current.updateProvider(
          provider.provider,
          update as Partial<ModelProvider>
        )
      })

      expect(result.current.selectedModel).toBeNull()
      expect(result.current.selectedProvider).toBe('')
    }
  )

  it('clears the provider when a refresh removes the selected model', () => {
    const { result } = renderHook(() => useModelProvider())
    const provider = {
      provider: 'llamacpp-upstream',
      active: true,
      persist: true,
      models: [{ id: 'removed.gguf', capabilities: ['completion'] }],
      settings: [],
    } as ModelProvider

    act(() => {
      useModelProvider.setState({
        providers: [provider],
        selectedProvider: provider.provider,
        selectedModel: provider.models[0],
        deletedModels: [],
      })
      result.current.setProviders([{ ...provider, models: [] }])
    })

    expect(result.current.selectedModel).toBeNull()
    expect(result.current.selectedProvider).toBe('')
  })
})

describe('useModelProvider - turboquant first-registration default', () => {
  const TURBOQUANT_FLAG_KEY = 'atomic_turboquant_default_active_v1'

  beforeEach(() => {
    localStorageMock.getItem.mockReturnValue(null)
    act(() => {
      useModelProvider.setState({
        providers: [],
        selectedProvider: 'llamacpp-upstream',
        selectedModel: null,
        deletedModels: [],
      })
    })
  })

  const freshLlamacppProviders = [
    { provider: 'llamacpp', active: true, models: [], settings: [] },
    { provider: 'llamacpp-upstream', active: true, models: [], settings: [] },
  ] as any

  it('registers turboquant inactive on a fresh install (flag false), upstream active', () => {
    localStorageMock.getItem.mockImplementation((key: string) =>
      key === TURBOQUANT_FLAG_KEY ? 'false' : null
    )
    const { result } = renderHook(() => useModelProvider())

    act(() => {
      result.current.setProviders(freshLlamacppProviders)
    })

    expect(result.current.getProviderByName('llamacpp')?.active).toBe(false)
    expect(result.current.getProviderByName('llamacpp-upstream')?.active).toBe(
      true
    )
  })

  it('registers turboquant active when the flag says existing profile or is absent', () => {
    const { result } = renderHook(() => useModelProvider())

    act(() => {
      result.current.setProviders(freshLlamacppProviders)
    })

    expect(result.current.getProviderByName('llamacpp')?.active).toBe(true)
  })

  it('preserves a persisted active value regardless of the flag', () => {
    localStorageMock.getItem.mockImplementation((key: string) =>
      key === TURBOQUANT_FLAG_KEY ? 'false' : null
    )
    const { result } = renderHook(() => useModelProvider())

    act(() => {
      useModelProvider.setState({
        providers: [
          { provider: 'llamacpp', active: true, models: [], settings: [] },
        ] as any,
        selectedProvider: 'llamacpp',
        selectedModel: null,
        deletedModels: [],
      })
    })

    act(() => {
      result.current.setProviders(freshLlamacppProviders)
    })

    // The user (an existing profile) had turboquant active — the fresh-install
    // default must not flip it off.
    expect(result.current.getProviderByName('llamacpp')?.active).toBe(true)
  })
})

describe('useModelProvider - withdrawn providers', () => {
  beforeEach(() => {
    seedServiceHub({ path: { sep: () => '/' } as PathService })
    localStorageMock.getItem.mockReturnValue(null)
  })

  it('drops the Apple on-device provider an earlier version persisted, and a selection on it', () => {
    const appleModel = { id: 'apple/on-device', capabilities: ['tools'] }
    act(() => {
      useModelProvider.setState({
        providers: [
          {
            provider: 'foundation-models',
            active: true,
            persist: true,
            models: [appleModel],
            settings: [],
          },
          { provider: 'openai', active: true, models: [], settings: [] },
        ] as any,
        selectedProvider: 'foundation-models',
        selectedModel: appleModel as any,
        deletedModels: [],
      })
    })
    const { result } = renderHook(() => useModelProvider())

    act(() => {
      result.current.setProviders([
        { provider: 'llamacpp-upstream', active: true, models: [], settings: [] },
      ] as any)
    })

    expect(result.current.providers.map((p) => p.provider)).toEqual([
      'llamacpp-upstream',
      'openai',
    ])
    expect(result.current.selectedModel).toBeNull()
    expect(result.current.selectedProvider).toBe('')
  })
})

// AC-01: project indexing downloads and loads `sentence-transformer-mini`, and
// the composer ended up sending to it ("the current context does not support
// logits computation").
describe('useModelProvider - embedding models never become the selection', () => {
  const chat = { id: 'lfm2.5.gguf', capabilities: ['completion'] }
  const bundledEmbedder = { id: 'sentence-transformer-mini', capabilities: [] }
  const importedEmbedder = {
    id: 'nomic-embed-text.gguf',
    embedding: true,
    capabilities: ['embeddings'],
  }
  const upstream = {
    provider: 'llamacpp-upstream',
    active: true,
    persist: true,
    models: [chat, bundledEmbedder, importedEmbedder],
    settings: [],
  } as unknown as ModelProvider

  beforeEach(() => {
    seedServiceHub({ path: { sep: () => '/' } as PathService })
    localStorageMock.getItem.mockReturnValue(null)
    act(() => {
      useModelProvider.setState({
        providers: [upstream],
        selectedProvider: '',
        selectedModel: null,
        deletedModels: [],
      })
    })
  })

  it.each([bundledEmbedder.id, importedEmbedder.id])(
    'keeps the chat model selected when %s is asked for',
    (embedderId) => {
      const { result } = renderHook(() => useModelProvider())
      act(() => {
        result.current.selectModelProvider('llamacpp-upstream', chat.id)
      })

      let returned: Model | undefined
      act(() => {
        returned = result.current.selectModelProvider(
          'llamacpp-upstream',
          embedderId
        )
      })

      expect(returned).toBeUndefined()
      expect(result.current.selectedProvider).toBe('llamacpp-upstream')
      expect(result.current.selectedModel?.id).toBe(chat.id)
    }
  )

  it('leaves an empty composer empty when the embedder is asked for', () => {
    const { result } = renderHook(() => useModelProvider())
    act(() => {
      result.current.selectModelProvider(
        'llamacpp-upstream',
        bundledEmbedder.id
      )
    })

    expect(result.current.selectedModel).toBeNull()
    expect(result.current.selectedProvider).toBe('')
  })

  it('drops an embedder selection that an earlier build persisted', () => {
    act(() => {
      useModelProvider.setState({
        selectedProvider: 'llamacpp-upstream',
        selectedModel: bundledEmbedder as Model,
      })
    })
    const { result } = renderHook(() => useModelProvider())

    act(() => {
      result.current.setProviders([upstream])
    })

    expect(result.current.selectedModel).toBeNull()
    expect(result.current.selectedProvider).toBe('')
  })
})

describe('useModelProvider migrations', () => {
  it('migrates flash_attn setting to dropdown with default value', () => {
    const persistApi = (useModelProvider as any).persist
    const migrate = persistApi?.getOptions().migrate as
      | ((state: unknown, version: number) => any)
      | undefined

    expect(migrate).toBeDefined()

    const persistedState = {
      providers: [
        {
          provider: 'llamacpp',
          models: [],
          settings: [
            {
              key: 'flash_attn',
              controller_type: 'toggle',
              controller_props: {
                value: 'ON',
              },
            },
          ],
        },
      ],
      selectedProvider: 'llamacpp',
      selectedModel: null,
      deletedModels: [],
    }

    const migratedState = migrate!(persistedState, 5)
    const flashAttnSetting = migratedState.providers[0].settings.find(
      (setting: any) => setting.key === 'flash_attn'
    )

    expect(flashAttnSetting.controller_type).toBe('dropdown')
    expect(flashAttnSetting.controller_props.value).toBe('auto')
    expect(flashAttnSetting.controller_props.options).toEqual([
      { name: 'Auto', value: 'auto' },
      { name: 'On', value: 'on' },
      { name: 'Off', value: 'off' },
    ])
  })

  it('gives saved MiniMax M3 entries the capabilities Refresh left out, once', () => {
    const persistApi = (useModelProvider as any).persist
    const migrate = persistApi?.getOptions().migrate as
      | ((state: unknown, version: number) => any)
      | undefined

    const model = (id: string, capabilities?: string[]) => ({
      id,
      model: id,
      name: id,
      version: '1.0',
      capabilities,
    })
    const persistedState = () => ({
      providers: [
        {
          provider: 'minimax',
          settings: [],
          models: [
            model('MiniMax-M3', ['completion']),
            model('MiniMax-M3.1-Flash'),
            model('MiniMax-M2.7', ['completion']),
          ],
        },
        {
          provider: 'openai',
          settings: [],
          models: [model('MiniMax-M3', ['completion'])],
        },
      ],
      selectedProvider: 'minimax',
      selectedModel: model('MiniMax-M3', ['completion']),
      deletedModels: [],
    })

    const migrated = migrate!(persistedState(), 15)
    const caps = (provider: number, index: number) =>
      migrated.providers[provider].models[index].capabilities

    expect(caps(0, 0)).toEqual(['completion', 'tools', 'vision'])
    expect(caps(0, 1)).toEqual(['completion', 'tools', 'vision'])
    expect(migrated.selectedModel.capabilities).toEqual([
      'completion',
      'tools',
      'vision',
    ])
    // Only the two entries the table was missing, only on MiniMax.
    expect(caps(0, 2)).toEqual(['completion'])
    expect(caps(1, 0)).toEqual(['completion'])

    // Already migrated: an entry the user trimmed later keeps its choice.
    expect(
      migrate!(persistedState(), 16).providers[0].models[0].capabilities
    ).toEqual(['completion'])
  })

  it('repairs saved endpoint models and the active selection while preserving explicit capabilities', async () => {
    const discovered = {
      id: 'chat',
      model: 'chat',
      capabilities: ['completion'],
    }
    const models = [
      discovered,
      { id: 'catalog-entry', capabilities: ['completion'] },
      {
        id: 'edited',
        model: 'edited',
        capabilities: ['completion'],
        _userConfiguredCapabilities: true,
      },
    ]
    const state = {
      ...useModelProvider.getState(),
      selectedProvider: 'My endpoint',
      selectedModel: { ...discovered },
      providers: [
        { provider: 'My endpoint', models, settings: [], active: true },
        {
          provider: 'mlx',
          models: [{ ...discovered }],
          settings: [],
          active: true,
        },
      ],
    }
    const migrated = await useModelProvider.persist.getOptions().migrate!(
      state,
      16
    )
    expect(migrated.providers[0].models.map((m) => m.capabilities)).toEqual([
      ['completion', 'tools'],
      ['completion'],
      ['completion'],
    ])
    expect(migrated.providers[1].models[0].capabilities).toEqual(['completion'])
    expect(migrated.selectedModel?.capabilities).toEqual([
      'completion',
      'tools',
    ])
  })

  it('recovers a saved keyless vLLM endpoint without claiming the local engine or OpenAI', async () => {
    const id = 'served-chat'
    const model = { id, model: id, capabilities: ['completion'] }
    const saved = {
      provider: 'vllm',
      base_url: 'http://inference.lan:8000/v1',
      settings: structuredClone(openAIProviderSettings),
      models: [model],
      active: true,
    }
    const state = {
      ...useModelProvider.getState(),
      selectedProvider: 'vllm',
      selectedModel: { ...model },
      providers: [
        saved,
        { ...saved, provider: 'openai' },
        { ...saved, persist: true },
      ],
    }
    const migrated = await useModelProvider.persist.getOptions().migrate!(
      state,
      17
    )
    expect(migrated.providers[0]).toMatchObject({
      provider: 'vllm (endpoint)',
      custom_endpoint: true,
    })
    expect(migrated.providers[1].custom_endpoint).toBeUndefined()
    expect(migrated.providers[2].provider).toBe('vllm')
    expect(migrated.providers[2].custom_endpoint).toBeUndefined()
    expect(migrated.selectedProvider).toBe('vllm (endpoint)')
    expect(migrated.selectedModel?.capabilities).toContain('tools')
  })

  it('migrates Mistral provider base URL to add /v1 suffix', () => {
    const persistApi = (useModelProvider as any).persist
    const migrate = persistApi?.getOptions().migrate as
      | ((state: unknown, version: number) => any)
      | undefined

    expect(migrate).toBeDefined()

    const persistedState = {
      providers: [
        {
          provider: 'mistral',
          models: [],
          base_url: 'https://api.mistral.ai',
          settings: [
            {
              key: 'base-url',
              controller_props: {
                value: 'https://api.mistral.ai',
                placeholder: 'https://api.mistral.ai',
              },
            },
          ],
        },
      ],
      selectedProvider: 'mistral',
      selectedModel: null,
      deletedModels: [],
    }

    const migratedState = migrate!(persistedState, 8)
    const mistralProvider = migratedState.providers[0]
    const baseUrlSetting = mistralProvider.settings.find(
      (setting: any) => setting.key === 'base-url'
    )

    expect(mistralProvider.base_url).toBe('https://api.mistral.ai/v1')
    expect(baseUrlSetting.controller_props.value).toBe(
      'https://api.mistral.ai/v1'
    )
    expect(baseUrlSetting.controller_props.placeholder).toBe(
      'https://api.mistral.ai/v1'
    )
  })

  it('does not migrate Mistral provider base URL if already has /v1', () => {
    const persistApi = (useModelProvider as any).persist
    const migrate = persistApi?.getOptions().migrate as
      | ((state: unknown, version: number) => any)
      | undefined

    expect(migrate).toBeDefined()

    const persistedState = {
      providers: [
        {
          provider: 'mistral',
          models: [],
          base_url: 'https://api.mistral.ai/v1',
          settings: [
            {
              key: 'base-url',
              controller_props: {
                value: 'https://api.mistral.ai/v1',
                placeholder: 'https://api.mistral.ai/v1',
              },
            },
          ],
        },
      ],
      selectedProvider: 'mistral',
      selectedModel: null,
      deletedModels: [],
    }

    const migratedState = migrate!(persistedState, 8)
    const mistralProvider = migratedState.providers[0]
    const baseUrlSetting = mistralProvider.settings.find(
      (setting: any) => setting.key === 'base-url'
    )

    expect(mistralProvider.base_url).toBe('https://api.mistral.ai/v1')
    expect(baseUrlSetting.controller_props.value).toBe(
      'https://api.mistral.ai/v1'
    )
    expect(baseUrlSetting.controller_props.placeholder).toBe(
      'https://api.mistral.ai/v1'
    )
  })

  it('does not affect other providers during Mistral migration', () => {
    const persistApi = (useModelProvider as any).persist
    const migrate = persistApi?.getOptions().migrate as
      | ((state: unknown, version: number) => any)
      | undefined

    expect(migrate).toBeDefined()

    const persistedState = {
      providers: [
        {
          provider: 'mistral',
          models: [],
          base_url: 'https://api.mistral.ai',
          settings: [],
        },
        {
          provider: 'openai',
          models: [],
          base_url: 'https://api.openai.com/v1',
          settings: [],
        },
      ],
      selectedProvider: 'mistral',
      selectedModel: null,
      deletedModels: [],
    }

    const migratedState = migrate!(persistedState, 8)

    expect(migratedState.providers[0].base_url).toBe(
      'https://api.mistral.ai/v1'
    )
    expect(migratedState.providers[1].base_url).toBe(
      'https://api.openai.com/v1'
    )
  })

  it('re-enables cloud providers the user connected but that stayed disabled', () => {
    // Builds that registered cloud entries `active: false` left them off for
    // good — `setProviders` preserves the persisted flag, so connecting one
    // afterwards produced a provider the Cloud page calls connected while the
    // picker and the proxy registration both ignore it.
    const persistApi = (useModelProvider as any).persist
    const migrate = persistApi?.getOptions().migrate as
      | ((state: unknown, version: number) => any)
      | undefined

    expect(migrate).toBeDefined()

    const persistedState = {
      providers: [
        { provider: 'openai', active: false, api_key: 'sk-test', models: [], settings: [] },
        { provider: 'anthropic', active: false, api_key: '', models: [], settings: [] },
        {
          provider: 'ollama',
          active: false,
          api_key: '',
          base_url: 'http://localhost:11434/v1',
          models: [],
          settings: [],
        },
        // A local engine the platform disabled: not this migration's business.
        { provider: 'foundation-models', active: false, persist: true, models: [], settings: [] },
      ],
      selectedProvider: 'openai',
      selectedModel: null,
      deletedModels: [],
    }

    const migrated = migrate!(persistedState, 14)
    const active = Object.fromEntries(
      migrated.providers.map((p: any) => [p.provider, p.active])
    )

    expect(active).toEqual({
      // Connected — a key is intent on its own.
      openai: true,
      // Never set up: whatever the user chose stands.
      anthropic: false,
      // Keyless loopback with nothing behind it — not proof of a connection.
      ollama: false,
      'foundation-models': false,
    })
  })
})
