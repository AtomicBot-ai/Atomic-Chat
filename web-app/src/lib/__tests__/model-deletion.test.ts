import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { SplashRemovalPreview } from '@/services/splash/install'
import { deleteLocalModel } from '../model-deletion'
import { setManagedEnginesForTests, TENSORRT_LLM_ENGINE } from '@/lib/managed-engines'
import { createMockServiceHub } from '@/test/service-hub'
import { useAppState } from '@/hooks/useAppState'
import { useFavoriteModel } from '@/hooks/useFavoriteModel'
import { useModelProvider } from '@/hooks/useModelProvider'
import type { ServiceHub } from '@/services'

const splashRemoval = vi.hoisted(() => ({ removeSplashSource: vi.fn() }))
vi.mock('@/services/splash/install', () => splashRemoval)

type ModelsService = ReturnType<ServiceHub['models']>
type ProvidersService = ReturnType<ServiceHub['providers']>

const provider = (name: string, ids: string[]): ModelProvider =>
  ({
    provider: name,
    active: true,
    models: ids.map((id) => ({ id, model: id })),
    settings: [],
  }) as unknown as ModelProvider

function setup(providers: ModelProvider[]) {
  const models = {
    stopModel: vi.fn().mockResolvedValue(undefined),
    deleteModel: vi.fn().mockResolvedValue(undefined),
  }
  const providersService = {
    getProviders: vi.fn().mockResolvedValue(providers),
  }
  const serviceHub = createMockServiceHub({
    models: models as unknown as ModelsService,
    providers: providersService as unknown as ProvidersService,
  })
  useModelProvider.setState({ providers, deletedModels: [] })
  return { serviceHub, models }
}

describe('deleteLocalModel', () => {
  beforeEach(() => {
    useAppState.setState({ activeModels: [] })
    useFavoriteModel.setState({ favoriteModels: [] })
  })

  it('removes a cloud model without asking an inference engine (#264)', async () => {
    const providers = [
      provider('openrouter', ['stealth/ox-alpha', 'z-ai/glm-5.3-flash']),
    ]
    const { serviceHub, models } = setup(providers)
    useFavoriteModel.getState().addFavorite(providers[0].models[0])

    await expect(
      deleteLocalModel(serviceHub, 'stealth/ox-alpha', 'openrouter')
    ).resolves.toBeUndefined()

    expect(models.deleteModel).not.toHaveBeenCalled()
    expect(models.stopModel).not.toHaveBeenCalled()

    const state = useModelProvider.getState()
    expect(state.providers[0].models.map((m) => m.id)).toEqual([
      'z-ai/glm-5.3-flash',
    ])
    expect(state.deletedModels).toContain('stealth/ox-alpha')
    expect(useFavoriteModel.getState().isFavorite('stealth/ox-alpha')).toBe(
      false
    )
  })

  it('skips the engine for a custom OpenAI-compatible endpoint too', async () => {
    const { serviceHub, models } = setup([
      provider('my-local-endpoint', ['qwen3']),
    ])

    await deleteLocalModel(serviceHub, 'qwen3', 'my-local-endpoint')

    expect(models.deleteModel).not.toHaveBeenCalled()
    expect(useModelProvider.getState().providers[0].models).toEqual([])
  })

  it('unloads and deletes through the engine for a local provider', async () => {
    const { serviceHub, models } = setup([provider('llamacpp', ['qwen3'])])
    useAppState.setState({ activeModels: ['qwen3'] })

    await deleteLocalModel(serviceHub, 'qwen3', 'llamacpp')

    expect(models.stopModel).toHaveBeenCalledWith('qwen3', 'llamacpp')
    expect(models.deleteModel).toHaveBeenCalledWith('qwen3', 'llamacpp')
    expect(useAppState.getState().activeModels).toEqual([])
    expect(useModelProvider.getState().providers[0].models).toEqual([])
  })

  it('preserves the active source and favorite when a Splash variant depends on the legacy alias', async () => {
    const base = provider('llamacpp-upstream', ['owned-base'])
    const splash = provider('splash', ['bound'])
    splash.models[0].splash = {
      model_id: 'bound', variant_id: 'q4', fingerprint: 'fixture', release_id: 'fixture',
      owner: { provider: 'llamacpp', model_id: 'owned-base', variant_id: 'q4' },
    }
    const { serviceHub, models } = setup([base, splash])
    useAppState.setState({ activeModels: ['owned-base'] })
    useFavoriteModel.getState().addFavorite(base.models[0])

    await expect(deleteLocalModel(serviceHub, 'owned-base', 'llamacpp-upstream'))
      .rejects.toThrow('q4')
    expect(models.stopModel).not.toHaveBeenCalled()
    expect(models.deleteModel).not.toHaveBeenCalled()
    expect(useAppState.getState().activeModels).toEqual(['owned-base'])
    expect(useFavoriteModel.getState().isFavorite('owned-base')).toBe(true)
  })

  it('deletes the confirmed Splash source and every dependent binding, preserving unrelated models', async () => {
    const base = provider('llamacpp-upstream', ['owned-base'])
    const alias = provider('atomic-engine', ['owned-base'])
    const unrelatedRegistry = provider('mlx', ['owned-base'])
    const splash = { ...provider('splash', ['base-binding', 'other-binding', 'unrelated']), persist: true }
    const dependencies = splash.models.map((model, index) => {
      const binding = {
        model_id: 'same-public-name', variant_id: 'q4', fingerprint: 'same-fingerprint',
        release_id: 'fixture',
        owner: { provider: 'llamacpp-upstream' as const, model_id: index ? model.id : 'owned-base', variant_id: 'q4' },
      }
      model.splash = { ...binding, launch_id: model.id }
      return binding
    }).slice(0, 2)
    const preview: SplashRemovalPreview = {
      source_version: 'fixture',
      maintenance: {
        action: 'remove', operation_id: 'fixture', request_id: 'fixture', revision: 1,
        owner: { provider: 'llamacpp-upstream', model_id: 'owned-base', variant_id: 'model-removal' },
        dependencies, phase: 'awaiting-confirmation', decision: null,
      },
    }
    const { serviceHub, models } = setup([base, alias, unrelatedRegistry, splash])
    useAppState.setState({ activeModels: ['owned-base', 'base-binding', 'other-binding', 'unrelated'] })
    useModelProvider.setState({ selectedProvider: 'splash', selectedModel: splash.models[1] })
    splash.models.forEach((model) => useFavoriteModel.getState().addFavorite(model))
    splashRemoval.removeSplashSource.mockRejectedValueOnce(new Error('Could not stop Splash'))

    await expect(deleteLocalModel(serviceHub, 'owned-base', 'llamacpp-upstream', preview))
      .rejects.toThrow('Could not stop Splash')
    expect(useModelProvider.getState().selectedModel?.id).toBe('other-binding')
    expect(useFavoriteModel.getState().isFavorite('other-binding')).toBe(true)

    splashRemoval.removeSplashSource.mockResolvedValueOnce(undefined)
    await deleteLocalModel(serviceHub, 'owned-base', 'llamacpp-upstream', preview)

    expect(splashRemoval.removeSplashSource).toHaveBeenLastCalledWith(preview)
    expect(models.stopModel).not.toHaveBeenCalled()
    expect(models.deleteModel).not.toHaveBeenCalled()
    expect(useModelProvider.getState().providers.map(({ provider, models }) => [provider, models.map(({ id }) => id)]))
      .toEqual([['llamacpp-upstream', []], ['atomic-engine', []], ['mlx', ['owned-base']], ['splash', ['unrelated']]])
    expect(useModelProvider.getState().selectedModel).toBeNull()
    expect(useFavoriteModel.getState().favoriteModels.map(({ id }) => id)).toEqual(['unrelated'])
    expect(useAppState.getState().activeModels).toEqual(['owned-base', 'unrelated'])
  })

  it('keeps another provider’s model with the same id after Strata maintenance', async () => {
    const llama = { ...provider('llamacpp-upstream', ['same-id']), persist: true }
    const { serviceHub, models } = setup([
      { ...provider('strata', []), persist: true },
      llama,
    ])
    useAppState.setState({ activeModels: ['same-id'] })

    await deleteLocalModel(serviceHub, 'same-id', 'strata')

    expect(models.stopModel).not.toHaveBeenCalled()
    expect(models.deleteModel).toHaveBeenCalledWith('same-id', 'strata')
    expect(useModelProvider.getState().providers.find(
      (item) => item.provider === 'llamacpp-upstream'
    )?.models.map((model) => model.id)).toEqual(['same-id'])
    expect(useModelProvider.getState().deletedModels).not.toContain('same-id')
  })

  describe('tensorrt-llm (task 3.15)', () => {
    it('leaves stopping to the core and answers what the delete freed', async () => {
      const { serviceHub, models } = setup([
        provider('tensorrt-llm', ['Qwen/Qwen3-1.7B']),
      ])
      models.deleteModel.mockResolvedValue({ freedBytes: 4_100_000_000 })
      useAppState.setState({ activeModels: ['Qwen/Qwen3-1.7B'] })

      await expect(
        deleteLocalModel(serviceHub, 'Qwen/Qwen3-1.7B', 'tensorrt-llm')
      ).resolves.toEqual({ freedBytes: 4_100_000_000 })

      expect(models.stopModel).not.toHaveBeenCalled()
      expect(models.deleteModel).toHaveBeenCalledWith(
        'Qwen/Qwen3-1.7B',
        'tensorrt-llm'
      )
      expect(useAppState.getState().activeModels).toEqual([])
      expect(useModelProvider.getState().providers[0].models).toEqual([])
    })

    it('keeps a model the core could not stop active and listed', async () => {
      const { serviceHub, models } = setup([
        provider('tensorrt-llm', ['Qwen/Qwen3-1.7B']),
      ])
      models.deleteModel.mockRejectedValue(
        Object.assign(
          new Error(
            'TensorRT-LLM could not stop Qwen/Qwen3-1.7B, so its files were not touched.'
          ),
          { code: 'MANAGED_STOP_UNCONFIRMED' }
        )
      )
      useAppState.setState({ activeModels: ['Qwen/Qwen3-1.7B'] })

      await expect(
        deleteLocalModel(serviceHub, 'Qwen/Qwen3-1.7B', 'tensorrt-llm')
      ).rejects.toThrow('its files were not touched')

      expect(useAppState.getState().activeModels).toEqual(['Qwen/Qwen3-1.7B'])
      expect(
        useModelProvider.getState().providers[0].models.map((m) => m.id)
      ).toEqual(['Qwen/Qwen3-1.7B'])
    })
  })

  it('deletes a store model once, through the core, and it leaves every managed provider', async () => {
    setManagedEnginesForTests([
      { id: 'second-engine', label: 'Second', i18n: 'second' },
      TENSORRT_LLM_ENGINE,
    ])
    try {
      const { serviceHub, models } = setup([
        provider('second-engine', ['Qwen/Qwen3-1.7B']),
        provider('tensorrt-llm', ['Qwen/Qwen3-1.7B']),
      ])
      models.deleteModel.mockResolvedValue({ freedBytes: 1 })
      useAppState.setState({ activeModels: ['Qwen/Qwen3-1.7B'] })

      await deleteLocalModel(serviceHub, 'Qwen/Qwen3-1.7B', 'second-engine')

      expect(models.stopModel).not.toHaveBeenCalled()
      expect(models.deleteModel).toHaveBeenCalledTimes(1)
      expect(
        useModelProvider.getState().providers.flatMap((entry) => entry.models)
      ).toEqual([])
    } finally {
      setManagedEnginesForTests(undefined)
    }
  })

  it('leaves the store untouched when the local engine refuses', async () => {
    const { serviceHub, models } = setup([provider('llamacpp', ['qwen3'])])
    models.deleteModel.mockRejectedValue(new Error('missing model.yml'))

    await expect(
      deleteLocalModel(serviceHub, 'qwen3', 'llamacpp')
    ).rejects.toThrow('missing model.yml')

    expect(useModelProvider.getState().providers[0].models.map((m) => m.id))
      .toEqual(['qwen3'])
  })
})
