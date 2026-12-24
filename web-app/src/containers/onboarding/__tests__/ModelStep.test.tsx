import '@/test/telemetry-ready'
import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react'
import '@testing-library/jest-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import posthog from 'posthog-js'

import * as hardwareOptions from '../useHardwareModels'
import { atomicModelCatalogBaseline } from '@janhq/core'
import { describeHardware } from '@/lib/hardware-tier'
import { strataCatalogRows } from '@/services/strata/catalog'
import strataFixture from '@/services/strata/__tests__/fixtures/catalog.json'
import type { LocalModelCandidate } from '@/services/models/localScan'
import type { CatalogModel, ModelQuant } from '@/services/models/types'
import { useOnboardingStore } from '@/stores/onboarding-store'

import type { DownloadOption, ModelOption } from '../useModelOptions'

vi.mock('@/containers/fastflowlm/FastFlowLmEnginePanel', () => ({
  FastFlowLmEnginePanel: () => <div>FLM engine installation</div>,
}))
vi.mock('@/containers/fastflowlm/FastFlowLmPreparation', () => ({
  FastFlowLmPreparation: () => <div>NPU preparation</div>,
}))
vi.mock('@/services/engine-builds/fastflowlm', () => ({
  installFastFlowLmEngine: vi.fn(),
  useFastFlowLmEngineInstallStore: (select: (state: unknown) => unknown) =>
    select({ installing: false }),
}))
vi.mock('@/services/fastflowlm/core', () => ({
  checkFastFlowLmModel: vi.fn(async () => ({
    verdict: 'environment-not-ready',
    reason: 'Prepare the NPU first',
  })),
}))
vi.mock('@/services/fastflowlm/install', () => ({ installFastFlowLm: vi.fn() }))

const mocks = vi.hoisted(() => ({
  options: {} as Record<string, unknown>,
  startGguf: vi.fn(() => 'Qwen3.5-4B-Q4_K_M'),
  startMlx: vi.fn(async () => true),
  importBackground: vi.fn(),
  engineImport: vi.fn(async () => undefined),
  cancel: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }))
vi.mock('posthog-js', () => ({
  default: { capture: vi.fn() },
}))
vi.mock('@janhq/core', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  EngineManager: {
    instance: () => ({ get: () => ({ import: mocks.engineImport }) }),
  },
}))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key} ${Object.values(vars).join(' ')}` : key,
  }),
}))
vi.mock('@/hooks/useServiceHub', () => ({ useServiceHub: () => ({}) }))
vi.mock('@/lib/downloadCancellation', async (original) => ({
  ...(await original<object>()),
  cancelDownload: mocks.cancel,
}))
vi.mock('../useModelOptions', () => ({
  useModelOptions: () => mocks.options,
}))
vi.mock('@/lib/onboarding/downloads', () => ({
  startGgufCatalogDownload: mocks.startGguf,
  startMlxCatalogDownload: mocks.startMlx,
  importCandidatesInBackground: mocks.importBackground,
  providerForCandidate: () => 'llamacpp-upstream',
}))

import { ModelStep } from '../steps/ModelStep'

const catalog = {
  model_name: 'unsloth/Qwen3.5-4B-GGUF',
  developer: 'unsloth',
} as CatalogModel

const download = (overrides: Partial<DownloadOption> = {}): DownloadOption => ({
  kind: 'download',
  key: 'download:qwen',
  title: 'Qwen3.5 4B',
  detail: 'Everyday chat, writing & code',
  iconSrc: null,
  catalog,
  variant: { model_id: 'Qwen3.5-4B-Q4_K_M', path: 'q4.gguf' } as ModelQuant,
  isMlx: false,
  taskId: 'Qwen3.5-4B-Q4_K_M',
  provider: 'llamacpp-upstream',
  matchIds: ['Qwen3.5-4B-Q4_K_M', 'unsloth/Qwen3_5-4B-Q4_K_M'],
  sizeLabel: '2.5 GB',
  sizeBytes: 2.5 * 1024 ** 3,
  fit: 'ok',
  bestFit: true,
  source: 'recommended',
  position: 0,
  ...overrides,
})

const found: ModelOption = {
  kind: 'scan',
  key: 'scan:/lm/llama.gguf',
  title: 'Llama 3.1 8B',
  detail: 'onboarding:model.tagline.general',
  iconSrc: null,
  provider: 'llamacpp-upstream',
  matchIds: ['llama.gguf'],
  candidate: {
    id: 'llama.gguf',
    displayName: 'Llama 3.1 8B',
    path: '/lm/llama.gguf',
    format: 'gguf',
    source: 'lmstudio',
    runnable: true,
  } as LocalModelCandidate,
}

const fromHub = download({
  key: 'huggingface:bartowski/Mistral-7B-Instruct-v0.3-GGUF',
  title: 'Mistral 7B Instruct v0.3',
  detail: 'onboarding:model.tagline.agent',
  catalog: {
    model_name: 'bartowski/Mistral-7B-Instruct-v0.3-GGUF',
    developer: 'bartowski',
  } as CatalogModel,
  variant: { model_id: 'Mistral-7B-Q4_K_M', path: 'm.gguf' } as ModelQuant,
  taskId: 'Mistral-7B-Q4_K_M',
  matchIds: ['Mistral-7B-Q4_K_M'],
  sizeLabel: '4.4 GB',
  sizeBytes: 4.4 * 1024 ** 3,
  bestFit: false,
  source: 'huggingface',
  position: 1,
})

function withOptions({
  onDevice = [],
  recommended = [download()],
  huggingFace = [],
}: {
  onDevice?: ModelOption[]
  recommended?: DownloadOption[]
  huggingFace?: DownloadOption[]
}) {
  mocks.options = {
    ready: true,
    catalogLoading: false,
    onDevice,
    detected: onDevice.filter((option) => option.kind === 'scan'),
    library: onDevice.filter((option) => option.kind === 'library'),
    recommended,
    huggingFace,
    device: { name: 'Apple M2', memoryGb: 16, freeGb: 84 },
    tier: 'unified_16',
    tierReady: true,
    tierFinal: true,
    tierResolvedMs: 0,
    profile: null,
  }
}

const named = (event: string) =>
  vi
    .mocked(posthog.capture)
    .mock.calls.filter(([name]) => name === event)
    .map(([, props]) => props as Record<string, unknown>)

describe('model step', () => {
  const next = vi.fn()
  const handOff = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    useOnboardingStore.getState().reset()
    useOnboardingStore.getState().begin('full', 'model')
  })

  it('combines editions, changes the download and keeps local files separate in Simple', () => {
    const uncensored = download({
      key: 'edited',
      title: 'Qwen3.5 4B Uncensored',
      sizeLabel: '3.8 GB',
      taskId: 'Qwen3.5-4B-Uncensored-Q6_K',
      catalog: { ...catalog, model_name: 'unsloth/Qwen3.5-4B-Uncensored-GGUF' },
      variant: {
        model_id: 'Qwen3.5-4B-Uncensored-Q6_K',
        path: 'edited.gguf',
      } as ModelQuant,
      matchIds: ['Qwen3.5-4B-Uncensored-Q6_K'],
    })
    const local: ModelOption = {
      kind: 'library',
      modelId: download().taskId,
      matchIds: download().matchIds,
      key: 'library:qwen',
      provider: download().provider,
      title: 'On disk',
      iconSrc: null,
      detail: 'Installed',
    }
    withOptions({
      recommended: [download(), uncensored],
      onDevice: [local],
      huggingFace: [fromHub],
    })
    const advanced = vi.fn()
    const { container } = render(
      <ModelStep next={next} onAdvanced={advanced} />
    )
    expect(container.querySelectorAll('.ob-card')).toHaveLength(1)
    expect(screen.queryByText(fromHub.title)).toBeNull()
    const toggle = screen.getByRole('button', {
      name: /onboarding:model.onDevice/,
    })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveTextContent('1')
    expect(screen.queryByText('On disk')).toBeNull()
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('button', { name: /On disk/ }))
    fireEvent.click(toggle)
    expect(toggle).toHaveTextContent('On disk')
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: /On disk/ })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.getByText('hub:useModel')).toBeEnabled()
    fireEvent.click(screen.getByRole('switch'))
    fireEvent.click(
      screen.getByRole('button', { name: /hub:download.*3.8 GB/ })
    )
    expect(
      useOnboardingStore.getState().choice?.pendingDownload?.variant?.path
    ).toBe('edited.gguf')
    expect(mocks.startGguf).not.toHaveBeenCalled()
    expect(next).toHaveBeenCalledWith('download')
  })

  it('shows a switch on each pinned Uncensored card and uses the selected regular file', () => {
    const make = (name: string, edited: boolean) => {
      const repo =
        'AtomicChat/' + name + (edited ? '-Uncensored' : '') + '-GGUF'
      const taskId = repo + '-Q4_K_M'
      return download({
        key: repo,
        title: name,
        taskId,
        catalog: { ...catalog, model_name: repo },
        variant: { model_id: taskId, path: repo + '/model.gguf' } as ModelQuant,
        matchIds: [taskId],
      })
    }
    const names = ['Muse-Glimmer-1.5-30B', 'Qwen4-35B-A3B', 'LFM2.5-24B-A2B']
    withOptions({ recommended: names.map((name) => make(name, true)) })
    mocks.options.editions = names.map((name) => make(name, false))
    render(<ModelStep next={next} onAdvanced={vi.fn()} />)
    const switches = screen.getAllByRole('switch')
    expect(switches).toHaveLength(3)
    for (const toggle of switches) expect(toggle).toBeChecked()
    const cards = screen.getAllByRole('article')
    expect(cards[0]).toHaveTextContent('Reasoning')
    expect(cards[1]).toHaveTextContent('Everyday & agents')
    expect(cards[2]).toHaveTextContent('Fast replies')
    fireEvent.click(switches[1])
    expect(cards[1]).toHaveTextContent('Everyday & agents')
    expect(switches[1]).not.toBeChecked()
    expect(switches[0]).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: /hub:download/ }))
    expect(
      useOnboardingStore.getState().choice?.pendingDownload?.variant?.path
    ).toBe('AtomicChat/Qwen4-35B-A3B-GGUF/model.gguf')
  })

  it.each([true, false])(
    'uses the exact Glimmer file with Uncensored set to %s',
    (edited) => {
      const make = (suffix: string) => {
        const repo = 'AtomicChat/Muse-Glimmer-1.5-30B' + suffix
        const taskId = repo + '-IQ3_S'
        return download({
          key: taskId,
          taskId,
          matchIds: [taskId],
          catalog: { ...catalog, model_name: repo + '-GGUF' },
          variant: { model_id: taskId, path: taskId + '.gguf' } as ModelQuant,
        })
      }
      const regular = make('')
      const uncensored = make('-Uncensored')
      withOptions({ recommended: [uncensored] })
      mocks.options.editions = [regular]
      render(<ModelStep next={next} onAdvanced={vi.fn()} />)
      const toggle = screen.getByRole('switch')
      expect(toggle).toBeChecked()
      fireEvent.click(toggle)
      if (edited) fireEvent.click(toggle)
      fireEvent.click(screen.getByRole('button', { name: /hub:download/ }))
      const expected = edited ? uncensored : regular
      expect(useOnboardingStore.getState().choice).toMatchObject({
        modelId: expected.taskId,
        pendingDownload: {
          catalog: expected.catalog,
          variant: expected.variant,
        },
      })
    }
  )

  it('keeps the Qwen and Glimmer pairs and sends the third card to Strata', () => {
    const names = ['Other', 'Qwen4-35B-A3B', 'Muse-Glimmer-1.5-30B']
    const rows = (suffix: string) =>
      names.map((name, position) => {
        const repo = 'AtomicChat/' + name + suffix + '-GGUF'
        return download({
          key: repo,
          title: name,
          position,
          catalog: { ...catalog, model_name: repo },
        })
      })
    withOptions({ recommended: rows('-Uncensored') })
    mocks.options.editions = rows('')
    mocks.options.profile = describeHardware({
      total_memory: 16384,
      gpus: [{ total_memory: 8192 }],
    })
    const descriptor = strataCatalogRows(atomicModelCatalogBaseline()).find(
      (row) => row.strata?.variant_id === 'q2-0-dflash2'
    )!.strata!
    const entry = { provider: 'strata', descriptor, simplePick: true } as const
    const hook = vi
      .spyOn(hardwareOptions, 'useHardwareModels')
      .mockReturnValue({
        models: [entry],
        matchingWeights: () => null,
      })
    try {
      render(<ModelStep next={next} onAdvanced={vi.fn()} />)
      const cards = screen.getAllByRole('article')
      expect(cards).toHaveLength(3)
      expect(cards[0]).toHaveTextContent('Qwen4')
      expect(cards[1]).toHaveTextContent('Muse-Glimmer')
      expect(screen.getAllByRole('switch')).toHaveLength(2)
      expect(cards[2]).toHaveTextContent('Strata')
      expect(cards[2]).toHaveTextContent('Coding')
      expect(cards[2]).toHaveTextContent('Qwen3.8 Flash Next')
      fireEvent.click(within(cards[2]).getByRole('button'))
      fireEvent.click(
        screen.getByRole('button', { name: /hub:download.*63.8 GB/ })
      )
      expect(useOnboardingStore.getState().choice).toMatchObject({
        source: 'download',
        provider: 'strata',
        modelId: descriptor.variant_id,
        hardwareModels: [entry],
      })
      expect(next).toHaveBeenCalledWith('use_model')
      expect(mocks.startGguf).not.toHaveBeenCalled()
    } finally {
      hook.mockRestore()
    }
  })

  it('preserves a manual third-card selection when CUDA discovery finishes late', () => {
    const rows = ['one', 'two', 'three'].map((name, position) =>
      download({
        key: name,
        taskId: name,
        title: name,
        position,
        catalog: { ...catalog, model_name: 'owner/' + name + '-GGUF' },
      })
    )
    withOptions({ recommended: rows })
    mocks.options.profile = describeHardware({
      total_memory: 16384,
      gpus: [{ total_memory: 8192 }],
    })
    const hook = vi
      .spyOn(hardwareOptions, 'useHardwareModels')
      .mockReturnValue({
        models: [],
        matchingWeights: () => null,
      })
    try {
      const view = render(<ModelStep next={next} onAdvanced={vi.fn()} />)
      fireEvent.click(screen.getByText('three'))
      const descriptor = strataCatalogRows(atomicModelCatalogBaseline()).find(
        (row) => row.strata?.variant_id === 'q2-0-dflash2'
      )!.strata!
      hook.mockReturnValue({
        models: [{ provider: 'strata', descriptor, simplePick: true }],
        matchingWeights: () => null,
      })
      view.rerender(<ModelStep next={next} onAdvanced={vi.fn()} />)
      expect(screen.queryByText('Strata')).toBeNull()
      expect(screen.getByRole('button', { name: /three/ })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      fireEvent.click(screen.getByRole('button', { name: /hub:download/ }))
      expect(useOnboardingStore.getState().choice?.modelId).toBe('three')
    } finally {
      hook.mockRestore()
    }
  })

  it('keeps the MLX SNAC audio codec out of the local chat choices', () => {
    const id = 'mlx-community/snac_24khz'
    withOptions({
      onDevice: [
        {
          kind: 'library',
          modelId: id,
          key: id,
          provider: 'mlx',
          matchIds: [id],
          title: 'Snac 24khz',
          iconSrc: null,
          detail: '',
        },
      ],
    })
    render(<ModelStep next={next} onAdvanced={vi.fn()} />)
    expect(screen.queryByText('onboarding:model.onDevice')).toBeNull()
  })

  it('does not show an edition switch for a single edition and reuses an installed file', () => {
    const file = download()
    withOptions({
      recommended: [file],
      onDevice: [
        {
          kind: 'library',
          modelId: file.taskId,
          matchIds: file.matchIds,
          key: 'local',
          provider: file.provider,
          title: 'On disk',
          iconSrc: null,
          detail: 'Installed',
        },
      ],
    })
    render(<ModelStep next={next} onAdvanced={vi.fn()} />)
    expect(screen.queryByRole('switch')).toBeNull()
    fireEvent.click(screen.getByText('hub:useModel'))
    expect(useOnboardingStore.getState().choice?.source).toBe('library')
    expect(mocks.startGguf).not.toHaveBeenCalled()
  })

  it('offers Strata first and defers the ordinary GGUF transfer until the engine is chosen', async () => {
    withOptions({})
    const descriptor = strataCatalogRows(strataFixture)[0]!.strata!
    const entry = { provider: 'strata', descriptor } as const
    const hook = vi
      .spyOn(hardwareOptions, 'useHardwareModels')
      .mockReturnValue({
        models: [entry],
        matchingWeights: () => Promise.resolve([entry]),
      })
    try {
      render(<ModelStep next={next} />)
      const first = screen.getAllByRole('radio')[0]!
      expect(first).toHaveAttribute('aria-checked', 'true')
      expect(first).toHaveTextContent(descriptor.name)
      fireEvent.click(screen.getByRole('radio', { name: /Qwen3.5 4B/ }))
      fireEvent.click(
        screen.getByRole('button', { name: /onboarding:continue/ })
      )
      await waitFor(() => expect(next).toHaveBeenCalledWith('download'))
      expect(mocks.startGguf).not.toHaveBeenCalled()
      expect(useOnboardingStore.getState().choice).toMatchObject({
        provider: 'llamacpp-upstream',
        hardwareModels: [entry],
        pendingDownload: { taskId: 'Qwen3.5-4B-Q4_K_M' },
      })
    } finally {
      hook.mockRestore()
    }
  })

  it('describes the machine and leads with the best fit, each row with its tagline', () => {
    withOptions({})
    render(<ModelStep next={next} handOff={handOff} />)

    expect(screen.getByText('Apple M2')).toBeInTheDocument()
    expect(
      screen.getByText(
        'onboarding:model.memory 16 · onboarding:model.freeStorage 84'
      )
    ).toBeInTheDocument()
    const best = screen.getByRole('radio', { name: /Qwen3.5 4B/ })
    expect(best).toHaveAttribute('aria-checked', 'true')
    expect(best).toHaveTextContent('Everyday chat, writing & code')
    expect(best).toHaveTextContent(
      'onboarding:model.size 2.5 GB · onboarding:model.aboutMemory 4'
    )
    expect(named('setup_screen_shown')[0]).toMatchObject({
      recommended_count: 1,
      primary_model_id: 'Qwen3.5-4B-Q4_K_M',
    })
  })

  it('shows dedicated VRAM, system RAM and a CPU offload note on the affected model', () => {
    withOptions({ recommended: [download({ usesSystemRam: true })] })
    mocks.options.profile = { memoryKind: 'vram', vramMib: 8192 }
    render(<ModelStep next={next} handOff={handOff} />)
    expect(
      screen.getByText(/onboarding:model.vram 8 · onboarding:model.memory 16/)
    ).toBeInTheDocument()
    expect(screen.getByRole('radio')).toHaveTextContent(
      'onboarding:model.cpuOffload'
    )
  })

  // The Windows probe takes up to 15 s: the event waits for the real tier,
  // and says how long it took.
  it('reports the screen once the hardware tier is final, with its real wait', () => {
    withOptions({})
    mocks.options = {
      ...mocks.options,
      tierReady: false,
      tierFinal: false,
      tierResolvedMs: null,
    }
    const { rerender } = render(<ModelStep next={next} handOff={handOff} />)
    expect(named('setup_screen_shown')).toEqual([])

    mocks.options = {
      ...mocks.options,
      tierReady: true,
      tierFinal: true,
      tierResolvedMs: 14_200,
    }
    rerender(<ModelStep next={next} handOff={handOff} />)
    expect(named('setup_screen_shown')).toEqual([
      expect.objectContaining({
        hardware_tier_resolved: true,
        hardware_tier_resolved_ms: 14_200,
      }),
    ])
  })

  it('still reports the screen when the user leaves it before the tier is final', () => {
    withOptions({})
    mocks.options = {
      ...mocks.options,
      tierReady: false,
      tierFinal: false,
      tierResolvedMs: null,
    }
    const { unmount } = render(<ModelStep next={next} handOff={handOff} />)
    unmount()
    expect(named('setup_screen_shown')).toEqual([
      expect.objectContaining({
        hardware_tier_resolved: false,
        hardware_tier_resolved_ms: null,
      }),
    ])
  })

  it('starts the download, queues it as the chat model and moves on', () => {
    withOptions({})
    render(<ModelStep next={next} handOff={handOff} />)

    fireEvent.click(screen.getByRole('button', { name: /onboarding:continue/ }))

    expect(mocks.startGguf).toHaveBeenCalledWith(
      catalog,
      expect.objectContaining({ model_id: 'Qwen3.5-4B-Q4_K_M' }),
      undefined,
      expect.objectContaining({ requestOrigin: 'onboarding' })
    )
    expect(useOnboardingStore.getState()).toMatchObject({
      jobs: [{ key: 'chat', taskId: 'Qwen3.5-4B-Q4_K_M', phase: 'running' }],
      choice: { source: 'download', modelId: 'Qwen3.5-4B-Q4_K_M' },
    })
    expect(next).toHaveBeenCalledWith('download')
    expect(named('recommended_model_clicked')[0]).toMatchObject({
      format: 'GGUF',
      position: 0,
    })
  })

  it('asks before downloading a model that will not fit', () => {
    withOptions({ recommended: [download({ fit: 'no', bestFit: false })] })
    render(<ModelStep next={next} handOff={handOff} />)

    fireEvent.click(screen.getByRole('button', { name: /onboarding:continue/ }))

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(mocks.startGguf).not.toHaveBeenCalled()
    expect(useOnboardingStore.getState().choice).toBeNull()
  })

  it('preselects a model found on disk and imports it on Use', () => {
    withOptions({ onDevice: [found] })
    render(<ModelStep next={next} handOff={handOff} />)

    const row = screen.getByRole('radio', { name: /Llama 3.1 8B/ })
    expect(row).toHaveAttribute('aria-checked', 'true')
    expect(row).toHaveTextContent('onboarding:model.tagline.general')
    expect(row).toHaveTextContent('onboarding:model.foundIn LM Studio')
    expect(screen.getByText('onboarding:model.readyHere')).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: /onboarding:model.use Llama 3.1 8B/ })
    )

    expect(mocks.engineImport).toHaveBeenCalledWith('llama.gguf', {
      modelPath: '/lm/llama.gguf',
      mmprojPath: undefined,
      source: 'lmstudio',
    })
    expect(useOnboardingStore.getState().choice).toMatchObject({
      source: 'scan',
      modelId: 'llama.gguf',
    })
    expect(next).toHaveBeenCalledWith('use_model')
    expect(named('setup_local_model_run')[0]).toMatchObject({
      trigger: 'manual',
      scan_source: 'lmstudio',
    })
  })

  it('distinguishes the same downloaded model offered by two engines', () => {
    withOptions({
      onDevice: ['llamacpp-upstream', 'llamacpp'].map((provider) => ({
        kind: 'library',
        key: `library:${provider}:gemma`,
        title: 'Gemma 4 E2B',
        detail: 'Everyday chat',
        iconSrc: null,
        provider,
        modelId: 'gemma',
        matchIds: ['gemma'],
      })),
    })
    render(<ModelStep next={next} handOff={handOff} />)
    const rows = screen.getAllByRole('radio', { name: /Gemma 4 E2B/ })
    expect(
      within(rows[0]).getByText('onboarding:model.downloaded · llama.cpp')
    ).toBeVisible()
    expect(
      within(rows[1]).getByText(
        'onboarding:model.downloaded · llama.cpp turboquant'
      )
    ).toBeVisible()
    fireEvent.click(rows[1])
    fireEvent.click(
      screen.getByRole('button', { name: /onboarding:model.use Gemma/ })
    )
    expect(useOnboardingStore.getState().choice?.provider).toBe('llamacpp')
  })

  it('takes a model already in the library without downloading', () => {
    withOptions({
      onDevice: [
        {
          kind: 'library',
          key: 'library:mlx:qwen',
          title: 'Qwen MLX',
          detail: 'onboarding:model.tagline.general',
          iconSrc: null,
          provider: 'mlx',
          modelId: 'Qwen3-4B-4bit',
          matchIds: ['Qwen3-4B-4bit'],
        },
      ],
    })
    render(<ModelStep next={next} handOff={handOff} />)

    fireEvent.click(
      screen.getByRole('button', { name: /onboarding:model.use Qwen MLX/ })
    )

    expect(mocks.startGguf).not.toHaveBeenCalled()
    expect(useOnboardingStore.getState().choice).toMatchObject({
      source: 'library',
      provider: 'mlx',
    })
  })

  it('switches to another row on click', () => {
    withOptions({ onDevice: [found] })
    render(<ModelStep next={next} handOff={handOff} />)

    fireEvent.click(screen.getByRole('radio', { name: /Qwen3.5 4B/ }))

    expect(screen.getByRole('radio', { name: /Qwen3.5 4B/ })).toHaveAttribute(
      'aria-checked',
      'true'
    )
    expect(
      screen.getByRole('button', { name: /onboarding:continue/ })
    ).toBeInTheDocument()
  })

  it('does not download twice when the user comes back to the step', () => {
    withOptions({})
    useOnboardingStore.getState().choose({
      source: 'download',
      provider: 'llamacpp-upstream',
      modelId: 'Qwen3.5-4B-Q4_K_M',
      title: 'Qwen3.5 4B',
      matchIds: ['Qwen3.5-4B-Q4_K_M'],
    })
    render(<ModelStep next={next} handOff={handOff} />)

    fireEvent.click(screen.getByRole('button', { name: /onboarding:continue/ }))

    expect(mocks.startGguf).not.toHaveBeenCalled()
    expect(useOnboardingStore.getState().jobs).toEqual([])
    expect(next).toHaveBeenCalledWith('continue')
  })

  it('lets the user go on without a model when nothing can be offered', () => {
    withOptions({ recommended: [] })
    render(<ModelStep next={next} handOff={handOff} />)

    expect(
      screen.getByText('onboarding:model.noRecommendations')
    ).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { name: /onboarding:model.continueWithout/ })
    )
    expect(next).toHaveBeenCalledWith('no_model')
  })

  it('offers Hugging Face models after the recommendations and downloads the one picked', () => {
    withOptions({ huggingFace: [fromHub] })
    render(<ModelStep next={next} handOff={handOff} />)

    const hub = screen.getByRole('radiogroup', {
      name: 'onboarding:model.huggingFace',
    })
    const row = screen.getByRole('radio', { name: /Mistral 7B Instruct/ })
    expect(hub).toContainElement(row)
    expect(row).toHaveTextContent('onboarding:model.tagline.agent')
    expect(
      screen.getByRole('radiogroup', { name: 'onboarding:model.recommended' })
    ).not.toContainElement(row)

    fireEvent.click(row)
    expect(screen.getByText('onboarding:model.size 4.4 GB')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /onboarding:continue/ }))

    expect(mocks.startGguf).toHaveBeenCalledWith(
      fromHub.catalog,
      expect.objectContaining({ model_id: 'Mistral-7B-Q4_K_M' }),
      undefined,
      expect.objectContaining({ requestOrigin: 'onboarding' })
    )
    expect(useOnboardingStore.getState().choice).toMatchObject({
      source: 'download',
      modelId: 'Mistral-7B-Q4_K_M',
      title: 'Mistral 7B Instruct v0.3',
    })
    expect(named('recommended_model_clicked')[0]).toMatchObject({
      position: 1,
    })
  })

  it('stops the first download when the user comes back for another model', () => {
    withOptions({ huggingFace: [fromHub] })
    useOnboardingStore.getState().enqueue({
      key: 'chat',
      kind: 'chat',
      title: 'Qwen3.5 4B',
      taskId: 'Qwen3.5-4B-Q4_K_M',
      phase: 'running',
    })
    useOnboardingStore.getState().choose({
      source: 'download',
      provider: 'llamacpp-upstream',
      modelId: 'Qwen3.5-4B-Q4_K_M',
      title: 'Qwen3.5 4B',
      matchIds: ['Qwen3.5-4B-Q4_K_M'],
    })
    render(<ModelStep next={next} handOff={handOff} />)

    fireEvent.click(screen.getByRole('radio', { name: /Mistral 7B Instruct/ }))
    fireEvent.click(screen.getByRole('button', { name: /onboarding:continue/ }))

    expect(mocks.cancel).toHaveBeenCalledWith(
      { id: 'Qwen3.5-4B-Q4_K_M', name: 'Qwen3.5-4B-Q4_K_M' },
      {}
    )
    expect(useOnboardingStore.getState().jobs).toEqual([
      expect.objectContaining({ key: 'chat', taskId: 'Mistral-7B-Q4_K_M' }),
    ])
  })
})

it('offers the usual models without an FLM catalog or setup panel', () => {
  useOnboardingStore.getState().reset()
  withOptions({ recommended: [download()], huggingFace: [fromHub] })
  // Ignore even a stale injected shelf from an earlier QA build.
  mocks.options.fastflowlm = [
    download({ title: 'FLM catalog row', provider: 'fastflowlm' }),
  ]
  render(<ModelStep next={vi.fn()} handOff={vi.fn()} />)
  expect(screen.getByRole('radio', { name: /Qwen3.5/ })).toBeVisible()
  expect(screen.getByRole('radio', { name: /Mistral/ })).toBeVisible()
  expect(screen.queryByText('FLM catalog row')).not.toBeInTheDocument()
  expect(screen.queryByText('NPU preparation')).not.toBeInTheDocument()
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
})

it('ignores an earlier QA FLM selection and downloads the ordinary selected model', () => {
  useOnboardingStore.getState().reset()
  useOnboardingStore.getState().selectModelOption('fastflowlm:old')
  withOptions({ recommended: [download()] })
  const next = vi.fn()
  render(<ModelStep next={next} handOff={vi.fn()} />)
  expect(screen.getByRole('radio', { name: /Qwen3.5/ })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  fireEvent.click(screen.getByRole('button', { name: /onboarding:continue/ }))
  expect(next).toHaveBeenCalledWith('download')
  expect(useOnboardingStore.getState().choice?.provider).toBe(
    'llamacpp-upstream'
  )
})
