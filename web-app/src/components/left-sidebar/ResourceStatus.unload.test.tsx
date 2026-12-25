import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ResourceStatus } from './ResourceStatus'
import { useAppState, modelStopKey } from '@/hooks/useAppState'
import { useModelProvider } from '@/hooks/useModelProvider'
import { seedServiceHub } from '@/test/service-hub'
import { withTranslations } from '@/test/layout'
import { shouldAttemptAutoStart } from '@/utils/switchModel'
import type { ModelsService } from '@/services/models/types'

vi.mock('@/hooks/useSystemMetrics', () => ({
  useSystemMetrics: () => ({ metrics: null, status: 'unavailable' }),
}))
const a = {
  id: 'writer',
  name: 'Writer',
  capabilities: ['completion'],
} as Model
const b = { id: 'coder', name: 'Coder', capabilities: ['completion'] } as Model
const cloud = { id: 'remote', name: 'Remote model' } as Model
let loaded: Map<string, string[]>
const getActiveModels = vi.fn(async (provider?: string) =>
  provider
    ? (loaded.get(provider) ?? [])
    : [...new Set([...loaded.values()].flat())]
)
const stopModel = vi.fn(async (id: string, provider?: string) => {
  loaded.set(
    provider!,
    (loaded.get(provider!) ?? []).filter((item) => item !== id)
  )
  return { success: true } as { success: boolean; error?: string }
})
const deleteModel = vi.fn()
function open() {
  render(withTranslations(<ResourceStatus />))
  fireEvent.click(screen.getByRole('button', { name: 'System resources' }))
}

afterEach(cleanup)

beforeEach(() => {
  vi.clearAllMocks()
  loaded = new Map([['llamacpp-upstream', ['writer', 'coder']]])
  stopModel.mockImplementation(async (id, provider) => {
    loaded.set(
      provider!,
      (loaded.get(provider!) ?? []).filter((item) => item !== id)
    )
    return { success: true }
  })
  getActiveModels.mockImplementation(async (provider?: string) =>
    provider
      ? (loaded.get(provider) ?? [])
      : [...new Set([...loaded.values()].flat())]
  )
  seedServiceHub({
    models: {
      getActiveModels,
      stopModel,
      deleteModel,
    } as unknown as ModelsService,
  })
  useModelProvider.setState({
    providers: [
      {
        provider: 'llamacpp-upstream',
        active: true,
        models: [a, b],
        settings: [],
        api_key: '',
      } as ModelProvider,
      {
        provider: 'openai',
        active: true,
        models: [cloud],
        settings: [],
        api_key: 'test',
      } as ModelProvider,
    ],
    selectedProvider: 'llamacpp-upstream',
    selectedModel: a,
  })
  useAppState.setState({
    activeModels: ['writer', 'coder', 'remote'],
    loadingModel: false,
    userStoppedModels: [],
  })
})

describe('unload from system resources', () => {
  it('unloads only the requested model, preserves downloaded files/cloud models, and prevents immediate auto-start', async () => {
    open()
    const button = await screen.findByRole('button', {
      name: 'Unload Writer from memory',
    })
    fireEvent.click(button)
    await waitFor(() =>
      expect(stopModel).toHaveBeenCalledWith('writer', 'llamacpp-upstream')
    )
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Unload Writer from memory' })
      ).toBeNull()
    )
    expect(
      screen.getByRole('dialog', { name: 'System resources' })
    ).toBeInTheDocument()
    expect(useAppState.getState().activeModels).toEqual(['coder', 'remote'])
    expect(shouldAttemptAutoStart('llamacpp-upstream', 'writer')).toBe(false)
    expect(useModelProvider.getState().selectedModel).toBeNull()
    expect(useModelProvider.getState().providers[0].models).toContain(a)
    expect(deleteModel).not.toHaveBeenCalled()
    expect(
      screen.getByRole('button', { name: 'Unload Coder from memory' })
    ).toBeEnabled()
    expect(screen.queryByText('Remote model')).toBeNull()
  })

  it('keeps the operation busy across close/reopen and prevents duplicate commands', async () => {
    let finish!: () => void
    stopModel.mockImplementationOnce(async (id, provider) => {
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      loaded.set(
        provider!,
        loaded.get(provider!)!.filter((item) => item !== id)
      )
      return { success: true }
    })
    open()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Unload Writer from memory' })
    )
    expect(
      await screen.findByRole('button', { name: 'Unloading Writer…' })
    ).toBeDisabled()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'System resources' }))
    const pending = await screen.findByRole('button', {
      name: 'Unloading Writer…',
    })
    fireEvent.click(pending)
    expect(stopModel).toHaveBeenCalledTimes(1)
    await act(async () => finish())
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Unloading Writer…' })
      ).toBeNull()
    )
  })

  it.each(['result', 'throw'] as const)(
    'retains the model/selection and offers retry on a failed unload: %s',
    async (failure) => {
      if (failure === 'result')
        stopModel.mockResolvedValueOnce({
          success: false,
          error: 'engine busy',
        })
      else stopModel.mockRejectedValueOnce(new Error('engine busy'))
      open()
      fireEvent.click(
        await screen.findByRole('button', { name: 'Unload Writer from memory' })
      )
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Could not unload Writer. Try again.'
      )
      const retry = await screen.findByRole('button', {
        name: 'Unload Writer from memory',
      })
      await waitFor(() => expect(retry).toBeEnabled())
      expect(useAppState.getState().activeModels).toContain('writer')
      expect(useModelProvider.getState().selectedModel?.id).toBe('writer')
      fireEvent.click(retry)
      await waitFor(() =>
        expect(useAppState.getState().activeModels).not.toContain('writer')
      )
      expect(screen.queryByRole('alert')).toBeNull()
    }
  )

  it('distinguishes the same model loaded by two engines and unloads the chosen copy', async () => {
    loaded.set('mlx', ['writer'])
    useModelProvider.setState({
      providers: [
        ...useModelProvider.getState().providers,
        {
          provider: 'mlx',
          active: true,
          models: [a],
          settings: [],
          api_key: '',
        } as ModelProvider,
      ],
      selectedProvider: 'mlx',
      selectedModel: a,
    })
    open()
    await screen.findAllByRole('button', { name: 'Unload Writer from memory' })
    const row = document.querySelector('[data-loaded-model="mlx::writer"]')!
    expect(row).toHaveTextContent('MLX')
    fireEvent.click(within(row as HTMLElement).getByRole('button'))
    await waitFor(() => expect(stopModel).toHaveBeenCalledWith('writer', 'mlx'))
    await waitFor(() =>
      expect(
        document.querySelector('[data-loaded-model="mlx::writer"]')
      ).toBeNull()
    )
    expect(
      document.querySelector('[data-loaded-model="llamacpp-upstream::writer"]')
    ).toBeInTheDocument()
    expect(useAppState.getState().activeModels).toContain('writer')
    expect(useAppState.getState().userStoppedModels).toContain(
      modelStopKey('mlx', 'writer')
    )
    expect(useAppState.getState().userStoppedModels).not.toContain(
      modelStopKey('llamacpp-upstream', 'writer')
    )
  })

  it('waits for model loading to finish before offering unload', async () => {
    useAppState.setState({ loadingModel: true })
    open()
    const button = await screen.findByRole('button', {
      name: 'Unload Writer from memory',
    })
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(stopModel).not.toHaveBeenCalled()
    act(() => useAppState.setState({ loadingModel: false }))
    expect(button).toBeEnabled()
  })

  it('refreshes scoped rows when another engine breaks the combined refresh', async () => {
    getActiveModels.mockImplementation(async (provider) => {
      if (!provider) throw new Error('Other engine offline')
      return loaded.get(provider) ?? []
    })
    open()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Unload Writer from memory' })
    )
    await waitFor(() => expect(stopModel).toHaveBeenCalledOnce())
    await waitFor(() =>
      expect(
        document.querySelector(
          '[data-loaded-model="llamacpp-upstream::writer"]'
        )
      ).toBeNull()
    )
    expect(
      await screen.findByRole('button', { name: 'Unload Coder from memory' })
    ).toBeEnabled()
  })

  it('keeps unload unavailable when its engine cannot be queried', async () => {
    getActiveModels.mockRejectedValue(new Error('engine offline'))
    open()
    expect(
      await screen.findByRole('button', { name: 'Unload Writer from memory' })
    ).toBeDisabled()
    expect(stopModel).not.toHaveBeenCalled()
  })
})
