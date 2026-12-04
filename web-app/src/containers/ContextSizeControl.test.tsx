import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { EngineManager, type ThreadMessage } from '@janhq/core'

import { ContextSizeControl } from '@/containers/ContextSizeControl'
import { useModelProvider } from '@/hooks/useModelProvider'
import type { ModelsService } from '@/services/models/types'
import { seedServiceHub } from '@/test/service-hub'
import { activeSettingsRestart } from '@/lib/settings-restart'
import { fetchContextPlan } from '@/lib/context-plan'

const stopModel = vi.fn()
const startModel = vi.fn()
const getActiveModels = vi.fn()
const syncActiveModelsFromEngines = vi.fn()
const tokenCountState = vi.hoisted(() => ({
  value: 164,
  capacity: 16384 as number | undefined,
}))

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => {
  global.ResizeObserver = MockResizeObserver
})

vi.mock('sonner', () => ({
  toast: {
    loading: vi.fn(() => 'context-restart'),
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
}))

vi.mock('@/hooks/useTokensCount', () => ({
  useTokensCount: () => ({
    tokenCount: tokenCountState.value,
    maxTokens: tokenCountState.capacity,
    isNearLimit: false,
    loading: false,
    calculateTokens: vi.fn(),
  }),
}))

vi.mock('@/utils/activeModelsSync', () => ({
  syncActiveModelsFromEngines: (...args: unknown[]) =>
    syncActiveModelsFromEngines(...args),
}))

vi.mock('@/lib/context-plan', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/context-plan')>(),
  fetchContextPlan: vi.fn().mockResolvedValue(undefined),
}))

const fitSetting = (value: boolean) => ({
  key: 'fit',
  title: 'Fit context to device memory',
  description: '',
  controller_type: 'checkbox',
  controller_props: { value },
})

function setSelectedModel(providerName: string, fit?: boolean) {
  const model = {
    id: 'test-model',
    name: 'Test model',
    settings: {
      ctx_len: {
        key: 'ctx_len',
        title: 'Context Size',
        description: 'Size of the prompt context.',
        controller_type: 'input',
        controller_props: {
          type: 'number',
          value: 16384,
          min: 0,
          max: 65536,
          step: 1024,
        },
      },
    },
  } as Model
  const provider = {
    provider: providerName,
    models: [model],
    settings: fit === undefined ? [] : [fitSetting(fit)],
  } as ModelProvider

  useModelProvider.setState({
    providers: [provider],
    selectedProvider: providerName,
    selectedModel: model,
  })
}

describe('ContextSizeControl', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    tokenCountState.value = 164
    getActiveModels.mockResolvedValue([])
    seedServiceHub({
      models: {
        stopModel,
        startModel,
        getActiveModels,
      } as unknown as ModelsService,
    })
  })

  it.each(['llamacpp', 'llamacpp-upstream', 'mlx'])(
    'is visible for %s models',
    (providerName) => {
      setSelectedModel(providerName)
      render(<ContextSizeControl />)

      expect(
        screen.getByRole('button', { name: 'Context usage: 1.0%' })
      ).toBeInTheDocument()
    }
  )

  function selectEngine(id: string, key: string, value: number, max = 1048576, contextLength: number | null = 32768) {
    const model = {
      id: 'test-model',
      ...(contextLength === null ? {} : { contextLength }),
      ...(id === 'strata' ? { strata: { family: 'deepseek41', context_length: 8192 } } : {}),
    } as Model
    const provider = {
      active: true, provider: id, models: [model], settings: [{
        key, title: 'Context length', description: '', controller_type: 'input',
        controller_props: { value, min: id === 'tensorrt-llm' ? 512 : 0, max },
      }],
    } as ModelProvider
    useModelProvider.setState({ providers: [provider], selectedModel: model, selectedProvider: id })
  }

  it.each([
    ['strata', 'context_length'], ['atomic-engine', 'context_length'], ['vllm', 'context_length'], ['sglang', 'context_length'],
    ['tensorrt-llm', 'context_length'], ['fastflowlm', 'ctx_len'],
    ['geniex', 'ctx_len'], ['litert-lm', 'ctx_len'],
  ])('edits the %s engine without loading an idle model', async (id, key) => {
    const updateSettings = vi.fn().mockResolvedValue(undefined)
    seedServiceHub({
      models: { getActiveModels, startModel, stopModel } as unknown as ModelsService,
      providers: { updateSettings } as unknown as Parameters<typeof seedServiceHub>[0]['providers'],
    })
    selectEngine(id, key, 4096)
    render(<ContextSizeControl />)
    fireEvent.click(screen.getByRole('button', { name: 'Context usage: 4.0%' }))
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'Home' })
    const value = id === 'tensorrt-llm' ? 1024 : 0
    await waitFor(() => expect(getActiveModels).toHaveBeenCalledWith(id))
    expect(updateSettings).toHaveBeenCalledWith(id, [
      expect.objectContaining({ key, controller_props: expect.objectContaining({ value }) }),
    ])
    expect(useModelProvider.getState().getProviderByName(id)?.settings[0].controller_props.value).toBe(value)
    if (id === 'strata') {
      const slider = screen.getByRole('slider')
      for (let step = 1; step <= 3; step++) {
        await act(async () => { fireEvent.keyDown(slider, { key: 'ArrowRight' }) })
        expect(useModelProvider.getState().getProviderByName(id)?.settings[0].controller_props.value).toBe(step * 1024)
      }
    }
    expect(startModel).not.toHaveBeenCalled()
    expect(stopModel).not.toHaveBeenCalled()
    if (id === 'vllm') expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('displays the core recommendation for an idle Atomic Engine model in Auto', async () => {
    vi.mocked(fetchContextPlan).mockResolvedValueOnce({
      basis: 'gpu', recommendedCtx: 65536, maxCtx: 65536, trainedCtx: 131072,
    })
    selectEngine('atomic-engine', 'context_length', 0, 131072, 131072)
    render(<ContextSizeControl />)
    expect(await screen.findByRole('button', { name: 'Context usage: 0.3%' })).toBeInTheDocument()
    expect(fetchContextPlan).toHaveBeenCalledWith('atomic-engine', 'test-model')
  })

  it.each(['vllm', 'sglang', 'tensorrt-llm'])('caps the %s slider at the exact checkpoint limit', async (id) => {
    const updateSettings = vi.fn().mockResolvedValue(undefined)
    seedServiceHub({
      models: { getActiveModels, startModel, stopModel } as unknown as ModelsService,
      providers: { updateSettings } as unknown as Parameters<typeof seedServiceHub>[0]['providers'],
    })
    selectEngine(id, 'context_length', 4096, 1048576, 20000)
    render(<ContextSizeControl />)
    fireEvent.click(screen.getByRole('button', { name: /Context usage/ }))
    await act(async () => { fireEvent.keyDown(screen.getByRole('slider'), { key: 'End' }) })
    expect(updateSettings).toHaveBeenCalledWith(id, [
      expect.objectContaining({ controller_props: expect.objectContaining({ value: 20000 }) }),
    ])
  })

  it('withholds the managed slider when the checkpoint limit is missing', () => {
    selectEngine('sglang', 'context_length', 4096, 1048576, null)
    render(<ContextSizeControl />)
    fireEvent.click(screen.getByRole('button', { name: /Context usage/ }))
    expect(screen.queryByRole('slider')).toBeNull()
    expect(screen.getByText('assistants:checkpointContextUnknown')).toBeInTheDocument()
  })

  it('caps Strata at the GGUF model limit and persists before restarting only its running copy', async () => {
    let saved!: () => void
    const updateSettings = vi.fn(() => new Promise<void>((resolve) => { saved = resolve }))
    seedServiceHub({
      models: { getActiveModels, startModel, stopModel } as unknown as ModelsService,
      providers: { updateSettings } as unknown as Parameters<typeof seedServiceHub>[0]['providers'],
    })
    getActiveModels.mockResolvedValue(['test-model'])
    let stopped!: (result: { success: boolean }) => void
    let started!: () => void
    stopModel.mockImplementationOnce(() => new Promise((resolve) => {
      stopped = resolve
    }))
    startModel.mockImplementationOnce(() => new Promise<void>((resolve) => {
      started = resolve
    }))
    const getMaxCtxTrain = vi.fn().mockResolvedValue(1048576)
    const manager = vi.spyOn(EngineManager, 'instance').mockReturnValue({
      get: () => ({ getMaxCtxTrain }),
    } as unknown as EngineManager)
    selectEngine('strata', 'context_length', 0, 2147483647)
    render(<ContextSizeControl />)
    fireEvent.click(screen.getByRole('button', { name: 'Context usage: 2.0%' }))
    await waitFor(() => expect(screen.getByRole('slider')).toHaveAttribute('aria-valuemax', '1024'))
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'End' })
    expect(updateSettings).toHaveBeenCalledWith('strata', [
      expect.objectContaining({ controller_props: expect.objectContaining({ value: 1048576 }) }),
    ])
    expect(stopModel).not.toHaveBeenCalled()
    expect(toast.loading).not.toHaveBeenCalled()
    await act(async () => saved())
    expect(stopModel).toHaveBeenCalledWith('test-model', 'strata')
    expect(toast.loading).toHaveBeenLastCalledWith('assistants:contextRestarting', {
      description: 'assistants:contextStoppingModel',
    })
    expect(startModel).not.toHaveBeenCalled()

    await act(async () => stopped({ success: true }))
    expect(startModel).toHaveBeenCalledWith(expect.objectContaining({ provider: 'strata' }), 'test-model', true)
    expect(toast.loading).toHaveBeenLastCalledWith('assistants:contextRestarting', {
      id: 'context-restart',
      description: 'assistants:contextLoadingModel',
    })
    expect(toast.success).not.toHaveBeenCalled()

    await act(async () => started())
    expect(toast.success).toHaveBeenCalledWith('assistants:contextRestarted', {
      id: 'context-restart',
    })
    expect(useModelProvider.getState().selectedModel?.settings).toBeUndefined()
    manager.mockRestore()
  })

  it('shows known context usage for a remote provider', () => {
    setSelectedModel('openai')
    render(<ContextSizeControl />)

    expect(
      screen.getByRole('button', { name: 'Context usage: 1.0%' })
    ).toBeInTheDocument()
  })

  it('shows a token count when only usage is available', () => {
    setSelectedModel('openai')
    tokenCountState.capacity = undefined
    try {
      render(<ContextSizeControl />)
      const trigger = screen.getByRole('button', { name: /Context usage/ })
      expect(trigger).not.toHaveTextContent('%')
      fireEvent.click(trigger)
      expect(screen.getByText(/164 \/ /)).toBeInTheDocument()
    } finally {
      tokenCountState.capacity = 16384
    }
  })

  it('shows the current input and latest output token usage', () => {
    setSelectedModel('llamacpp')
    const messages = [
      {
        role: 'assistant',
        metadata: {
          usage: {
            outputTokens: 24,
          },
        },
      } as ThreadMessage,
    ]
    render(<ContextSizeControl messages={messages} />)

    fireEvent.click(screen.getByRole('button', { name: 'Context usage: 1.0%' }))

    expect(screen.getByText('Input')).toBeInTheDocument()
    expect(screen.getByText('Output')).toBeInTheDocument()
    expect(screen.queryByText('Remaining')).not.toBeInTheDocument()
    expect(screen.getByText('140')).toBeInTheDocument()
    expect(screen.getByText('24')).toBeInTheDocument()
    expect(screen.getByText('164 / 16.4K')).toBeInTheDocument()
    expect(screen.getByRole('progressbar').firstElementChild).toHaveClass(
      'bg-emerald-500'
    )
    expect(screen.getByRole('slider')).toHaveAttribute(
      'aria-valuemax',
      '524288'
    )
  })

  it('falls back to response usage when a new chat has not been tokenized', () => {
    tokenCountState.value = 0
    setSelectedModel('llamacpp')
    const messages = [
      {
        role: 'assistant',
        metadata: {
          usage: {
            inputTokens: 37,
            outputTokens: 11,
            totalTokens: 48,
          },
        },
      } as ThreadMessage,
    ]
    render(<ContextSizeControl messages={messages} />)

    fireEvent.click(screen.getByRole('button', { name: 'Context usage: 0.3%' }))

    expect(screen.getByText('37')).toBeInTheDocument()
    expect(screen.getByText('11')).toBeInTheDocument()
    expect(screen.getByText('48 / 16.4K')).toBeInTheDocument()
  })

  it.each([
    [12000, 'bg-orange-500'],
    [14700, 'bg-destructive'],
  ])(
    'changes the context progress tone at usage thresholds',
    (additionalTokens, expectedClass) => {
      setSelectedModel('llamacpp')
      render(<ContextSizeControl additionalTokens={additionalTokens} />)

      fireEvent.click(
        screen.getByRole('button', { name: /Context usage:/ })
      )

      expect(screen.getByRole('progressbar').firstElementChild).toHaveClass(
        expectedClass
      )
    }
  )

  it('persists the edited context size through the model provider store', () => {
    setSelectedModel('llamacpp')
    render(<ContextSizeControl />)

    fireEvent.click(screen.getByRole('button', { name: 'Context usage: 1.0%' }))
    const slider = screen.getByRole('slider')
    fireEvent.keyDown(slider, { key: 'End' })
    fireEvent.keyUp(slider, { key: 'End' })

    expect(
      useModelProvider.getState().selectedModel?.settings?.ctx_len
        ?.controller_props.value
    ).toBe(524288)
  })

  it('uses the model training limit when the engine provides one', async () => {
    const getMaxCtxTrain = vi.fn().mockResolvedValue(131072)
    const engineManager = vi
      .spyOn(EngineManager, 'instance')
      .mockReturnValue({
        get: () => ({ getMaxCtxTrain }),
      } as unknown as EngineManager)
    setSelectedModel('llamacpp')
    render(<ContextSizeControl />)

    fireEvent.click(screen.getByRole('button', { name: /Context usage:/ }))

    await waitFor(() =>
      expect(screen.getByRole('slider')).toHaveAttribute(
        'aria-valuemax',
        '131072'
      )
    )
    expect(getMaxCtxTrain).toHaveBeenCalledWith('test-model')
    engineManager.mockRestore()
  })

  it('restarts a running model after the context size changes', async () => {
    vi.useFakeTimers()
    getActiveModels.mockResolvedValue(['test-model'])
    setSelectedModel('mlx')
    render(<ContextSizeControl />)

    fireEvent.click(screen.getByRole('button', { name: 'Context usage: 1.0%' }))
    const slider = screen.getByRole('slider')
    fireEvent.keyDown(slider, { key: 'End' })
    fireEvent.keyUp(slider, { key: 'End' })

    await act(async () => {
      await Promise.resolve()
    })
    await act(async () => {
      vi.advanceTimersByTime(500)
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(stopModel).toHaveBeenCalledWith('test-model')
    expect(startModel).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'mlx' }),
      'test-model',
      true
    )
    expect(syncActiveModelsFromEngines).toHaveBeenCalled()
    // A chat turn the restart cut off says the settings change did it (D7).
    expect(activeSettingsRestart('mlx', 'test-model')).toMatchObject({
      providerId: 'mlx',
      modelId: 'test-model',
    })
    vi.useRealTimers()
  })

  describe('fit to device memory', () => {
    it('shows the fit switch for a llama.cpp engine and disables the slider while it is on', () => {
      // Under fit the slider used to be ignored silently (`--ctx-size` is
      // not emitted); now it says so by being disabled.
      setSelectedModel('llamacpp-upstream', true)
      render(<ContextSizeControl />)
      fireEvent.click(
        screen.getByRole('button', { name: 'Context usage: 1.0%' })
      )

      expect(
        screen.getByRole('switch', { name: 'assistants:contextSizeFit' })
      ).toBeChecked()
      expect(screen.getByRole('slider')).toHaveAttribute('data-disabled')
    })

    it('hands the slider back when fit is switched off', async () => {
      const updateSettings = vi.fn().mockResolvedValue(undefined)
      seedServiceHub({
        models: {
          stopModel,
          startModel,
          getActiveModels,
        } as unknown as ModelsService,
        providers: {
          updateSettings,
        } as unknown as Parameters<typeof seedServiceHub>[0]['providers'],
      })
      setSelectedModel('llamacpp-upstream', true)
      render(<ContextSizeControl />)
      fireEvent.click(
        screen.getByRole('button', { name: 'Context usage: 1.0%' })
      )

      fireEvent.click(
        screen.getByRole('switch', { name: 'assistants:contextSizeFit' })
      )

      await waitFor(() =>
        expect(screen.getByRole('slider')).not.toHaveAttribute('data-disabled')
      )
      expect(updateSettings).toHaveBeenCalledWith(
        'llamacpp-upstream',
        expect.arrayContaining([
          expect.objectContaining({
            key: 'fit',
            controller_props: expect.objectContaining({ value: false }),
          }),
        ])
      )
    })

    it('offers no fit switch for an engine without the flag', () => {
      setSelectedModel('mlx')
      render(<ContextSizeControl />)
      fireEvent.click(
        screen.getByRole('button', { name: 'Context usage: 1.0%' })
      )

      expect(screen.queryByRole('switch')).toBeNull()
      expect(screen.getByRole('slider')).not.toHaveAttribute('data-disabled')
    })
  })
})
