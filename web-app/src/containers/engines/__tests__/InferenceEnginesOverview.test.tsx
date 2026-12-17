import { EngineManager, type AIEngine } from '@janhq/core'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { installEngineUpdate } from '@/hooks/useEngineUpdate'
import { useModelProvider } from '@/hooks/useModelProvider'
import * as platform from '@/lib/platform/engine'
import type { AudioStatus } from '@/services/audio/types'
import type { EngineBuild, EngineVersions } from '@/services/engines/types'
import { useAudioGenerationStore } from '@/stores/audio-generation-store'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/hooks/useEngineUpdate', () => ({ installEngineUpdate: vi.fn() }))
vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => ({
    providers: () => ({ getProviders: async () => [] }),
  }),
  getServiceHub: () => ({}),
  isServiceHubInitialized: () => false,
}))
// An engine's settings form is its page's, with tests of its own.
vi.mock('@/containers/engines/EngineDetail', () => ({
  EngineDetail: () => null,
}))
vi.mock('@/lib/platform/const', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/platform/const')>()
  return {
    PlatformFeatures: new Proxy(actual.PlatformFeatures, {
      get: (target, key) =>
        key === 'turboquantEngine' || key === 'audioGeneration'
          ? true
          : key === 'mediaGeneration' || key === 'voiceInput'
            ? false
            : target[key as keyof typeof target],
    }),
  }
})

const { InferenceEnginesOverview } = await import('../InferenceEnginesOverview')

const engine = (provider: string) =>
  ({
    provider,
    active: true,
    persist: true,
    settings: [],
    models: [{ id: 'qwen' }],
  }) as unknown as ModelProvider

const engineBuild = (
  version: string,
  origin: EngineBuild['origin']
): EngineBuild => ({
  version,
  variant: 'macos-arm64',
  origin,
  active: false,
  in_use: false,
  removable: origin !== 'bundled',
  ...(origin === 'bundled' && { not_removable_reason: 'bundled' as const }),
})

const versions = (
  id: string,
  builds: EngineBuild[],
  active: EngineVersions['active']
): EngineVersions => ({
  engine: id as EngineVersions['engine'],
  kind: 'llamacpp',
  active_choice: 'client',
  builds,
  active,
  latest: null,
  update: { needed: false, target: null, apply: 'swap' },
  source: 'remote',
  source_error: null,
  error: null,
})

const statusOf = (provider: string) =>
  within(screen.getByTestId(`engine-row-${provider}`)).getByRole('status')

describe('unavailable engines', () => {
  const section = () =>
    within(screen.getByRole('region', { name: 'providers:overview.unavailable' }))

  const toggle = () =>
    section().getByRole('button', { name: 'providers:overview.unavailable' })

  it('starts folded and toggles the list from its heading', () => {
    useModelProvider.setState({ providers: [engine('llamacpp-upstream')] })
    useEngineVersionsStore.setState({ engines: {} })
    render(<InferenceEnginesOverview />)
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(section().queryByRole('list')).toBeNull()
    fireEvent.click(toggle())
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(section().getByRole('list').textContent).toContain('MLX')
    fireEvent.click(toggle())
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(section().queryByRole('list')).toBeNull()
  })

  it('lists unsupported engines once without actions and keeps disabled or uninstalled engines usable', () => {
    useModelProvider.setState({
      providers: [
        engine('llamacpp-upstream'),
        { ...engine('llamacpp'), active: false },
        engine('foundry-local'),
        engine('atomic-engine'),
      ],
    })
    useEngineVersionsStore.setState({
      engines: {
        'llamacpp-upstream': versions('llamacpp-upstream', [], null),
        'foundry-local': versions('foundry-local', [], null),
        'atomic-engine': versions('atomic-engine', [], { version: 'old', variant: 'x64' }),
        strata: {
          ...versions('strata', [], null),
          error: { code: 'UPSTREAM_ERROR', message: 'offline' },
        },
      },
    })
    const excluded = platform.isEngineExcluded
    const guard = vi.spyOn(platform, 'isEngineExcluded').mockImplementation((id) =>
      excluded(id, true, true)
    )
    render(<InferenceEnginesOverview openEngine="atomic-engine" />)
    fireEvent.click(toggle())
    guard.mockRestore()

    expect(screen.queryByTestId('engine-row-atomic-engine')).toBeNull()
    const atomic = section().getByText('Atomic Engine').closest('li')!
    expect(within(atomic).getByRole('status').textContent).toBe(
      'providers:overview.updateStatus.unavailable'
    )
    expect(section().getByText('GenieX')).toBeTruthy()
    expect(section().getByText('MLX')).toBeTruthy()
    expect(within(section().getByRole('list')).queryByRole('button')).toBeNull()
    expect(section().queryByText('Strata')).toBeNull()
    expect(section().queryByText('audio.cpp')).toBeNull()
    expect(section().queryByText('llama.cpp turboquant')).toBeNull()
    expect(section().queryByText('Foundry Local')).toBeNull()
    expect(screen.getByTestId('engine-row-llamacpp')).toBeTruthy()
    expect(statusOf('foundry-local').dataset.status).toBe('notInstalled')
  })

  it('waits for the hardware check even when the core has a version entry', async () => {
    const manager = new EngineManager()
    const gated = (provider: string, known: boolean) =>
      ({
        provider,
        isHidden: () => true,
        visibilityKnown: () => known,
        refreshVisibility: async () => false,
      }) as unknown as AIEngine
    manager.register(gated('vllm', true))
    manager.register(gated('sglang', false))
    const instance = vi.spyOn(EngineManager, 'instance').mockReturnValue(manager)
    useModelProvider.setState({ providers: [engine('llamacpp-upstream')] })
    useEngineVersionsStore.setState({
      engines: {
        vllm: versions('vllm', [], null),
        sglang: versions('sglang', [], null),
      },
    })
    try {
      render(<InferenceEnginesOverview />)
      fireEvent.click(toggle())
      expect(await section().findByText('vLLM')).toBeTruthy()
      expect(section().queryByText('SGLang')).toBeNull()
    } finally {
      instance.mockRestore()
    }
  })

  it('does not infer host support from an empty versions store', () => {
    useModelProvider.setState({ providers: [engine('llamacpp-upstream')] })
    useEngineVersionsStore.setState({ engines: {} })
    render(<InferenceEnginesOverview />)
    fireEvent.click(toggle())
    expect(section().queryByText('GenieX')).toBeNull()
  })
})

describe('the audio engine row', () => {
  const audioVersions = (update?: Partial<EngineVersions['update']>) => ({
    ...versions('audio-cpp', [engineBuild('v0.9.3', 'downloaded')], {
      version: 'v0.9.3',
      variant: 'macos-arm64',
    }),
    kind: 'engine-build' as const,
    active_choice: 'core' as const,
    ...(update
      ? {
          update: {
            needed: false,
            target: null,
            apply: 'swap' as const,
            ...update,
          },
        }
      : {}),
  })

  beforeEach(() => {
    useModelProvider.setState({ providers: [engine('llamacpp-upstream')] })
  })

  it('is not drawn while the core does not report the engine (core 0.20.5)', () => {
    act(() =>
      useEngineVersionsStore.setState({
        engines: {
          'llamacpp-upstream': versions('llamacpp-upstream', [], null),
        },
        error: null,
      })
    )

    render(<InferenceEnginesOverview />)

    expect(screen.getByTestId('engine-row-llamacpp-upstream')).toBeTruthy()
    expect(screen.queryByTestId('engine-row-audio-cpp')).toBeNull()
    expect(screen.queryByText('audios:engine.groupTitle')).toBeNull()
  })

  it('appears once the core reports it, and offers the core’s update', () => {
    act(() =>
      useEngineVersionsStore.setState({
        engines: {
          'audio-cpp': audioVersions({
            needed: true,
            target: { version: 'v0.9.4', variant: 'macos-arm64' },
          }),
        },
        error: null,
      })
    )

    render(<InferenceEnginesOverview />)

    const row = screen.getByTestId('engine-row-audio-cpp')
    expect(row.textContent).toContain('audio.cpp')
    expect(row.textContent).toContain('audios:engine.rowDescription')
    expect(within(row).getByRole('status')).toBeTruthy()
  })

  it('unfolds to Install while no build is on this computer', () => {
    const bind = vi.fn(async () => {})
    const installEngine = vi.fn(async () => {})
    useAudioGenerationStore.setState({
      bind,
      installEngine,
      core: 'ready',
      status: {
        install: { state: 'not-installed' },
        model: { state: 'unloaded', loaded: null },
        activeJob: null,
        outputDir: '/audios',
        idleUnloadSecs: 600,
      } as AudioStatus,
      hostBackendId: 'macos-arm64',
      hostBackendResolved: true,
      engineDownloadBytes: 70_064_498,
    })
    act(() =>
      useEngineVersionsStore.setState({
        engines: {
          'audio-cpp': {
            ...versions('audio-cpp', [], null),
            kind: 'engine-build',
            active_choice: 'core',
          },
        },
        error: null,
      })
    )

    render(<InferenceEnginesOverview />)

    const row = screen.getByTestId('engine-row-audio-cpp')
    expect(within(row).getByRole('status').dataset.status).toBe('notInstalled')
    act(() =>
      within(row)
        .getByRole('button', { name: 'providers:overview.expandSettings' })
        .click()
    )

    expect(bind).toHaveBeenCalledTimes(1)
    expect(within(row).queryByTestId('engine-builds-audio-cpp')).toBeNull()
    act(() => within(row).getByTestId('audio-engine-install').click())
    expect(installEngine).toHaveBeenCalledTimes(1)
  })
})

describe('opening the page for one engine (the model picker’s gear)', () => {
  beforeEach(() => {
    useModelProvider.setState({
      providers: [engine('llamacpp-upstream'), engine('llamacpp'), engine('atomic-engine')],
    })
    act(() => useEngineVersionsStore.setState({ engines: {}, error: null }))
  })

  const settingsOf = (provider: string) =>
    within(screen.getByTestId(`engine-row-${provider}`)).queryByRole('region')

  it.each(['llamacpp-upstream', 'atomic-engine'])('unfolds the %s row and scrolls to it, leaving the others folded', (id) => {
    const original = Element.prototype.scrollIntoView
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    try {
      render(<InferenceEnginesOverview openEngine={id} />)

      expect(settingsOf(id)).not.toBeNull()
      expect(settingsOf('llamacpp')).toBeNull()
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      expect(scrollIntoView.mock.contexts[0]).toBe(
        screen.getByTestId(`engine-row-${id}`)
      )
    } finally {
      Element.prototype.scrollIntoView = original
    }
  })

  it('unfolds the row again for a later link to it, after it was folded', () => {
    const { rerender } = render(
      <InferenceEnginesOverview openEngine="llamacpp-upstream" />
    )
    act(() =>
      within(screen.getByTestId('engine-row-llamacpp-upstream'))
        .getByRole('button', {
          name: 'providers:overview.collapseSettings',
        })
        .click()
    )
    expect(settingsOf('llamacpp-upstream')).toBeNull()

    // The update banner's reinstall links here again, asking to confirm.
    rerender(
      <InferenceEnginesOverview openEngine="llamacpp-upstream" engineUpdate />
    )

    expect(settingsOf('llamacpp-upstream')).not.toBeNull()
  })

  it('keeps every row folded without one', () => {
    render(<InferenceEnginesOverview />)

    expect(settingsOf('llamacpp-upstream')).toBeNull()
    expect(settingsOf('llamacpp')).toBeNull()
  })
})

describe('the status of a language engine row', () => {
  beforeEach(() => {
    useModelProvider.setState({
      providers: [
        engine('llamacpp-upstream'),
        engine('llamacpp'),
        engine('atomic-prism'),
      ],
    })
  })

  // QA 2.2.21: TurboQuant held the bundled and a downloaded build, neither active, and its row
  // said "Not installed".
  it('says no build is active when builds are installed but none is', () => {
    act(() => {
      useEngineVersionsStore.setState({
        engines: {
          'llamacpp-upstream': versions(
            'llamacpp-upstream',
            [{ ...engineBuild('b11443', 'bundled'), active: true }],
            { version: 'b11443', variant: 'macos-arm64' }
          ),
          'llamacpp': versions(
            'llamacpp',
            [
              engineBuild('b10298-2.0.0', 'bundled'),
              engineBuild('b10269-1.6.0', 'downloaded'),
            ],
            null
          ),
          'atomic-prism': versions('atomic-prism', [], null),
        },
      })
    })

    render(<InferenceEnginesOverview />)

    expect(statusOf('llamacpp')).toHaveAttribute('data-status', 'noActiveBuild')
    expect(statusOf('llamacpp')).toHaveTextContent(
      'providers:overview.updateStatus.noActiveBuild'
    )
    // "Not installed" stays for an engine with nothing on disk.
    expect(statusOf('atomic-prism')).toHaveTextContent(
      'providers:overview.updateStatus.notInstalled'
    )
    expect(statusOf('llamacpp-upstream')).toHaveTextContent(
      'providers:overview.updateStatus.upToDate'
    )
  })
})

it('shows the message from a serialized Strata update error', async () => {
  const toastError = vi.spyOn(toast, 'error')
  try {
    vi.mocked(installEngineUpdate).mockRejectedValueOnce({
      code: 'ENGINE_INSTALL_FAILED',
      message: 'Could not install the engine build.',
    })
    useModelProvider.setState({ providers: [engine('strata')] })
    useEngineVersionsStore.setState({
      engines: {
        strata: {
          ...versions('strata', [engineBuild('strata-0.1.59-r7', 'downloaded')], {
            version: 'strata-0.1.59-r7',
            variant: 'macos-arm64',
          }),
          kind: 'engine-build',
          active_choice: 'core',
          update: {
            needed: true,
            target: { version: 'strata-0.1.77-r2', variant: 'macos-arm64' },
            apply: 'swap',
          },
        },
      },
      error: null,
    })

    render(<InferenceEnginesOverview />)
    const row = screen.getByTestId('engine-row-strata')
    await act(async () => {
      within(row).getByRole('button', { name: 'providers:overview.updateEngine' }).click()
    })

    expect(
      within(row).getByRole('button', { name: 'providers:overview.updateEngine' })
    ).toBeEnabled()
    expect(toastError).toHaveBeenCalledWith('providers:overview.updateFailed', {
      description: 'Could not install the engine build.',
    })
  } finally {
    toastError.mockRestore()
  }
})
