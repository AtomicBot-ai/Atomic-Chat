import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import * as engine from '@/lib/atomic-engine-check'
import { RunSettingsPanel } from '@/containers/RunSettingsPanel'
import { defaultAssistant, useAssistant } from '@/hooks/useAssistant'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useThreads } from '@/hooks/useThreads'
import type { ServiceHub } from '@/services'
import type { ModelsService } from '@/services/models/types'
import { seedServiceHub } from '@/test/service-hub'
import { CTX_LEN_USER_SET_KEY } from '@/lib/planned-context-window'
import { toast } from 'sonner'

vi.mock('sonner', () => ({
  toast: { success: vi.fn() },
}))

const { fetchContextPlan } = vi.hoisted(() => ({
  fetchContextPlan: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/context-plan', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/context-plan')>()),
  fetchContextPlan,
}))

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => {
  global.ResizeObserver = MockResizeObserver
})

// emoji-picker-react probes the DOM with selectors jsdom rejects, and the
// assistant dialog under test does not need a live picker.
vi.mock('emoji-picker-react', () => ({
  default: () => null,
  Theme: { LIGHT: 'light', DARK: 'dark', AUTO: 'auto' },
}))

vi.mock('@/containers/dynamicControllerSetting', () => ({
  DynamicControllerSetting: ({ title }: { title: string }) => (
    <button type="button">{title}</button>
  ),
}))

const updateAssistantParam = vi.fn()
const onClose = vi.fn()

function seedModel(providerName: string, id = 'test-model') {
  const model = {
    id,
    name: 'Test model',
    settings: {
      ctx_len: {
        key: 'ctx_len',
        title: 'Context Size',
        description: 'Size of the prompt context.',
        controller_type: 'input',
        controller_props: {
          type: 'number',
          value: 8192,
          min: 0,
          max: 65536,
          step: 1024,
        },
      },
      ngl: {
        key: 'ngl',
        title: 'GPU Layers',
        description: 'Layers offloaded to the GPU.',
        controller_type: 'input',
        controller_props: { type: 'number', value: 99 },
      },
    },
  } as unknown as Model
  const provider = {
    provider: providerName,
    models: [model],
  } as ModelProvider
  useModelProvider.setState({
    providers: [provider],
    selectedProvider: providerName,
    selectedModel: model,
  })
}

describe('RunSettingsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    seedServiceHub({
      models: {
        stopModel: vi.fn(),
        startModel: vi.fn(),
        getActiveModels: vi.fn().mockResolvedValue([]),
      } as unknown as ModelsService,
    })
    useThreads.setState({ currentThreadId: undefined })
    useAssistant.setState({
      assistants: [
        {
          id: 'writer',
          name: 'Writer',
          avatar: '✍️',
          instructions: 'Be terse.',
          parameters: { temperature: 0.3 },
        } as unknown as Assistant,
      ],
      defaultAssistantId: 'writer',
      pendingAssistant: undefined,
      updateAssistantParam,
    })
  })

  it('saves the atomic-engine output limit per assistant without changing sampling', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    seedServiceHub({
      assistants: { createAssistant: save } as unknown as ReturnType<ServiceHub['assistants']>,
      models: { getActiveModels: vi.fn().mockResolvedValue([]) } as unknown as ModelsService,
    })
    seedModel('atomic-engine')
    render(<RunSettingsPanel onClose={onClose} />)
    const field = screen.getByLabelText('assistants:maxOutputTokens')
    expect(field).toHaveValue('')
    const [writer] = useAssistant.getState().assistants
    for (const value of ['0', '-1', '2.5', '1e4', '99999999999999999999']) {
      fireEvent.change(field, { target: { value } })
      expect(field).toHaveValue('')
    }
    fireEvent.change(field, { target: { value: '8192' } })
    const capped = { ...writer, atomic_engine_max_output_tokens: 8192 }
    expect(useAssistant.getState().assistants[0]).toEqual(capped)
    await waitFor(() => expect(save).toHaveBeenCalledWith(capped))
    act(() => seedModel('llamacpp-upstream'))
    expect(screen.queryByLabelText('assistants:maxOutputTokens')).toBeNull()
    act(() => seedModel('atomic-engine'))
    const restored = screen.getByLabelText('assistants:maxOutputTokens')
    expect(restored).toHaveValue('8192')
    fireEvent.change(restored, { target: { value: '' } })
    await waitFor(() => expect(save).toHaveBeenLastCalledWith(writer))
    expect(updateAssistantParam).not.toHaveBeenCalled()
  })

  it('follows the checked DeepSeek quant when switching between Maya, R2 and another provider', async () => {
    const maya = 'AtomicChat/DeepSeek-V4.1-Flash-1214-GSQ-RCO-IQ1_M'
    const r2 = maya.replace('1214-', '1214-Uncensored-')
    const probe = vi.spyOn(engine, 'checkDeepSeek1214').mockImplementation(async (id) =>
      id === maya ? { id, runtime: 'maya-ds4' } : { id, runtime: 'ds41-r2', r2Available: true }
    )
    try {
      seedModel('atomic-engine', maya)
      await act(async () => {
        render(<RunSettingsPanel onClose={onClose} />)
      })
      expect(screen.getByDisplayValue('0.3')).toBeInTheDocument()
      await act(async () => seedModel('atomic-engine', r2))
      expect(screen.queryByDisplayValue('0.3')).not.toBeInTheDocument()
      await act(async () => seedModel('llamacpp-upstream', r2))
      expect(screen.getByDisplayValue('0.3')).toBeInTheDocument()
      expect(probe.mock.calls).toEqual([[maya], [r2]])
      expect(updateAssistantParam).not.toHaveBeenCalled()
    } finally {
      probe.mockRestore()
    }
  })

  it('shows the active assistant and edits its sampling in place', () => {
    seedModel('llamacpp')
    render(<RunSettingsPanel onClose={onClose} />)

    expect(screen.getByText('chat:runSettings.title')).toBeInTheDocument()
    expect(screen.getByText('Writer')).toBeInTheDocument()

    fireEvent.change(screen.getByDisplayValue('0.3'), {
      target: { value: '1.2' },
    })
    expect(updateAssistantParam).toHaveBeenCalledWith(
      'writer',
      'temperature',
      1.2
    )

    fireEvent.click(
      screen.getByRole('button', { name: 'chat:runSettings.close' })
    )
    expect(onClose).toHaveBeenCalled()
  })

  it('keeps the original avatar of the default assistant', () => {
    seedModel('llamacpp')
    useAssistant.setState({
      assistants: [defaultAssistant],
      defaultAssistantId: defaultAssistant.id,
    })
    render(<RunSettingsPanel />)

    expect(screen.getByAltText('Custom avatar')).toHaveAttribute(
      'src',
      '/images/transparent-logo.png'
    )
  })

  it('shows the initial of an assistant without an avatar, in the trigger and the list', async () => {
    useAssistant.setState({
      assistants: [
        ...useAssistant.getState().assistants,
        {
          id: 'qa',
          name: 'RC 2.2.0 QA Assistant',
          instructions: '',
          parameters: {},
        } as unknown as Assistant,
      ],
      defaultAssistantId: 'qa',
    })
    seedModel('llamacpp')
    render(<RunSettingsPanel onClose={onClose} />)

    const trigger = screen.getByRole('button', {
      name: /RC 2\.2\.0 QA Assistant/,
    })
    expect(
      trigger.querySelector('[data-slot="avatar-fallback"]')
    ).toHaveTextContent(/^R$/)

    await userEvent.setup().click(trigger)
    const item = await screen.findByRole('menuitem', {
      name: /RC 2\.2\.0 QA Assistant/,
    })
    expect(
      item.querySelector('[data-slot="avatar-fallback"]')
    ).toHaveTextContent(/^R$/)
  })

  it('keeps None selected and lets the user switch back to an assistant', async () => {
    seedModel('llamacpp')
    render(<RunSettingsPanel onClose={onClose} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /Writer/ }))
    await user.click(
      await screen.findByRole('menuitem', { name: /assistants:none/ })
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'assistants:instructions' })
    )
    expect(screen.getByLabelText('assistants:instructions')).toBeDisabled()
    expect(useAssistant.getState().pendingAssistant).toBeNull()
    await user.click(screen.getByRole('button', { name: /assistants:none/ }))
    await user.click(await screen.findByRole('menuitem', { name: /Writer/ }))
    expect(screen.getByLabelText('assistants:instructions')).toHaveValue(
      'Be terse.'
    )
  })

  it('creates an assistant from the dropdown and makes it the active one', async () => {
    const createAssistant = vi.fn().mockResolvedValue(undefined)
    seedServiceHub({
      models: {
        stopModel: vi.fn(),
        startModel: vi.fn(),
        getActiveModels: vi.fn().mockResolvedValue([]),
      } as unknown as ModelsService,
      assistants: {
        createAssistant,
      } as unknown as ReturnType<ServiceHub['assistants']>,
    })
    seedModel('llamacpp')
    render(<RunSettingsPanel onClose={onClose} />)

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /Writer/ }))
    await user.click(
      await screen.findByRole('menuitem', { name: 'assistants:addAssistant' })
    )

    const nameField = await screen.findByPlaceholderText('assistants:enterName')
    fireEvent.change(nameField, { target: { value: 'Reviewer' } })
    fireEvent.click(screen.getByRole('button', { name: 'assistants:save' }))

    const state = useAssistant.getState()
    expect(state.assistants.map((a) => a.name)).toContain('Reviewer')
    expect(state.pendingAssistant?.name).toBe('Reviewer')
    expect(createAssistant).toHaveBeenCalled()
  })

  it('edits the active assistant system prompt in place', async () => {
    const createAssistant = vi.fn().mockResolvedValue(undefined)
    seedServiceHub({
      models: {
        stopModel: vi.fn(),
        startModel: vi.fn(),
        getActiveModels: vi.fn().mockResolvedValue([]),
      } as unknown as ModelsService,
      assistants: {
        createAssistant,
      } as unknown as ReturnType<ServiceHub['assistants']>,
    })
    seedModel('llamacpp')
    render(<RunSettingsPanel onClose={onClose} />)

    expect(screen.queryByLabelText('assistants:instructions')).toBeNull()
    fireEvent.click(
      screen.getByRole('button', { name: 'assistants:instructions' })
    )
    const field = screen.getByLabelText('assistants:instructions')
    expect(field).toHaveValue('Be terse.')

    fireEvent.change(field, { target: { value: 'Answer in Russian.' } })

    expect(field).toHaveValue('Answer in Russian.')
    expect(useAssistant.getState().assistants[0].instructions).toBe(
      'Answer in Russian.'
    )
    // The store persists text through a 300 ms debounce. Waiting here both
    // verifies that write and prevents the suite-wide ServiceHub cleanup from
    // racing a timer left behind by this test.
    await waitFor(() =>
      expect(createAssistant).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'writer',
          instructions: 'Answer in Russian.',
        })
      )
    )
  })

  it('omits the advanced switch when only the context controls apply', () => {
    seedModel('mlx')
    render(<RunSettingsPanel presentation="popover" onClose={onClose} />)
    expect(
      screen.getByRole('slider', { name: 'assistants:contextSize' })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('switch', {
        name: 'chat:runSettings.advancedSettings',
      })
    ).toBeNull()
  })

  it('reveals the model load options behind the advanced switch', () => {
    seedModel('llamacpp')
    render(<RunSettingsPanel onClose={onClose} />)

    expect(screen.getByText('chat:runSettings.model')).toBeInTheDocument()
    expect(screen.getByText('8.0K')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'GPU Layers' })
    ).not.toBeInTheDocument()

    act(() => {
      fireEvent.click(
        screen.getByRole('switch', {
          name: 'chat:runSettings.advancedSettings',
        })
      )
    })
    expect(
      screen.getByRole('button', { name: 'GPU Layers' })
    ).toBeInTheDocument()
    // Context length has its own slider above, so it is not listed twice.
    expect(
      screen.queryByRole('button', { name: 'Context Size' })
    ).not.toBeInTheDocument()
  })

  it('says how much context this device holds, from the core plan', async () => {
    fetchContextPlan.mockResolvedValueOnce({
      recommendedCtx: 32768,
      maxCtx: 32768,
      basis: 'unified',
    })
    seedModel('mlx')
    await act(async () => {
      render(<RunSettingsPanel onClose={onClose} />)
    })

    expect(fetchContextPlan).toHaveBeenCalledWith('mlx', 'test-model')
    expect(
      await screen.findByTestId('run-settings-device-max')
    ).toHaveTextContent('assistants:contextSizeDeviceMax')
  })

  it('shows no device hint without a plan, and marks a committed context as chosen', async () => {
    seedModel('llamacpp')
    await act(async () => {
      render(<RunSettingsPanel onClose={onClose} />)
    })
    expect(screen.queryByTestId('run-settings-device-max')).toBeNull()

    await act(async () => {
      fireEvent.keyDown(
        screen.getByRole('slider', { name: 'assistants:contextSize' }),
        { key: 'ArrowRight' }
      )
    })
    const settings = useModelProvider.getState().getProviderByName('llamacpp')
      ?.models[0].settings
    expect(settings?.ctx_len.controller_props.value).toBe(9216)
    expect(settings?.[CTX_LEN_USER_SET_KEY]?.controller_props.value).toBe(true)
  })

  it.each(['openai', 'chatgpt'])(
    'shows only assistant and system prompt controls for cloud provider %s',
    (provider) => {
      seedModel(provider)
      render(<RunSettingsPanel onClose={onClose} />)

      expect(screen.getByText('Writer')).toBeInTheDocument()
      fireEvent.click(
        screen.getByRole('button', { name: 'assistants:instructions' })
      )
      expect(
        screen.getByLabelText('assistants:instructions')
      ).toBeInTheDocument()
      expect(
        screen.queryByText('chat:runSettings.model')
      ).not.toBeInTheDocument()
      expect(
        screen.queryByText('assistants:paramCategory.sampling')
      ).not.toBeInTheDocument()
      expect(
        screen.queryByText('assistants:paramCategory.penalties')
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', {
          name: 'chat:runSettings.resetSampling',
        })
      ).not.toBeInTheDocument()
    }
  )

  it('puts dragged sliders back on the defaults in one click', () => {
    const createAssistant = vi.fn().mockResolvedValue(undefined)
    seedServiceHub({
      models: {
        stopModel: vi.fn(),
        startModel: vi.fn(),
        getActiveModels: vi.fn().mockResolvedValue([]),
      } as unknown as ModelsService,
      assistants: {
        createAssistant,
      } as unknown as ReturnType<ServiceHub['assistants']>,
    })
    useAssistant.setState({
      assistants: [
        {
          id: 'writer',
          name: 'Writer',
          avatar: '✍️',
          instructions: 'Be terse.',
          parameters: {
            temperature: 1.5,
            top_p: 0.35,
            min_p: 0.83,
            stream: false,
          },
          sampling_overridden: true,
        } as unknown as Assistant,
      ],
    })
    seedModel('llamacpp')
    render(<RunSettingsPanel onClose={onClose} />)
    expect(screen.getByDisplayValue('1.5')).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: 'chat:runSettings.resetSampling' })
    )

    // The sliders the user sees are back where a new assistant starts:
    // top_p 0.8, top_k 20, repeat 1.12, and Min P on its engine default.
    for (const dragged of ['1.5', '0.35', '0.83']) {
      expect(screen.queryByDisplayValue(dragged)).not.toBeInTheDocument()
    }
    for (const restored of ['0.8', '20', '1.12', '0.05']) {
      expect(screen.getByDisplayValue(restored)).toBeInTheDocument()
    }

    // Only sampling was touched, and the reset is saved, not just shown.
    const [assistant] = useAssistant.getState().assistants
    expect(assistant.parameters).toEqual({
      stream: false,
      temperature: 0.7,
      top_k: 20,
      top_p: 0.8,
      repeat_penalty: 1.12,
    })
    expect(assistant.sampling_overridden).toBe(false)
    expect(assistant.instructions).toBe('Be terse.')
    expect(createAssistant).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'writer', sampling_overridden: false })
    )

    expect(toast.success).toHaveBeenCalledWith(
      'chat:runSettings.resetSuccess',
      {
        description: 'chat:runSettings.resetSuccessDescription',
      }
    )

    // The action stays discoverable/clickable even while already on defaults;
    // the model's load options were never part of it.
    expect(
      screen.getByRole('button', { name: 'chat:runSettings.resetSampling' })
    ).toBeEnabled()
    expect(
      useModelProvider.getState().selectedModel?.settings?.ngl.controller_props
        .value
    ).toBe(99)
  })

  it('does not show a second ambiguous Reset action in the Model section', () => {
    seedModel('llamacpp')
    render(<RunSettingsPanel onClose={onClose} />)
    expect(
      screen.queryByRole('button', { name: 'chat:runSettings.resetModel' })
    ).toBeNull()
    expect(
      screen.getByRole('button', { name: 'chat:runSettings.resetSampling' })
    ).toBeEnabled()
  })
})
