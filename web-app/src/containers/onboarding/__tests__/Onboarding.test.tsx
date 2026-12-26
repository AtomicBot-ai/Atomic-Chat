import '@/test/telemetry-ready'
import { act, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import posthog from 'posthog-js'

import * as hardware from '@/lib/onboarding/hardware-models'
import * as installer from '@/lib/onboarding/install-hardware-model'
import { strataCatalogRows } from '@/services/strata/catalog'
import strataFixture from '@/services/strata/__tests__/fixtures/catalog.json'
import { localStorageKey } from '@/constants/localStorage'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useOnboardingStore } from '@/stores/onboarding-store'

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
}))

vi.mock('posthog-js', () => ({
  default: { capture: vi.fn() },
}))
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
}))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key} ${Object.values(vars).join(' ')}` : key,
  }),
}))
vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => ({}),
  getServiceHub: () => ({}),
}))
// The model list has screens and tests of its own (ModelStep.test).
vi.mock('../steps/ModelStep', () => ({
  ModelStep: ({ next }: { next: (action?: string) => void }) => (
    <>
      <h1 tabIndex={-1}>model step</h1>
      <button onClick={() => next('download')}>pick a model</button>
    </>
  ),
}))
import { Onboarding } from '../Onboarding'

const events = () =>
  vi
    .mocked(posthog.capture)
    .mock.calls.map(
      ([name, props]) => [name, props] as [string, Record<string, unknown>]
    )
const named = (event: string) =>
  events()
    .filter(([name]) => name === event)
    .map(([, props]) => props)

describe('first-run flow', () => {
  beforeEach(() => {
    vi.mocked(posthog.capture).mockClear()
    mocks.navigate.mockClear()
    localStorage.clear()
    useOnboardingStore.getState().reset()
    useModelProvider.setState({ providers: [] } as never)
  })

  it('opens chat with the native variant ID after a verified Strata selection', async () => {
    const descriptor = strataCatalogRows(strataFixture)[0]!.strata!
    const entry = { provider: 'strata', descriptor } as const
    const eligibility = vi
      .spyOn(hardware, 'hardwareChoiceAvailable')
      .mockResolvedValue(true)
    const prepare = vi
      .spyOn(installer, 'prepareHardwareModel')
      .mockImplementation(async () => {
        useModelProvider.setState({
          providers: [
            {
              provider: 'strata',
              active: true,
              settings: [],
              models: [{ id: descriptor.variant_id }],
            },
          ],
        } as never)
        return 'ready'
      })
    try {
      useModelProvider.setState({
        providers: [{ provider: 'strata', active: true, models: [] }],
      } as never)
      const store = useOnboardingStore.getState()
      store.begin('full', 'model')
      store.choose({
        source: 'download',
        provider: 'llamacpp-upstream',
        modelId: 'original-gguf',
        matchIds: ['original-gguf'],
        title: descriptor.name,
        hardwareModels: [entry],
      })
      store.goTo('engine')
      render(<Onboarding />)
      const row = await screen.findByRole('button', {
        name: /onboarding:engine.strata/,
      })
      expect(row).toHaveAttribute('aria-pressed', 'true')
      await act(async () =>
        fireEvent.click(
          screen.getByRole('button', { name: 'onboarding:engine.prepareModel' })
        )
      )
      expect(prepare).toHaveBeenCalledOnce()
      expect(mocks.navigate).toHaveBeenCalledWith(
        expect.objectContaining({
          search: {
            threadModel: { provider: 'strata', id: descriptor.variant_id },
          },
        })
      )
    } finally {
      prepare.mockRestore()
      eligibility.mockRestore()
    }
  })

  it('resumes an older engine step, goes back and hands off once', () => {
    useOnboardingStore.getState().begin('model_engine', 'engine')
    render(<Onboarding />)
    fireEvent.click(screen.getByText('onboarding:back'))
    expect(screen.getByRole('heading', { name: 'model step' })).toHaveFocus()
    fireEvent.click(screen.getByText('pick a model'))
    expect(
      screen.getByRole('heading', { name: 'onboarding:engine.title' })
    ).toHaveFocus()
    fireEvent.click(screen.getByText('onboarding:back'))
    expect(useOnboardingStore.getState().step).toBe('model')
    fireEvent.click(screen.getByText('pick a model'))
    fireEvent.click(screen.getByTestId('onboarding-use-bundled'))
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ to: '/', replace: true })
    )
    expect(named('onboarding_completed')).toEqual([
      expect.objectContaining({
        step_reached: 'engine',
        onboarding_variant: 'model_engine',
      }),
    ])
  })

  it('requires explicit consent to leave an incompatible model downloading', () => {
    const store = useOnboardingStore.getState()
    store.begin('model_engine', 'engine')
    store.choose({
      source: 'download',
      provider: 'mlx',
      modelId: 'mlx-id',
      title: 'MLX model',
      matchIds: ['mlx-id'],
    })
    store.enqueue({
      key: 'chat',
      kind: 'chat',
      title: 'MLX model',
      taskId: 'mlx-id',
      phase: 'running',
    })
    render(<Onboarding />)
    fireEvent.click(screen.getByTestId('onboarding-use-bundled'))
    expect(screen.getByRole('dialog')).toHaveTextContent('MLX model')
    fireEvent.click(screen.getByText('onboarding:engine.stay'))
    expect(mocks.navigate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('onboarding-use-bundled'))
    fireEvent.click(screen.getByText('onboarding:engine.openAnyway'))
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({
      to: '/',
      replace: true,
      search: {},
    })
    expect(useOnboardingStore.getState()).toMatchObject({
      engineProvider: 'llamacpp-upstream',
      jobs: [{ taskId: 'mlx-id', phase: 'running' }],
    })
    expect(localStorage.getItem(localStorageKey.llamacppOnboardingDone)).toBe(
      'keep_bundled'
    )
  })

  it('comes back to an active run after "Back to setup"', () => {
    useOnboardingStore.getState().begin('full', 'model')
    useOnboardingStore.getState().handOff('chat')

    render(<Onboarding />)

    expect(useOnboardingStore.getState().phase).toBe('active')
    expect(screen.getByRole('heading', { name: 'model step' })).toBeVisible()
  })

  // Marking the job done is `OnboardingRuntime`'s, on every route; the
  // screen only shows where the run stands.
  it('says the chat model is ready once the run has it', () => {
    const store = useOnboardingStore.getState()
    store.begin('full', 'model')
    store.choose({
      source: 'download',
      provider: 'llamacpp-upstream',
      modelId: 'Qwen3.5-4B-Q4_K_M',
      title: 'Qwen3.5 4B',
      matchIds: ['Qwen3.5-4B-Q4_K_M'],
    })
    store.enqueue({
      key: 'chat',
      kind: 'chat',
      title: 'Qwen3.5 4B',
      taskId: 'Qwen3.5-4B-Q4_K_M',
      phase: 'running',
    })
    render(<Onboarding />)

    expect(
      screen.getByRole('progressbar', {
        name: 'onboarding:download.progress Qwen3.5 4B',
      })
    ).toBeInTheDocument()

    act(() => {
      useModelProvider.setState({
        providers: [
          {
            provider: 'llamacpp-upstream',
            active: true,
            models: [{ id: 'Qwen3.5-4B-Q4_K_M' }],
          },
        ],
      } as never)
      useOnboardingStore.getState().setJobPhase('chat', 'done')
    })

    const ready = screen.getByText('onboarding:download.ready Qwen3.5 4B')
    expect(ready).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    // The ready line is a new element, so its slide-in plays.
    expect(ready.closest('.ob-download-row')).toHaveClass('is-ready')
  })
})

it('keeps the engine screen on installer failure and retries the same model', async () => {
  const versions = await import('@/stores/engine-versions-store')
  const mlx = await import('@/services/engine-builds/mlx')
  const refresh = vi
    .spyOn(versions.useEngineVersionsStore.getState(), 'refresh')
    .mockResolvedValue()
  const install = vi
    .spyOn(mlx, 'installMlxEngine')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ installed: true } as never)
  vi.stubGlobal('IS_MACOS', true)
  vi.stubGlobal('IS_ARM64', true)
  try {
    localStorage.clear()
    const run = useOnboardingStore.getState()
    run.reset()
    run.begin('model_engine', 'engine')
    run.choose({
      source: 'library',
      provider: 'mlx',
      modelId: 'qwen',
      title: 'Qwen',
      matchIds: ['qwen'],
    })
    versions.useEngineVersionsStore.setState({
      engines: {
        mlx: { latest: { version: 'v2', variant: 'metal' } },
      } as never,
    })
    useModelProvider.setState({
      providers: [{ provider: 'mlx', models: [{ id: 'qwen' }] }],
    } as never)
    render(<Onboarding />)
    fireEvent.click(screen.getByText('onboarding:engine.install'))
    expect(await screen.findByRole('alert')).toHaveTextContent('offline')
    expect(useOnboardingStore.getState().phase).toBe('active')
    fireEvent.click(screen.getByText('onboarding:engine.install'))
    await vi.waitFor(() =>
      expect(useOnboardingStore.getState().phase).toBe('handedOff')
    )
    expect(install).toHaveBeenCalledTimes(2)
    expect(useModelProvider.getState().selectedProvider).toBe('mlx')
  } finally {
    refresh.mockRestore()
    install.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('opens chat during an MLX install and retries a late failure without navigating again', async () => {
  const versions = await import('@/stores/engine-versions-store')
  const mlx = await import('@/services/engine-builds/mlx')
  const { OnboardingHandoffPanel } = await import('../OnboardingHandoffPanel')
  const refresh = vi
    .spyOn(versions.useEngineVersionsStore.getState(), 'refresh')
    .mockResolvedValue()
  let reject!: (error: Error) => void
  const install = vi
    .spyOn(mlx, 'installMlxEngine')
    .mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail
        })
    )
    .mockResolvedValueOnce({ installed: true } as never)
  vi.stubGlobal('IS_MACOS', true)
  vi.stubGlobal('IS_ARM64', true)
  try {
    localStorage.clear()
    mocks.navigate.mockClear()
    const run = useOnboardingStore.getState()
    run.reset()
    run.begin('model_engine', 'engine')
    run.choose({
      source: 'library',
      provider: 'mlx',
      modelId: 'qwen',
      title: 'Qwen',
      matchIds: ['qwen'],
    })
    versions.useEngineVersionsStore.setState({
      engines: {
        mlx: { latest: { version: 'v2', variant: 'metal' } },
      } as never,
    })
    useModelProvider.setState({
      providers: [{ provider: 'mlx', models: [{ id: 'qwen' }] }],
    } as never)
    const page = render(<Onboarding />)
    fireEvent.click(screen.getByText('onboarding:engine.install'))
    const progress = screen.getByRole('progressbar')
    expect(progress).not.toHaveAttribute('aria-valuenow')
    act(() =>
      mlx.useMlxEngineInstallStore.setState({
        progress: { transferred: 30, total: 100 },
      })
    )
    expect(progress).toHaveAttribute('aria-valuenow', '30')
    fireEvent.click(screen.getByText('onboarding:engine.openApp'))
    expect(mocks.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: '/', search: {} })
    )
    expect(useModelProvider.getState().selectedModel).toBeNull()
    expect(useOnboardingStore.getState().phase).toBe('handedOff')
    page.unmount()
    await act(async () => reject(new Error('offline')))
    render(<OnboardingHandoffPanel />)
    expect(screen.getByRole('alert')).toHaveTextContent('offline')
    await act(async () =>
      fireEvent.click(screen.getByText('onboarding-handoff:retry'))
    )
    expect(useOnboardingStore.getState().engineSetup).toBeNull()
    expect(install).toHaveBeenCalledTimes(2)
    expect(mocks.navigate).toHaveBeenCalledOnce()
  } finally {
    refresh.mockRestore()
    install.mockRestore()
    mlx.useMlxEngineInstallStore.setState({ progress: null })
    vi.unstubAllGlobals()
  }
})
