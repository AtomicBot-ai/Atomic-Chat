import { type AIEngine, MODEL_LOAD_CANCELLED_CODE } from '@janhq/core'
import { expect, it, vi } from 'vitest'
import { DefaultModelsService } from './default'
import { makeRoomForChatModel } from './gpuRoom'

vi.mock('./gpuRoom', () => ({ makeRoomForChatModel: vi.fn() }))
// These stores otherwise start remote registry refreshes on import.
vi.mock('@/stores/provider-registry-store', () => ({
  getRegistryProvidersSync: () => [],
}))
vi.mock('@/stores/model-catalog-store', () => ({
  useModelCatalogStore: {
    getState: () => ({ catalog: [] }),
    subscribe: vi.fn(),
  },
}))

it.each(['session lookup', 'GPU arbitration'])(
  'prevents a DFlash2 load cancelled during %s',
  async (stage) => {
    const service = new DefaultModelsService()
    const model = 'AtomicChat/NemoChonk-Nano-95B-A7B-Preview-IQ2_M'
    const provider = {
      provider: 'atomic-engine',
      models: [{ id: model }],
    } as ProviderObject
    let resume!: () => void
    const pending = new Promise<void>((resolve) => {
      resume = resolve
    })
    const load = vi.fn()
    const engine = {
      getLoadedModels: async () => {
        if (stage === 'session lookup') await pending
        return []
      },
      cancelLoad: async () => false,
      load,
    }
    vi.spyOn(
      service as unknown as { getEngine(): AIEngine },
      'getEngine'
    ).mockReturnValue(engine as unknown as AIEngine)
    vi.mocked(makeRoomForChatModel)
      .mockReset()
      .mockImplementation(async () => {
        await pending
        return { unloadedDiffusion: false }
      })

    const result = service.startModel(provider, model)
    if (stage === 'GPU arbitration')
      await vi.waitFor(() =>
        expect(makeRoomForChatModel).toHaveBeenCalledOnce()
      )
    expect(await service.cancelModelLoad('atomic-engine', model)).toBe(true)
    resume()
    await expect(result).rejects.toMatchObject({
      code: MODEL_LOAD_CANCELLED_CODE,
    })
    expect(load).not.toHaveBeenCalled()
    if (stage === 'session lookup')
      expect(makeRoomForChatModel).not.toHaveBeenCalled()
    expect(await service.cancelModelLoad('atomic-engine', model)).toBe(false)
  }
)
