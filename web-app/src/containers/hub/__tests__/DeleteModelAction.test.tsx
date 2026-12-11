import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAppState } from '@/hooks/useAppState'
import { useFavoriteModel } from '@/hooks/useFavoriteModel'
import { useModelProvider } from '@/hooks/useModelProvider'
import type { ModelsService } from '@/services/models/types'
import type { ProvidersService } from '@/services/providers/types'
import { seedServiceHub } from '@/test/service-hub'

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const toastSuccess = vi.fn()
const toastError = vi.fn()
vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
  },
}))

import { DeleteModelAction } from '../DeleteModelAction'

const native = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => native)

const deleteModel = vi.fn()
const stopModel = vi.fn()
const getProviders = vi.fn()

const llamacpp = (ids: string[]): ModelProvider =>
  ({
    active: true,
    provider: 'llamacpp',
    persist: true,
    settings: [],
    models: ids.map((id) => ({ id })),
  }) as ModelProvider

const openConfirm = async () => {
  const user = userEvent.setup()
  await user.click(
    screen.getByRole('button', { name: 'common:deleteModel.delete' })
  )
  const confirm = await screen.findAllByRole('button', {
    name: 'common:deleteModel.delete',
  })
  return { user, confirm: confirm[confirm.length - 1] }
}

describe('DeleteModelAction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    deleteModel.mockResolvedValue(undefined)
    stopModel.mockResolvedValue(undefined)
    getProviders.mockResolvedValue([llamacpp([])])
    seedServiceHub({
      models: { deleteModel, stopModel } as unknown as ModelsService,
      providers: { getProviders } as unknown as ProvidersService,
    })
    useModelProvider.setState({
      providers: [llamacpp(['Qwen3-4B-Q4_K_M'])],
      deletedModels: [],
    })
    useFavoriteModel.setState({
      favoriteModels: [{ id: 'Qwen3-4B-Q4_K_M' } as Model],
    })
    useAppState.setState({ activeModels: [] })
  })

  it('confirms the Splash dependencies of a model directly from Model Hub', async () => {
    const id = 'Qwen3-4B-Q4_K_M'
    const owner = { provider: 'llamacpp' as const, model_id: id, variant_id: 'model-removal' }
    const binding = {
      owner, model_id: 'fixture', variant_id: 'splash-dflash', release_id: 'fixture', fingerprint: 'fixture',
    }
    const splash = { ...llamacpp([]), provider: 'splash', models: [{ id: 'fixture', splash: binding }] as Model[] }
    useModelProvider.setState({ providers: [llamacpp([id]), splash] })
    const preview = { source_version: 'fixture', maintenance: { owner, action: 'remove', dependencies: [binding] } }
    native.invoke.mockImplementation(async (command: string) =>
      command === 'atomic_splash_preview_source_removal' ? preview : undefined
    )
    render(<DeleteModelAction modelId={id} provider="llamacpp" />)

    const { user, confirm } = await openConfirm()
    expect(await screen.findByText('splash-dflash')).toBeInTheDocument()
    expect(native.invoke).not.toHaveBeenCalledWith('atomic_splash_remove_source', expect.anything())
    await user.click(confirm)
    await waitFor(() => expect(native.invoke).toHaveBeenCalledWith('atomic_splash_remove_source', { preview }))
    expect(deleteModel).not.toHaveBeenCalled()
  })

  it('only deletes after the confirmation is accepted', async () => {
    render(<DeleteModelAction modelId="Qwen3-4B-Q4_K_M" provider="llamacpp" />)

    const listedModels = () =>
      useModelProvider
        .getState()
        .providers.flatMap((provider) => provider.models)
        .map((model) => model.id)

    // Opening the dialog must not touch the model yet.
    const { user, confirm } = await openConfirm()
    expect(deleteModel).not.toHaveBeenCalled()
    expect(listedModels()).toEqual(['Qwen3-4B-Q4_K_M'])

    await user.click(confirm)

    await waitFor(() =>
      expect(deleteModel).toHaveBeenCalledWith('Qwen3-4B-Q4_K_M', 'llamacpp')
    )
    await waitFor(() => expect(listedModels()).toEqual([]))
  })

  it('drops the model from the provider list and from favorites', async () => {
    const onDeleted = vi.fn()
    render(
      <DeleteModelAction
        modelId="Qwen3-4B-Q4_K_M"
        provider="llamacpp"
        onDeleted={onDeleted}
      />
    )

    const { user, confirm } = await openConfirm()
    await user.click(confirm)

    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
    await waitFor(() =>
      expect(
        useModelProvider
          .getState()
          .providers.flatMap((provider) => provider.models)
      ).toHaveLength(0)
    )
    expect(useFavoriteModel.getState().favoriteModels).toHaveLength(0)
    expect(toastSuccess).toHaveBeenCalled()
  })

  it('unloads a running model before removing its files', async () => {
    useAppState.setState({ activeModels: ['Qwen3-4B-Q4_K_M'] })
    render(<DeleteModelAction modelId="Qwen3-4B-Q4_K_M" provider="llamacpp" />)

    const { user, confirm } = await openConfirm()
    await user.click(confirm)

    await waitFor(() =>
      expect(stopModel).toHaveBeenCalledWith('Qwen3-4B-Q4_K_M', 'llamacpp')
    )
    expect(deleteModel).toHaveBeenCalled()
    await waitFor(() => expect(useAppState.getState().activeModels).toEqual([]))
  })

  it('keeps the model listed and reports the failure when the engine refuses', async () => {
    deleteModel.mockRejectedValue(new Error('Model does not exist'))
    render(<DeleteModelAction modelId="Qwen3-4B-Q4_K_M" provider="llamacpp" />)

    const { user, confirm } = await openConfirm()
    await user.click(confirm)

    await waitFor(() => expect(toastError).toHaveBeenCalled())
    expect(getProviders).not.toHaveBeenCalled()
    expect(
      useModelProvider.getState().providers[0].models.map((m) => m.id)
    ).toEqual(['Qwen3-4B-Q4_K_M'])
  })

  it('warns that a managed model goes from every managed engine before it is deleted', async () => {
    render(<DeleteModelAction modelId="Qwen/Qwen3-1.7B" provider="tensorrt-llm" />)
    await openConfirm()
    expect(screen.getByText('common:deleteModel.managedShared')).toBeInTheDocument()
  })
})
