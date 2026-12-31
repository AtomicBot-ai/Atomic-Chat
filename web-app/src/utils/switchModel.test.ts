import '@/test/telemetry-ready'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import type { ServiceHub } from '@/services'
import { captureHandledError } from '@/lib/sentry'
import {
  isRecoverableModelLoadCode,
  lastLoadIdForModel,
  resetLoadIdsForTests,
  resetModelLoadThrottlesForTests,
  sanitizeStderrTail,
  shouldCaptureModelLoadSentry,
  shouldEmitModelLoadFailure,
} from '@/lib/telemetry'
import { registerRemoteProvider } from '@/utils/registerRemoteProvider'
import {
  holdModel,
  pendingModelStart,
  resetModelLifecycleForTests,
  shareModelStart,
} from '@/lib/model-lifecycle'
import {
  cancelModelLoad,
  describeModelLoadFailure,
  installMlxEngineAndLoad,
  isExplicitSwitchPending,
  isModelLoadCancelled,
  planOomRetry,
  selectThreadModelIfNone,
  shouldAttemptAutoStart,
  splitModelLoadError,
  stopAllLocalModelsByUser,
  switchToModel,
  unloadModelByUser,
} from './switchModel'

const { appState, localApiState, modelProviderState, startServer, stopServer } =
  vi.hoisted(() => ({
    appState: {
      serverStatus: 'running' as 'running' | 'stopped' | 'pending',
      activeModels: [] as string[],
      userStoppedModels: [] as string[],
      setServerStatus: vi.fn(),
      setActiveModels: vi.fn(),
      // Mirrors the store: the stop record is what the auto-start gate reads.
      setUserStoppedModels: vi.fn((keys: string[]) => {
        appState.userStoppedModels = keys
      }),
      updateLoadingModel: vi.fn(),
      setLoadingModelProgress: vi.fn(),
      setLoadingModelCancelling: vi.fn(),
    },
    localApiState: {
      enableOnStartup: false,
      serverHost: '127.0.0.1',
      serverPort: 1337,
      apiPrefix: '/v1',
      apiKey: '',
      trustedHosts: [] as string[],
      corsEnabled: true,
      verboseLogs: false,
      proxyTimeout: 600,
      setServerPort: vi.fn(),
      setDefaultModelLocalApiServer: vi.fn(),
      setLastServerModels: vi.fn(),
    },
    modelProviderState: {
      providers: [
        {
          provider: 'mlx',
          models: [{ id: 'broken-model' }],
        },
        {
          provider: 'llamacpp-upstream',
          models: [{ id: 'shared-model' }],
          settings: [] as unknown[],
        },
      ] as Array<Record<string, unknown>>,
      selectedProvider: '',
      selectedModel: null as { id: string } | null,
      selectModelProvider: vi.fn(),
      // `model_load` reads the provider's fit flag through this; without it
      // the event threw inside its own try and was never captured.
      getProviderByName: (name: string) =>
        (modelProviderState.providers as Array<Record<string, unknown>>).find(
          (p) => p.provider === name
        ),
      // Mirrors the store: a partial update replaces the listed fields.
      updateProvider: (name: string, data: Record<string, unknown>) => {
        const list = modelProviderState.providers as Array<
          Record<string, unknown>
        >
        const index = list.findIndex((p) => p.provider === name)
        if (index !== -1) list[index] = { ...list[index], ...data }
      },
    },
    startServer: vi.fn(),
    stopServer: vi.fn(),
  }))

vi.mock('sonner', () => ({
  toast: {
    dismiss: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}))

vi.mock('@/hooks/useAppState', () => ({
  modelStopKey: (providerName: string, modelId: string) =>
    `${providerName}::${modelId}`,
  useAppState: {
    getState: () => appState,
  },
}))

vi.mock('@/hooks/useLocalApiServer', () => ({
  useLocalApiServer: {
    getState: () => localApiState,
  },
}))

vi.mock('@/hooks/useModelProvider', () => ({
  useModelProvider: {
    getState: () => modelProviderState,
  },
}))

vi.mock('@/hooks/useModelLoad', () => ({
  useModelLoad: {
    getState: () => ({ setModelLoadError: vi.fn() }),
  },
}))

const updateCurrentThreadModel = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/useThreads', () => ({
  useThreads: {
    getState: () => ({ updateCurrentThreadModel }),
  },
}))

vi.mock('@/utils/registerRemoteProvider', () => ({
  isKeylessRemoteProvider: vi.fn(() => false),
  isSubscriptionProvider: vi.fn((name: string) => name === 'chatgpt'),
  registerRemoteProvider: vi.fn(),
}))

// Agents Atomic Chat opened, and what the user says about cutting them off.
const agentGuard = vi.hoisted(() => ({
  decideAgentsBeforeSwitch: vi.fn(
    async (): Promise<
      | { kind: 'proceed' }
      | { kind: 'declined' }
      | { kind: 'restart'; agents: Array<{ id: string; name: string }> }
    > => ({ kind: 'proceed' })
  ),
  reopenAgentsAfterSwitch: vi.fn(async () => {}),
  reportAgentsStopped: vi.fn(),
  stopAgentsForSwitch: vi.fn(async () => {}),
}))
vi.mock('@/utils/agentSwitchGuard', () => agentGuard)

vi.mock('@/utils/activeModelsSync', () => ({
  syncActiveModelsFromEngines: vi.fn(),
}))

// Partial mock: only the pieces this suite needs to pin down. Listing every
// export instead meant each new telemetry property broke these tests with a
// missing-export error rather than a real failure.
vi.mock('@/lib/telemetry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/telemetry')>()),
  isRecoverableModelLoadCode: vi.fn(() => true),
  loadBackendFromProvider: vi.fn(() => 'mlx'),
  mmprojProjectorType: vi.fn(() => null),
  modelLoadSource: vi.fn(() => 'local'),
  oomSubtype: vi.fn(() => null),
  quantFromModelId: vi.fn(() => null),
  sanitizeStderrTail: vi.fn(() => ''),
  shouldCaptureModelLoadSentry: vi.fn(() => false),
  shouldEmitModelLoadFailure: vi.fn(() => false),
}))

vi.mock('@/lib/sentry', () => ({
  captureHandledError: vi.fn(),
}))

vi.mock('posthog-js', () => ({
  // `has_opted_in_capturing` is what `queuedCapture` checks before sending;
  // without it every event would sit in the startup queue instead.
  default: { capture: vi.fn() },
}))

vi.mock('@/i18n/setup', () => ({
  default: { t: (key: string) => key },
}))

const mlxEngine = vi.hoisted(() => ({
  installMlxEngine: vi.fn(),
  pendingMlxEngineInstall: vi.fn((): Promise<unknown> | null => null),
}))
vi.mock('@/services/engine-builds/mlx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/engine-builds/mlx')>()),
  ...mlxEngine,
}))

// In-memory stand-in for the local engines: which model ids each provider has
// loaded. The stop/start methods mirror `DefaultModelsService` so a test can
// assert which copies were unloaded and what is still loaded after a switch,
// not just which method ran.
const createLoadedEngines = (initial: Record<string, string[]>) => {
  const engines = new Map(
    Object.entries(initial).map(([provider, ids]) => [provider, [...ids]])
  )
  const unloaded: string[] = []
  const keep = (provider: string, predicate: (id: string) => boolean) => {
    const ids = engines.get(provider) ?? []
    for (const id of ids) {
      if (!predicate(id)) unloaded.push(`${provider}::${id}`)
    }
    engines.set(provider, ids.filter(predicate))
  }
  return {
    unloaded,
    getActiveModels: async (provider?: string) =>
      provider === undefined
        ? [...engines.values()].flat()
        : [...(engines.get(provider) ?? [])],
    stopAllModels: async () => {
      for (const provider of engines.keys()) keep(provider, () => false)
    },
    stopAllModelsExcept: async (modelId: string, providerName: string) => {
      for (const provider of engines.keys()) {
        keep(provider, (id) => provider === providerName && id === modelId)
      }
    },
    startModel: async (provider: { provider: string }, modelId: string) => {
      const ids = engines.get(provider.provider) ?? []
      if (!ids.includes(modelId))
        engines.set(provider.provider, [...ids, modelId])
    },
    snapshot: () => Object.fromEntries(engines),
  }
}

describe('switchToModel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    appState.serverStatus = 'running'
    startServer.mockResolvedValue(1337)
    stopServer.mockResolvedValue(undefined)
    window.core = {
      api: {
        startServer,
        stopServer,
      },
    } as typeof window.core
  })

  it('recognizes the installed DeepSeek alias before stopping an active model', async () => {
    const providerName = 'atomic-engine'
    const modelId = 'AtomicChat/DeepSeek-V4.1-Flash-1214-Uncensored-GSQ-RCO-v2-Q2_K-Fast'
    const alias = modelId.split('/')[1].replace('4.1', '4_1')
    const engines = createLoadedEngines({ [providerName]: [alias] })
    const serviceHub = {
      app: () => ({ getServerStatus: async () => true }),
      models: () => engines,
    } as unknown as ServiceHub
    modelProviderState.providers.push({ provider: providerName, models: [{ id: alias }] })
    try {
      await switchToModel({ modelId, providerName, serviceHub })
      expect(modelProviderState.selectModelProvider).toHaveBeenCalledWith(providerName, alias)
      expect(engines.snapshot()).toEqual({ [providerName]: [alias] })
    } finally {
      modelProviderState.providers.pop()
    }
  })

  it('switches the model for a new chat without changing the previous conversation', async () => {
    const providerName = 'llamacpp-upstream'
    const modelId = 'org/installed'
    const engines = createLoadedEngines({ [providerName]: [modelId] })
    const serviceHub = {
      app: () => ({ getServerStatus: async () => true }),
      models: () => engines,
    } as unknown as ServiceHub
    await switchToModel({ modelId, providerName, serviceHub, updateCurrentThread: false })
    expect(modelProviderState.selectModelProvider).toHaveBeenCalledWith(providerName, modelId)
    expect(engines.snapshot()).toEqual({ [providerName]: [modelId] })
    expect(updateCurrentThreadModel).not.toHaveBeenCalled()
  })

  it('restores a previously running API server after model load failure', async () => {
    const models = {
      getActiveModels: vi.fn().mockResolvedValue([]),
      stopAllModels: vi.fn().mockResolvedValue(undefined),
      stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
      startModel: vi
        .fn()
        .mockRejectedValue(new Error('missing vision weights')),
    }
    const serviceHub = {
      app: () => ({
        getServerStatus: vi.fn().mockResolvedValue(false),
      }),
      models: () => models,
    } as unknown as ServiceHub

    await expect(
      switchToModel({
        modelId: 'broken-model',
        providerName: 'mlx',
        serviceHub,
        isAutoStart: true,
      })
    ).rejects.toThrow('missing vision weights')

    expect(stopServer).toHaveBeenCalledOnce()
    expect(startServer).toHaveBeenCalledOnce()
    expect(appState.setServerStatus).toHaveBeenLastCalledWith('running')
    expect(toast.error).toHaveBeenCalledWith(
      'model-errors:modelLoadFailedTitle',
      expect.any(Object)
    )
  })

  it('offers a missing MLX engine in the toast, then loads the same model once it is in', async () => {
    const startModel = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('MLX is not installed.'), {
          code: 'BINARY_NOT_FOUND',
        })
      )
      .mockResolvedValue(undefined)
    const serviceHub = {
      app: () => ({ getServerStatus: vi.fn().mockResolvedValue(false) }),
      models: () => ({
        getActiveModels: vi.fn().mockResolvedValue([]),
        stopAllModels: vi.fn().mockResolvedValue(undefined),
        stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
        startModel,
      }),
    } as unknown as ServiceHub
    mlxEngine.installMlxEngine.mockResolvedValue({ installed: true })

    await expect(
      switchToModel({
        modelId: 'broken-model',
        providerName: 'mlx',
        serviceHub,
      })
    ).rejects.toMatchObject({ code: 'BINARY_NOT_FOUND' })

    const [title, options] = vi.mocked(toast.error).mock.calls.at(-1) as [
      string,
      { duration: number; action: { label: string; onClick: () => void } },
    ]
    expect(title).toBe('model-errors:mlxEngineMissingTitle')
    expect(options.duration).toBe(Infinity)
    expect(options.action.label).toBe('model-errors:mlxEngineMissingAction')
    expect(mlxEngine.installMlxEngine).not.toHaveBeenCalled()

    options.action.onClick()
    await vi.waitFor(() => expect(startModel).toHaveBeenCalledTimes(2))
    expect(mlxEngine.installMlxEngine).toHaveBeenCalledTimes(1)
    expect(mlxEngine.installMlxEngine.mock.invocationCallOrder[0]).toBeLessThan(
      startModel.mock.invocationCallOrder[1]
    )
  })

  it('says a failed MLX engine install with a Retry, and stays quiet about a cancelled one', async () => {
    const startModel = vi.fn()
    const serviceHub = {
      models: () => ({ startModel }),
    } as unknown as ServiceHub
    const params = { modelId: 'broken-model', providerName: 'mlx', serviceHub }

    mlxEngine.installMlxEngine.mockRejectedValue({
      code: 'CANCELLED',
      message: 'Download cancelled',
    })
    await installMlxEngineAndLoad(params)
    expect(toast.error).not.toHaveBeenCalled()

    mlxEngine.installMlxEngine.mockRejectedValue({
      code: 'UNSUPPORTED_BACKEND',
      message: 'MLX needs Apple silicon.',
    })
    await installMlxEngineAndLoad(params)
    const [title, options] = vi.mocked(toast.error).mock.calls.at(-1) as [
      string,
      { description: string; action: { label: string } },
    ]
    expect(title).toBe('settings:mlxEngine.installFailed')
    expect(options.description).toBe('MLX needs Apple silicon.')
    expect(options.action.label).toBe('common:retry')
    expect(startModel).not.toHaveBeenCalled()
  })

  it('leaves a local engine failure to the core and reports a cloud one', async () => {
    vi.mocked(isRecoverableModelLoadCode).mockReturnValue(false)
    vi.mocked(shouldCaptureModelLoadSentry).mockReturnValue(true)
    const failingHub = () =>
      ({
        app: () => ({ getServerStatus: vi.fn().mockResolvedValue(false) }),
        models: () => ({
          getActiveModels: vi.fn().mockResolvedValue([]),
          stopAllModels: vi.fn().mockResolvedValue(undefined),
          stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
          startModel: vi.fn().mockRejectedValue(new Error('engine crashed')),
        }),
      }) as unknown as ServiceHub

    await expect(
      switchToModel({
        modelId: 'local-model',
        providerName: 'mlx',
        serviceHub: failingHub(),
      })
    ).rejects.toThrow('engine crashed')
    expect(captureHandledError).not.toHaveBeenCalled()

    modelProviderState.providers.push({
      provider: 'openai',
      api_key: 'sk-test',
      models: [{ id: 'cloud-model' }],
    })
    vi.mocked(registerRemoteProvider).mockRejectedValueOnce(
      new Error('provider refused')
    )
    try {
      await expect(
        switchToModel({
          modelId: 'cloud-model',
          providerName: 'openai',
          serviceHub: failingHub(),
        })
      ).rejects.toThrow('provider refused')
    } finally {
      modelProviderState.providers.pop()
    }
    expect(captureHandledError).toHaveBeenCalledOnce()
    expect(vi.mocked(captureHandledError).mock.calls[0]?.[2]).toMatchObject({
      feature: 'model_load',
      backend: 'openai',
    })
    vi.mocked(isRecoverableModelLoadCode).mockReturnValue(true)
    vi.mocked(shouldCaptureModelLoadSentry).mockReturnValue(false)
  })

  it('reports the core diag of a failed load as properties, not as stderr', async () => {
    vi.mocked(shouldEmitModelLoadFailure).mockReturnValueOnce(true)
    const failure = Object.assign(new Error('engine exited'), {
      code: 'GPU_BACKEND_INCOMPATIBLE',
      details: [
        'ggml_cuda_init: no CUDA-capable device is detected',
        'atomic-core-diag {"exit_code":-1073741795,"signal":null,"stage":"spawn","backend":"cuda-12.4","build":"b6000","fallback_from":"cuda-12.4","fallback_to":"cpu","fallback_ok":false,"empty_stderr":false}',
      ].join('\n'),
    })
    const serviceHub = {
      app: () => ({ getServerStatus: vi.fn().mockResolvedValue(false) }),
      models: () => ({
        getActiveModels: vi.fn().mockResolvedValue([]),
        stopAllModels: vi.fn().mockResolvedValue(undefined),
        stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
        startModel: vi.fn().mockRejectedValue(failure),
      }),
    } as unknown as ServiceHub

    await expect(
      switchToModel({
        modelId: 'broken-model',
        providerName: 'mlx',
        serviceHub,
      })
    ).rejects.toThrow()

    const posthog = (await import('posthog-js')).default
    const load = vi
      .mocked(posthog.capture)
      .mock.calls.find(([event]) => event === 'model_load')?.[1]
    expect(load).toMatchObject({
      load_status: 'failed',
      load_id: expect.any(String),
      error_code: 'GPU_BACKEND_INCOMPATIBLE',
      load_failure_kind: 'gpu_backend_incompatible',
      exit_code: -1073741795,
      exit_signal: null,
      startup_stage: 'spawn',
      ran_backend: 'cuda-12.4',
      engine_build: 'b6000',
      fallback_from: 'cuda-12.4',
      fallback_to: 'cpu',
      fallback_ok: false,
      empty_stderr: false,
    })
    // The diag line is reported above, not left in the stderr tail.
    expect(sanitizeStderrTail).toHaveBeenCalledWith(
      'ggml_cuda_init: no CUDA-capable device is detected'
    )
  })

  it('remembers a successful load so the next chat request can join to it', async () => {
    resetModelLoadThrottlesForTests()
    resetLoadIdsForTests()
    const loaded = createLoadedEngines({ 'llamacpp-upstream': [] })
    const serviceHub = {
      app: () => ({ getServerStatus: vi.fn().mockResolvedValue(true) }),
      models: () => ({
        getActiveModels: vi.fn(loaded.getActiveModels),
        stopAllModels: vi.fn(loaded.stopAllModels),
        stopAllModelsExcept: vi.fn(loaded.stopAllModelsExcept),
        startModel: vi.fn(loaded.startModel),
      }),
    } as unknown as ServiceHub

    await switchToModel({
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
      serviceHub,
    })

    const posthog = (await import('posthog-js')).default
    const load = vi
      .mocked(posthog.capture)
      .mock.calls.find(([event]) => event === 'model_load')?.[1] as
      | Record<string, unknown>
      | undefined
    expect(load?.load_status).toBe('success')
    expect(load?.load_id).toEqual(expect.any(String))
    expect(lastLoadIdForModel('shared-model', 'llamacpp-upstream')).toBe(
      load?.load_id
    )
  })

  it('keeps the target engine running and only unloads copies in other providers', async () => {
    // The same GGUF is loaded in both llama.cpp engines (post-download
    // auto-start landed in TurboQuant while the chat loaded upstream). A
    // switch to upstream must drop the TurboQuant copy only — never the
    // upstream server, which may be streaming an answer right now.
    const loaded = createLoadedEngines({
      'llamacpp': ['shared-model'],
      'llamacpp-upstream': ['shared-model'],
    })
    const models = {
      getActiveModels: vi.fn(loaded.getActiveModels),
      stopAllModels: vi.fn(loaded.stopAllModels),
      stopAllModelsExcept: vi.fn(loaded.stopAllModelsExcept),
      startModel: vi.fn(loaded.startModel),
    }
    const serviceHub = {
      app: () => ({
        getServerStatus: vi.fn().mockResolvedValue(true),
      }),
      models: () => models,
    } as unknown as ServiceHub

    await switchToModel({
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
      serviceHub,
    })

    expect(models.stopAllModelsExcept).toHaveBeenCalledWith(
      'shared-model',
      'llamacpp-upstream'
    )
    expect(models.stopAllModels).not.toHaveBeenCalled()
    expect(appState.setActiveModels).toHaveBeenCalledWith(['shared-model'])
    // Only the TurboQuant copy was unloaded; the upstream copy never went down.
    expect(loaded.unloaded).toEqual(['llamacpp::shared-model'])
    expect(loaded.snapshot()).toEqual({
      'llamacpp': [],
      'llamacpp-upstream': ['shared-model'],
    })
  })

  it('still stops every local engine when switching to a cloud model', async () => {
    const loaded = createLoadedEngines({
      'llamacpp-upstream': ['shared-model'],
      'mlx': ['broken-model'],
    })
    const models = {
      getActiveModels: vi.fn(loaded.getActiveModels),
      stopAllModels: vi.fn(loaded.stopAllModels),
      stopAllModelsExcept: vi.fn(loaded.stopAllModelsExcept),
      startModel: vi.fn(loaded.startModel),
    }
    const serviceHub = {
      app: () => ({
        getServerStatus: vi.fn().mockResolvedValue(false),
      }),
      models: () => models,
    } as unknown as ServiceHub

    await switchToModel({
      modelId: 'gpt-x',
      providerName: 'openai',
      serviceHub,
    }).catch(() => {})

    expect(models.stopAllModels).toHaveBeenCalledOnce()
    expect(models.stopAllModelsExcept).not.toHaveBeenCalled()
    expect(loaded.unloaded).toEqual([
      'llamacpp-upstream::shared-model',
      'mlx::broken-model',
    ])
    expect(loaded.snapshot()).toEqual({ 'llamacpp-upstream': [], 'mlx': [] })
  })

  it('leaves a model the user stopped down until it is asked for again', async () => {
    appState.userStoppedModels = []
    const models = {
      getActiveModels: vi.fn(async (provider?: string) =>
        provider === 'llamacpp-upstream' ? ['shared-model'] : []
      ),
      stopAllModels: vi.fn().mockResolvedValue(undefined),
    }
    const serviceHub = { models: () => models } as unknown as ServiceHub

    await stopAllLocalModelsByUser(serviceHub)

    expect(models.stopAllModels).toHaveBeenCalled()
    // Opening a chat must not load it straight back.
    expect(shouldAttemptAutoStart('llamacpp-upstream', 'shared-model')).toBe(
      false
    )
    // Only what was running is held down.
    expect(shouldAttemptAutoStart('llamacpp-upstream', 'other-model')).toBe(
      true
    )
    appState.userStoppedModels = []
  })

  it('records the stop before unloading, so an auto-start racing it stays out', async () => {
    appState.userStoppedModels = []
    let autoStartAllowedDuringUnload: boolean | undefined
    const models = {
      getActiveModels: vi.fn(async (provider?: string) =>
        provider === 'mlx' ? ['ready-model'] : []
      ),
      stopAllModels: vi.fn(async () => {
        autoStartAllowedDuringUnload = shouldAttemptAutoStart(
          'mlx',
          'ready-model'
        )
      }),
    }
    const serviceHub = { models: () => models } as unknown as ServiceHub

    await stopAllLocalModelsByUser(serviceHub)

    expect(autoStartAllowedDuringUnload).toBe(false)
    appState.userStoppedModels = []
  })

  it('lifts a hand stop when the user picks the model again', async () => {
    appState.userStoppedModels = ['mlx::ready-model']
    const models = {
      getActiveModels: vi.fn().mockResolvedValue(['ready-model']),
      stopAllModels: vi.fn().mockResolvedValue(undefined),
      stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
      startModel: vi.fn().mockResolvedValue(undefined),
    }
    const serviceHub = {
      app: () => ({
        getServerStatus: vi.fn().mockResolvedValue(false),
      }),
      models: () => models,
    } as unknown as ServiceHub

    await switchToModel({
      modelId: 'ready-model',
      providerName: 'mlx',
      serviceHub,
    })

    expect(appState.userStoppedModels).toEqual([])
    expect(shouldAttemptAutoStart('mlx', 'ready-model')).toBe(true)
  })

  it('blocks the auto-start path while an explicit switch for the same target is in flight', async () => {
    let releaseStart = () => {}
    const startModel = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseStart = resolve
        })
    )
    const models = {
      getActiveModels: vi.fn().mockResolvedValue(['ready-model']),
      stopAllModels: vi.fn().mockResolvedValue(undefined),
      stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
      startModel,
    }
    const serviceHub = {
      app: () => ({
        getServerStatus: vi.fn().mockResolvedValue(false),
      }),
      models: () => models,
    } as unknown as ServiceHub

    const pending = switchToModel({
      modelId: 'ready-model',
      providerName: 'mlx',
      serviceHub,
    })
    await vi.waitFor(() => expect(startModel).toHaveBeenCalled())

    // ChatInput's effect fires on the same selection change that started this
    // switch; it must not probe the engines and queue a duplicate switch.
    expect(isExplicitSwitchPending('mlx', 'ready-model')).toBe(true)
    expect(shouldAttemptAutoStart('mlx', 'ready-model')).toBe(false)
    // A different target is untouched by the marker.
    expect(shouldAttemptAutoStart('mlx', 'other-model')).toBe(true)

    releaseStart()
    await pending

    expect(isExplicitSwitchPending('mlx', 'ready-model')).toBe(false)
    expect(shouldAttemptAutoStart('mlx', 'ready-model')).toBe(true)
  })

  it('stops waiting once the engine reports the freshly started model', async () => {
    const models = {
      getActiveModels: vi.fn().mockResolvedValue(['ready-model']),
      stopAllModels: vi.fn().mockResolvedValue(undefined),
      stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
      startModel: vi.fn().mockResolvedValue(undefined),
    }
    const serviceHub = {
      app: () => ({
        getServerStatus: vi.fn().mockResolvedValue(false),
      }),
      models: () => models,
    } as unknown as ServiceHub

    const startedAt = Date.now()
    await switchToModel({
      modelId: 'ready-model',
      providerName: 'mlx',
      serviceHub,
    })

    // Previously every local switch paid a flat 500ms sleep here.
    expect(Date.now() - startedAt).toBeLessThan(400)
    expect(appState.setServerStatus).toHaveBeenLastCalledWith('running')
  })

  it('still waits out the settle budget when the engine has not come up', async () => {
    const models = {
      getActiveModels: vi.fn().mockResolvedValue([]),
      stopAllModels: vi.fn().mockResolvedValue(undefined),
      stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
      startModel: vi.fn().mockResolvedValue(undefined),
    }
    const serviceHub = {
      app: () => ({
        getServerStatus: vi.fn().mockResolvedValue(false),
      }),
      models: () => models,
    } as unknown as ServiceHub

    const startedAt = Date.now()
    await switchToModel({
      modelId: 'slow-model',
      providerName: 'mlx',
      serviceHub,
    })

    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(450)
  })
})

// ATO-530: what the loading snackbar reads, and a Cancel that is the user's
// choice rather than a failure.
describe('load progress and cancel', () => {
  const cancelled = () =>
    Object.assign(new Error('The model load was cancelled.'), {
      code: 'MODEL_LOAD_CANCELLED',
    })

  const hubWith = (models: Record<string, unknown>) =>
    ({
      app: () => ({ getServerStatus: vi.fn().mockResolvedValue(false) }),
      models: () => ({
        getActiveModels: vi.fn().mockResolvedValue([]),
        stopAllModels: vi.fn().mockResolvedValue(undefined),
        stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
        stopModel: vi.fn().mockResolvedValue(undefined),
        cancelModelLoad: vi.fn().mockResolvedValue(true),
        ...models,
      }),
    }) as unknown as ServiceHub

  beforeEach(() => {
    vi.clearAllMocks()
    appState.serverStatus = 'stopped'
    appState.activeModels = []
    appState.userStoppedModels = []
    localApiState.enableOnStartup = false
    startServer.mockResolvedValue(1337)
    stopServer.mockResolvedValue(undefined)
    window.core = { api: { startServer, stopServer } } as typeof window.core
  })

  it('passes the steps the engine reports on to the status', async () => {
    localApiState.enableOnStartup = true
    const startModel = vi.fn(
      async (
        _provider: unknown,
        _model: string,
        _bypass: boolean,
        options: { onStage: (stage: unknown) => void }
      ) => {
        options.onStage({ kind: 'loadingWeights', cachedFraction: 0.98 })
      }
    )
    const serviceHub = hubWith({
      startModel,
      getActiveModels: vi.fn().mockResolvedValue(['ready-model']),
    })

    await switchToModel({
      modelId: 'ready-model',
      providerName: 'mlx',
      serviceHub,
    })

    expect(appState.setLoadingModelProgress.mock.calls.map(([p]) => p)).toEqual(
      [
        { kind: 'loadingWeights', cachedFraction: 0.98, retry: undefined },
        { kind: 'startingServer' },
      ]
    )
    localApiState.enableOnStartup = false
  })

  describe('while the MLX engine installs', () => {
    const missing = () =>
      Object.assign(new Error('MLX is not installed.'), {
        code: 'BINARY_NOT_FOUND',
      })
    const waiting = () =>
      vi.waitFor(() =>
        expect(appState.setLoadingModelProgress).toHaveBeenCalledWith({
          kind: 'installingEngine',
        })
      )

    afterEach(() => mlxEngine.pendingMlxEngineInstall.mockReturnValue(null))

    it('waits for the install running now under the loading status, then loads once', async () => {
      let finish!: () => void
      mlxEngine.pendingMlxEngineInstall.mockReturnValue(
        new Promise<void>((resolve) => (finish = resolve))
      )
      const startModel = vi.fn().mockResolvedValue(undefined)
      const serviceHub = hubWith({ startModel })

      const switching = switchToModel({
        modelId: 'broken-model',
        providerName: 'mlx',
        serviceHub,
      })
      await waiting()
      expect(appState.updateLoadingModel).toHaveBeenCalledWith(true, {
        modelId: 'broken-model',
        kind: 'start',
      })
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(startModel).not.toHaveBeenCalled()

      finish()
      await expect(switching).resolves.toBeUndefined()
      expect(startModel).toHaveBeenCalledTimes(1)
      // Only the running install is joined; none is started.
      expect(mlxEngine.installMlxEngine).not.toHaveBeenCalled()
    })

    it('still loads when the install it waited for failed, and offers Install again', async () => {
      let fail!: (error: unknown) => void
      mlxEngine.pendingMlxEngineInstall.mockReturnValue(
        new Promise((_, reject) => (fail = reject))
      )
      const startModel = vi.fn().mockRejectedValue(missing())
      const serviceHub = hubWith({ startModel })

      const switching = switchToModel({
        modelId: 'broken-model',
        providerName: 'mlx',
        serviceHub,
      })
      await waiting()
      fail({ code: 'ENGINE_INSTALL_FAILED', message: 'sha256 mismatch' })

      await expect(switching).rejects.toMatchObject({
        code: 'BINARY_NOT_FOUND',
      })
      expect(startModel).toHaveBeenCalledTimes(1)
      expect(toast.error).toHaveBeenCalledWith(
        'model-errors:mlxEngineMissingTitle',
        expect.objectContaining({
          action: expect.objectContaining({
            label: 'model-errors:mlxEngineMissingAction',
          }),
        })
      )
    })

    it('stops waiting when the load is cancelled, and loads nothing', async () => {
      mlxEngine.pendingMlxEngineInstall.mockReturnValue(new Promise(() => {}))
      const startModel = vi.fn()
      const serviceHub = hubWith({ startModel })

      const switching = switchToModel({
        modelId: 'broken-model',
        providerName: 'mlx',
        serviceHub,
      })
      await waiting()
      await cancelModelLoad(serviceHub)

      await expect(switching).rejects.toMatchObject({
        code: 'MODEL_LOAD_CANCELLED',
      })
      expect(startModel).not.toHaveBeenCalled()
    })

    it('gives way to a model picked while it waits', async () => {
      mlxEngine.pendingMlxEngineInstall.mockReturnValue(new Promise(() => {}))
      const startModel = vi.fn().mockResolvedValue(undefined)
      const serviceHub = hubWith({ startModel })

      const waitingSwitch = switchToModel({
        modelId: 'broken-model',
        providerName: 'mlx',
        serviceHub,
      })
      await waiting()
      const next = switchToModel({
        modelId: 'shared-model',
        providerName: 'llamacpp-upstream',
        serviceHub,
      })

      await expect(waitingSwitch).rejects.toMatchObject({
        code: 'MODEL_LOAD_CANCELLED',
      })
      await next
      expect(startModel).toHaveBeenCalledTimes(1)
      expect(startModel.mock.calls[0][0]).toMatchObject({
        provider: 'llamacpp-upstream',
      })
    })
  })

  it('says it is unloading the model that was serving before loading the next', async () => {
    appState.activeModels = ['shared-model']
    const stopAllModelsExcept = vi.fn().mockResolvedValue(undefined)
    const startModel = vi.fn().mockResolvedValue(undefined)
    const serviceHub = hubWith({ stopAllModelsExcept, startModel })

    await switchToModel({
      modelId: 'broken-model',
      providerName: 'mlx',
      serviceHub,
    })

    expect(appState.setLoadingModelProgress).toHaveBeenCalledWith({
      kind: 'unloadingPrevious',
    })
    // The status reads as a restart of a serving engine, not a cold start.
    expect(appState.updateLoadingModel.mock.calls[0]).toEqual([
      true,
      { modelId: 'broken-model', kind: 'restart' },
    ])
    // The unload is the only step this load reports, and the status shows it
    // before the serving model goes down and before the next one loads.
    expect(appState.setLoadingModelProgress.mock.calls.map(([p]) => p)).toEqual(
      [{ kind: 'unloadingPrevious' }]
    )
    const [shownAt] = appState.setLoadingModelProgress.mock.invocationCallOrder
    expect(shownAt).toBeLessThan(
      stopAllModelsExcept.mock.invocationCallOrder[0]
    )
    expect(shownAt).toBeLessThan(startModel.mock.invocationCallOrder[0])
    appState.activeModels = []
  })

  it('ends a cancelled load quietly, and keeps the model down', async () => {
    let rejectLoad: (error: unknown) => void = () => {}
    const cancelModelLoadInEngine = vi.fn(async () => {
      rejectLoad(cancelled())
      return true
    })
    const startModel = vi.fn(
      () =>
        new Promise((_, reject) => {
          rejectLoad = reject
        })
    )
    const serviceHub = hubWith({
      startModel,
      cancelModelLoad: cancelModelLoadInEngine,
    })

    const pending = switchToModel({
      modelId: 'ready-model',
      providerName: 'mlx',
      serviceHub,
    })
    const outcome = expect(pending).rejects.toMatchObject({
      code: 'MODEL_LOAD_CANCELLED',
    })
    await vi.waitFor(() => expect(startModel).toHaveBeenCalled())
    await cancelModelLoad(serviceHub)
    await outcome

    expect(cancelModelLoadInEngine).toHaveBeenCalledWith('mlx', 'ready-model')

    expect(appState.setLoadingModelCancelling).toHaveBeenCalledWith(true)
    expect(toast.error).not.toHaveBeenCalled()
    // Selected, not loaded, and not brought back by the composer's auto-start.
    expect(shouldAttemptAutoStart('mlx', 'ready-model')).toBe(false)
    expect(appState.updateLoadingModel).toHaveBeenLastCalledWith(false)
  })

  it('unloads a model an engine loaded before the cancel could stop it', async () => {
    let finishLoad: () => void = () => {}
    const stopModel = vi.fn().mockResolvedValue(undefined)
    const startModel = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishLoad = resolve
        })
    )
    const serviceHub = hubWith({
      startModel,
      // This engine has no way to stop a load.
      cancelModelLoad: vi.fn().mockResolvedValue(false),
      stopModel,
    })

    const pending = switchToModel({
      modelId: 'ready-model',
      providerName: 'mlx',
      serviceHub,
    })
    const outcome = expect(pending).rejects.toMatchObject({
      code: 'MODEL_LOAD_CANCELLED',
    })
    await vi.waitFor(() => expect(startModel).toHaveBeenCalled())
    await cancelModelLoad(serviceHub)
    finishLoad()
    await outcome

    expect(stopModel).toHaveBeenCalledWith('ready-model', 'mlx')
    expect(startServer).not.toHaveBeenCalled()
  })

  it('unloads when Cancel arrives after engine readiness while the API server is starting', async () => {
    localApiState.enableOnStartup = true
    let finishServer!: () => void
    startServer.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishServer = resolve
        })
    )
    const stopModel = vi.fn().mockResolvedValue(undefined)
    const serviceHub = hubWith({
      startModel: vi.fn().mockResolvedValue(undefined),
      cancelModelLoad: vi.fn().mockResolvedValue(false),
      stopModel,
    })
    const pending = switchToModel({
      modelId: 'ready-model',
      providerName: 'mlx',
      serviceHub,
    })
    const outcome = pending.then(
      () => 'loaded',
      (error) => error.code
    )
    await vi.waitFor(() => expect(startServer).toHaveBeenCalledOnce())
    await cancelModelLoad(serviceHub)
    finishServer()
    expect(await outcome).toBe('MODEL_LOAD_CANCELLED')
    expect(stopModel).toHaveBeenCalledWith('ready-model', 'mlx')
    expect(shouldAttemptAutoStart('mlx', 'ready-model')).toBe(false)
    expect(toast.error).not.toHaveBeenCalled()
  })

  describe('atomic-engine draft watchdog', () => {
    const modelId = 'AtomicChat/NemoChonk-Nano-95B-A7B-Preview-IQ2_M'
    const providerName = 'atomic-engine'
    const draft = 'atomic-engine-dflash2-digest'
    const minute = 60_000

    beforeEach(() => {
      vi.useFakeTimers()
      modelProviderState.providers.push({
        provider: providerName,
        models: [{ id: modelId }],
      })
    })

    afterEach(() => {
      modelProviderState.providers.pop()
      vi.useRealTimers()
    })

    function start() {
      let report!: (event: {
        payload: { taskId: string; transferred: number }
      }) => void
      const stop = vi.fn()
      const listen = vi.fn(async (_name: string, handler: typeof report) => {
        report = handler
        return stop
      })
      let finish!: () => void
      let fail!: (error: Error) => void
      const load = new Promise<void>((resolve, reject) => {
        finish = resolve
        fail = reject
      })
      const cancel = vi.fn(async () => {
        fail(cancelled())
        return true
      })
      const serviceHub = hubWith({
        startModel: () => load,
        cancelModelLoad: cancel,
      })
      serviceHub.events = () =>
        ({ listen }) as unknown as ReturnType<ServiceHub['events']>
      const result = switchToModel({ modelId, providerName, serviceHub }).then(
        () => 'loaded',
        (error) => error.code
      )
      const progress = (taskId: string, transferred: number) =>
        report({ payload: { taskId, transferred } })
      return { result, finish, cancel, listen, stop, progress }
    }

    it.each([draft, 'atomic-engine-r2-dspark'])('keeps waiting for %s while bytes are arriving', async (taskId) => {
      const load = start()
      await vi.advanceTimersByTimeAsync(minute)
      expect(load.listen).toHaveBeenCalledWith(
        'atomic-core://download:progress',
        expect.any(Function)
      )
      // A previous draft can finish while this load is queued behind it.
      load.progress('atomic-engine-dflash2-previous', 1_570_000_000)
      await vi.advanceTimersByTimeAsync(24 * minute)
      load.progress(taskId, 900_000_000)
      await vi.advanceTimersByTimeAsync(24 * minute)
      load.finish()
      await vi.advanceTimersByTimeAsync(1000)
      expect(await load.result).toBe('loaded')
      expect(load.cancel).not.toHaveBeenCalled()
      expect(load.stop).toHaveBeenCalledOnce()
    })

    it.each([draft, 'atomic-engine-r2-runtime'])('cancels stalled %s despite duplicate bytes or unrelated downloads', async (taskId) => {
      const load = start()
      await vi.advanceTimersByTimeAsync(minute)
      load.progress(taskId, 1024)
      await vi.advanceTimersByTimeAsync(30 * minute)
      load.progress(taskId, 1024)
      load.progress('engine-build-other', 4096)
      await vi.advanceTimersByTimeAsync(5 * minute)
      expect(await load.result).toBe('LOCAL_API_SERVER_START_TIMEOUT')
      expect(load.cancel).toHaveBeenCalledExactlyOnceWith(providerName, modelId)
      expect(load.stop).toHaveBeenCalledOnce()
    })
  })

  it('has nothing to cancel when no local load is running', async () => {
    const cancelInEngine = vi.fn()
    await cancelModelLoad(hubWith({ cancelModelLoad: cancelInEngine }))

    expect(cancelInEngine).not.toHaveBeenCalled()
    // Nothing is held down by a Cancel that had no load to stop.
    expect(appState.userStoppedModels).toEqual([])
  })

  it('unloads one model from the status dot and holds it down', async () => {
    const stopModel = vi.fn().mockResolvedValue(undefined)
    const serviceHub = hubWith({ stopModel })

    await unloadModelByUser({
      modelId: 'ready-model',
      providerName: 'mlx',
      serviceHub,
    })

    expect(stopModel).toHaveBeenCalledWith('ready-model', 'mlx')
    expect(shouldAttemptAutoStart('mlx', 'ready-model')).toBe(false)
    appState.userStoppedModels = []
  })

  describe('the selection after a load that did not come up', () => {
    const clearedSelection = () =>
      modelProviderState.selectModelProvider.mock.calls.filter(
        ([provider, model]) => provider === '' && model === ''
      )

    beforeEach(() => {
      modelProviderState.selectedProvider = 'mlx'
      modelProviderState.selectedModel = { id: 'ready-model' }
    })

    afterEach(() => {
      modelProviderState.selectedProvider = ''
      modelProviderState.selectedModel = null
    })

    it.each([false, true])(
      'clears the model that failed (auto-start=%s)',
      async (isAutoStart) => {
        const serviceHub = hubWith({
          startModel: vi.fn().mockRejectedValue(new Error('engine crashed')),
        })

        await expect(
          switchToModel({
            modelId: 'ready-model',
            providerName: 'mlx',
            serviceHub,
            isAutoStart,
          })
        ).rejects.toThrow('engine crashed')

        expect(clearedSelection()).toHaveLength(1)
      }
    )

    it('keeps a selection that moved on while the load was failing', async () => {
      modelProviderState.selectedModel = { id: 'other-model' }
      const serviceHub = hubWith({
        startModel: vi.fn().mockRejectedValue(new Error('engine crashed')),
      })

      await expect(
        switchToModel({
          modelId: 'ready-model',
          providerName: 'mlx',
          serviceHub,
        })
      ).rejects.toThrow('engine crashed')

      expect(clearedSelection()).toHaveLength(0)
    })

    it('keeps the selection when the user cancelled the load', async () => {
      let rejectLoad: (error: unknown) => void = () => {}
      const startModel = vi.fn(
        () =>
          new Promise((_, reject) => {
            rejectLoad = reject
          })
      )
      const serviceHub = hubWith({
        startModel,
        cancelModelLoad: vi.fn(async () => {
          rejectLoad(cancelled())
          return true
        }),
      })

      const pending = switchToModel({
        modelId: 'ready-model',
        providerName: 'mlx',
        serviceHub,
      })
      const outcome = expect(pending).rejects.toMatchObject({
        code: 'MODEL_LOAD_CANCELLED',
      })
      await vi.waitFor(() => expect(startModel).toHaveBeenCalled())
      await cancelModelLoad(serviceHub)
      await outcome

      expect(clearedSelection()).toHaveLength(0)
      appState.userStoppedModels = []
    })

    it('leaves the selection to a switch requested after the failing one', async () => {
      let rejectLoad: (error: unknown) => void = () => {}
      const startModel = vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise((_, reject) => {
              rejectLoad = reject
            })
        )
        .mockResolvedValueOnce(undefined)
      const serviceHub = hubWith({ startModel })

      const failing = switchToModel({
        modelId: 'ready-model',
        providerName: 'mlx',
        serviceHub,
      })
      const failed = expect(failing).rejects.toThrow('engine crashed')
      await vi.waitFor(() => expect(startModel).toHaveBeenCalledOnce())
      // The user asks for the same model again while the first load runs.
      const retry = switchToModel({
        modelId: 'ready-model',
        providerName: 'mlx',
        serviceHub,
      })
      rejectLoad(new Error('engine crashed'))
      await failed
      await retry

      expect(startModel).toHaveBeenCalledTimes(2)
      expect(clearedSelection()).toHaveLength(0)
    })
  })
})

describe('selectThreadModelIfNone', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    modelProviderState.selectedProvider = ''
    modelProviderState.selectedModel = null
    // Mirrors the store here: the selection is what these cases check.
    modelProviderState.selectModelProvider.mockImplementation(
      (provider: string, modelId: string) => {
        modelProviderState.selectedProvider = provider
        modelProviderState.selectedModel = { id: modelId }
      }
    )
  })

  afterEach(() => {
    modelProviderState.selectModelProvider.mockReset()
    modelProviderState.selectedProvider = ''
    modelProviderState.selectedModel = null
  })

  it("points an empty composer back at the thread's model", () => {
    selectThreadModelIfNone({ id: 'broken-model', provider: 'mlx' })

    expect(modelProviderState.selectedProvider).toBe('mlx')
    expect(modelProviderState.selectedModel).toEqual({ id: 'broken-model' })
  })

  it('leaves a model the user picked since, and a thread with no model', () => {
    selectThreadModelIfNone(undefined)
    expect(modelProviderState.selectedModel).toBeNull()

    modelProviderState.selectedProvider = 'llamacpp-upstream'
    modelProviderState.selectedModel = { id: 'shared-model' }
    selectThreadModelIfNone({ id: 'broken-model', provider: 'mlx' })

    expect(modelProviderState.selectedProvider).toBe('llamacpp-upstream')
    expect(modelProviderState.selectedModel).toEqual({ id: 'shared-model' })
  })
})

describe('splitModelLoadError', () => {
  it("keeps the core's atomic-core-diag line out of the details people read", () => {
    const { summary, details } = splitModelLoadError({
      code: 'GPU_BACKEND_INCOMPATIBLE',
      message: 'The GPU build does not run on this card or driver.',
      details:
        'CUDA error: the provided PTX was compiled with an unsupported toolchain.\n' +
        'atomic-core-diag {"stage":"load","backend":"win-cuda-13.3-x64"}',
    })
    expect(summary).toBe('The GPU build does not run on this card or driver.')
    expect(details).toBe(
      'CUDA error: the provided PTX was compiled with an unsupported toolchain.'
    )
  })

  it('separates the engine reason from the log it dumped after it', () => {
    const { summary, details } = splitModelLoadError({
      code: 'LLAMA_CPP_PROCESS_ERROR',
      message:
        'The model process crashed unexpectedly (access violation / segfault).\n' +
        'GGML_ASSERT(n_outputs_max <= cparams.n_outputs_max) failed\n' +
        'libggml-base.0.dylib 0x0000000105c13f0 [LLAMA_CPP_PROCESS_ERROR]',
    })

    expect(summary).toBe(
      'The model process crashed unexpectedly (access violation / segfault).'
    )
    expect(details).toContain('GGML_ASSERT')
    expect(details).not.toContain('[LLAMA_CPP_PROCESS_ERROR]')
  })

  it('prefers the structured details field over the flattened message', () => {
    const { summary, details } = splitModelLoadError({
      message: 'Model architecture is not supported.\nignored copy',
      details: 'load_hparams: unknown model architecture',
    })

    expect(summary).toBe('Model architecture is not supported.')
    expect(details).toBe('load_hparams: unknown model architecture')
  })

  it('demotes a one-line wall of text to the details pane', () => {
    const wall = `Something broke ${'and kept going '.repeat(40)}`

    const { summary, details } = splitModelLoadError({ message: wall })

    expect(summary.length).toBeLessThanOrEqual(201)
    expect(summary.endsWith('…')).toBe(true)
    expect(details).toBe(wall.trim())
  })

  it('leaves a short reason without a details pane', () => {
    expect(splitModelLoadError({ message: 'Model file not found.' })).toEqual({
      summary: 'Model file not found.',
      details: undefined,
    })
  })
})

/**
 * The toast and compact picker status read the same classification.
 * `@/i18n/setup` is mocked to echo the key, so these pin which copy a given
 * engine error resolves to.
 */
describe('describeModelLoadFailure', () => {
  it('keeps a failure the user has to act on from expiring', () => {
    expect(
      describeModelLoadFailure(new Error('failed to allocate buffer'))
    ).toMatchObject({
      title: 'model-errors:outOfMemoryTitle',
      persistent: true,
    })
    expect(
      describeModelLoadFailure({ code: 'OS_VERSION_UNSUPPORTED' })
    ).toMatchObject({ persistent: true })
  })

  it("keeps the engine's own words behind the out-of-memory copy: the sentence, then the log", () => {
    const failure = describeModelLoadFailure({
      code: 'OUT_OF_MEMORY',
      message:
        'The model loaded, but this GPU has room for a KV cache of only 2080 tokens, less than the context length of 2096.',
      details: '[TRT-LLM] max sequence length=2080',
    })
    expect(failure).toMatchObject({
      title: 'model-errors:outOfMemoryTitle',
      persistent: true,
    })
    expect(failure.details).toBe(
      'The model loaded, but this GPU has room for a KV cache of only 2080 tokens, less than the context length of 2096.\n\n' +
        '[TRT-LLM] max sequence length=2080'
    )
  })

  it("splits a llama.cpp out-of-memory message the same way: the reason, then the engine's output", () => {
    expect(
      describeModelLoadFailure(
        new Error(
          'Out of memory.\nggml_backend_cuda_buffer_type_alloc_buffer: failed to allocate 2048 MiB'
        )
      ).details
    ).toBe(
      'Out of memory.\n\nggml_backend_cuda_buffer_type_alloc_buffer: failed to allocate 2048 MiB'
    )
  })

  it('maps a classified engine code onto its own copy', () => {
    expect(
      describeModelLoadFailure({ code: 'MODEL_FILE_NOT_FOUND' })
    ).toMatchObject({
      title: 'model-errors:modelFileMissingTitle',
      description: 'model-errors:modelFileMissingDescription',
      persistent: false,
    })
    // A shard set missing members is an incomplete download by another name.
    expect(
      describeModelLoadFailure({ code: 'MODEL_SHARDS_INCOMPLETE' })
    ).toMatchObject({ title: 'model-errors:modelFileCorruptTitle' })
  })

  it('says the GPU is busy with the core’s own reason, which names the job (ATO-549)', () => {
    const message =
      'Wan 2.2 TI2V 5B is generating a video; loading another model on the same GPU would cancel it. ' +
      'Wait for the video to finish, or stop it, then try again.'
    expect(
      describeModelLoadFailure({
        code: 'GPU_BUSY',
        message,
        details:
          'holder=diffusion/wan2.2:q4_k_m state=ready cards=all busy=true',
      })
    ).toEqual({
      title: 'model-errors:gpuBusyTitle',
      description: message,
      details: 'holder=diffusion/wan2.2:q4_k_m state=ready cards=all busy=true',
      persistent: false,
    })
  })

  it('keeps the engine log behind the details toggle', () => {
    const failure = describeModelLoadFailure({
      code: 'MODEL_ARCH_NOT_SUPPORTED',
      message: 'Model architecture is not supported.',
      details: 'load_hparams: unknown model architecture',
    })

    expect(failure.title).toBe('model-errors:archNotSupportedTitle')
    expect(failure.details).toBe('load_hparams: unknown model architecture')
  })

  it('offers to install a missing MLX engine, and keeps the toast up', () => {
    expect(
      describeModelLoadFailure(
        {
          code: 'BINARY_NOT_FOUND',
          message:
            'MLX is not installed. Install the MLX engine, then load the model again.',
        },
        'mlx'
      )
    ).toEqual({
      title: 'model-errors:mlxEngineMissingTitle',
      description: 'model-errors:mlxEngineMissingDescription',
      persistent: true,
      action: {
        kind: 'install-mlx-engine',
        label: 'model-errors:mlxEngineMissingAction',
      },
    })
    // Another engine without its binary has nothing to install from here.
    expect(
      describeModelLoadFailure(
        { code: 'BINARY_NOT_FOUND' },
        'llamacpp-upstream'
      ).action
    ).toBeUndefined()
  })

  it('falls back to the engine reason for an unclassified failure', () => {
    const failure = describeModelLoadFailure(
      new Error('something the engine has never said before')
    )

    expect(failure.title).toBe('model-errors:modelLoadFailedTitle')
    expect(failure.persistent).toBe(false)
  })

  it("names what the core's compatibility gate asks for, and keeps the toast up", () => {
    const refusal = (code: string, verdict: Record<string, unknown>) =>
      describeModelLoadFailure({
        code,
        message: 'refused',
        details: JSON.stringify(verdict),
      })

    expect(
      refusal('MODEL_ENGINE_INCOMPATIBLE', {
        outcome: 'engine_required',
        reason: 'needs pq2_0',
      })
    ).toMatchObject({
      title: 'model-errors:engineRequiredTitle',
      details: 'needs pq2_0',
      persistent: true,
    })
    expect(
      refusal('MODEL_ENGINE_INCOMPATIBLE', {
        outcome: 'engine_update_required',
        min_prism_build: 10800,
      }).title
    ).toBe('model-errors:engineUpdateRequiredTitle')
    expect(
      refusal('MODEL_ENGINE_INCOMPATIBLE', { outcome: 'unsupported' }).title
    ).toBe('model-errors:engineUnsupportedTitle')
    expect(
      refusal('MODEL_FORMAT_LEGACY', { replacement: 'Bonsai-PQ2_0.gguf' })
        .description
    ).toBe('model-errors:formatLegacyDescription')
    expect(
      describeModelLoadFailure({
        code: 'MODEL_FORMAT_LEGACY',
        details: 'not json',
      })
    ).toMatchObject({
      description: 'model-errors:formatLegacyDescriptionNoReplacement',
      persistent: true,
    })
  })
})

describe('OOM retry ladder', () => {
  const oom = () =>
    Object.assign(new Error('failed to allocate buffer'), {
      code: 'OUT_OF_MEMORY',
    })

  const upstreamWith = (
    settings: Record<string, unknown>,
    providerSettings: unknown[] = []
  ) => {
    const list = modelProviderState.providers as Array<Record<string, unknown>>
    list[1] = {
      provider: 'llamacpp-upstream',
      settings: providerSettings,
      models: [
        {
          id: 'shared-model',
          settings: Object.fromEntries(
            Object.entries(settings).map(([key, value]) => [
              key,
              { key, controller_props: { value } },
            ])
          ),
        },
      ],
    }
    return list[1] as never
  }

  const modelSetting = (key: string) =>
    (
      (modelProviderState.providers[1] as Record<string, unknown>)
        .models as Array<{
        settings: Record<string, { controller_props: { value: unknown } }>
      }>
    )[0].settings[key]?.controller_props.value

  describe('planOomRetry', () => {
    it('halves the context down to the floor, then goes to the CPU, then gives up', () => {
      const provider = upstreamWith({ ctx_len: 16384, ngl: 100 })
      expect(planOomRetry(provider, 'shared-model', 0)).toEqual({
        kind: 'ctx',
        from: 16384,
        to: 8192,
      })
      expect(
        planOomRetry(
          upstreamWith({ ctx_len: 6000, ngl: 100 }),
          'shared-model',
          1
        )
      ).toEqual({ kind: 'ctx', from: 6000, to: 4096 })
      expect(
        planOomRetry(
          upstreamWith({ ctx_len: 4096, ngl: 100 }),
          'shared-model',
          2
        )
      ).toEqual({ kind: 'ngl', from: 100, to: 0 })
      expect(
        planOomRetry(upstreamWith({ ctx_len: 4096, ngl: 0 }), 'shared-model', 3)
      ).toBeNull()
    })

    it('under fit, widens the margin once and then stops', () => {
      // The engine already sized the context; fighting it re-OOMs.
      const fitOn = [
        { key: 'fit', controller_props: { value: true } },
        { key: 'fit_target', controller_props: { value: '1024' } },
      ]
      expect(
        planOomRetry(upstreamWith({ ctx_len: 16384 }, fitOn), 'shared-model', 0)
      ).toEqual({ kind: 'fit_target', from: 1024, to: 2048 })
      expect(
        planOomRetry(upstreamWith({ ctx_len: 16384 }, fitOn), 'shared-model', 1)
      ).toBeNull()
    })
  })

  it('reloads with a smaller context after an out-of-memory failure, and says so', async () => {
    upstreamWith({ ctx_len: 16384, ngl: 100 })
    const startModel = vi
      .fn()
      .mockRejectedValueOnce(oom())
      .mockRejectedValueOnce(oom())
      .mockResolvedValue(undefined)
    const models = {
      getActiveModels: vi.fn().mockResolvedValue(['shared-model']),
      stopAllModels: vi.fn().mockResolvedValue(undefined),
      stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
      startModel,
    }
    const serviceHub = {
      app: () => ({ getServerStatus: vi.fn().mockResolvedValue(false) }),
      models: () => models,
      providers: () => ({ updateSettings: vi.fn() }),
    } as unknown as ServiceHub

    await switchToModel({
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
      serviceHub,
    })

    expect(startModel).toHaveBeenCalledTimes(3)
    // 16384 → 8192 → 4096, persisted on the model so the next launch starts
    // from what worked.
    expect(modelSetting('ctx_len')).toBe(4096)
    const posthog = (await import('posthog-js')).default
    const retries = vi
      .mocked(posthog.capture)
      .mock.calls.filter(([event]) => event === 'model_load_retry')
      .map(([, props]) => props as Record<string, unknown>)
    expect(retries.map((r) => [r.retry_step, r.retry_outcome])).toEqual([
      ['ctx', 'retrying'],
      ['ctx', 'retrying'],
      ['ctx', 'recovered'],
    ])
    expect(retries[0]).toMatchObject({ ctx_before: 16384, ctx_after: 8192 })
    const { toast } = await import('sonner')
    expect(toast.info).toHaveBeenCalledWith(
      'model-errors:oomRetryRecoveredTitle',
      expect.objectContaining({
        description: 'model-errors:oomRetryRecoveredContext',
      })
    )
  })

  it('gives up honestly once the ladder is spent', async () => {
    upstreamWith({ ctx_len: 4096, ngl: 0 })
    const startModel = vi.fn().mockRejectedValue(oom())
    const models = {
      getActiveModels: vi.fn().mockResolvedValue([]),
      stopAllModels: vi.fn().mockResolvedValue(undefined),
      stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
      startModel,
    }
    const serviceHub = {
      app: () => ({ getServerStatus: vi.fn().mockResolvedValue(false) }),
      models: () => models,
      providers: () => ({ updateSettings: vi.fn() }),
    } as unknown as ServiceHub

    await expect(
      switchToModel({
        modelId: 'shared-model',
        providerName: 'llamacpp-upstream',
        serviceHub,
      })
    ).rejects.toThrow('failed to allocate buffer')
    expect(startModel).toHaveBeenCalledTimes(1)
  })

  it.each(['sglang', 'vllm', 'tensorrt-llm'])(
    'a managed engine (%s) that ran out of memory loads once, with its settings untouched (change add-sglang-runtime, D7)',
    async (engine) => {
      // Its context is a setting of the provider, which the core reads; halving the model's
      // `ctx_len` would only repeat the same load (spec sglang-desktop "Нехватка памяти при загрузке").
      const posthog = (await import('posthog-js')).default
      vi.mocked(posthog.capture).mockClear()
      const list = modelProviderState.providers as Array<
        Record<string, unknown>
      >
      upstreamWith({ ctx_len: 16384, ngl: 100 })
      list[1] = { ...(list[1] as Record<string, unknown>), provider: engine }
      const failure = Object.assign(
        new Error(
          'SGLang ran out of GPU memory loading the model: 7.1 GiB needed, 6.2 GiB free.'
        ),
        { code: 'OUT_OF_MEMORY' }
      )
      const startModel = vi.fn().mockRejectedValue(failure)
      const models = {
        getActiveModels: vi.fn().mockResolvedValue([]),
        stopAllModels: vi.fn().mockResolvedValue(undefined),
        stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
        startModel,
      }
      const serviceHub = {
        app: () => ({ getServerStatus: vi.fn().mockResolvedValue(false) }),
        models: () => models,
        providers: () => ({ updateSettings: vi.fn() }),
      } as unknown as ServiceHub

      await expect(
        switchToModel({
          modelId: 'shared-model',
          providerName: engine,
          serviceHub,
        })
      ).rejects.toThrow('7.1 GiB needed, 6.2 GiB free')
      expect(startModel).toHaveBeenCalledTimes(1)
      expect(modelSetting('ctx_len')).toBe(16384)
      expect(modelSetting('ngl')).toBe(100)
      expect(
        vi
          .mocked(posthog.capture)
          .mock.calls.filter(([event]) => event === 'model_load_retry')
      ).toEqual([])
    }
  )

  it('a managed load the user cancelled ends quietly even when the engine reports running out of memory', async () => {
    // The cancel and the container's OOM can cross: the user asked for the load to stop, so no
    // out-of-memory toast for it.
    const list = modelProviderState.providers as Array<Record<string, unknown>>
    upstreamWith({ ctx_len: 16384, ngl: 100 })
    list[1] = { ...(list[1] as Record<string, unknown>), provider: 'sglang' }
    let rejectLoad: (error: unknown) => void = () => {}
    const startModel = vi.fn(
      () =>
        new Promise((_, reject) => {
          rejectLoad = reject
        })
    )
    const models = {
      getActiveModels: vi.fn().mockResolvedValue([]),
      stopAllModels: vi.fn().mockResolvedValue(undefined),
      stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
      stopModel: vi.fn().mockResolvedValue(undefined),
      cancelModelLoad: vi.fn(async () => {
        rejectLoad(
          Object.assign(new Error('CUDA out of memory'), {
            code: 'OUT_OF_MEMORY',
          })
        )
        return true
      }),
      startModel,
    }
    const serviceHub = {
      app: () => ({ getServerStatus: vi.fn().mockResolvedValue(false) }),
      models: () => models,
      providers: () => ({ updateSettings: vi.fn() }),
    } as unknown as ServiceHub

    const pending = switchToModel({
      modelId: 'shared-model',
      providerName: 'sglang',
      serviceHub,
    })
    const outcome = expect(pending).rejects.toMatchObject({
      code: 'MODEL_LOAD_CANCELLED',
    })
    await vi.waitFor(() => expect(startModel).toHaveBeenCalled())
    await cancelModelLoad(serviceHub)
    await outcome

    expect(startModel).toHaveBeenCalledTimes(1)
  })

  it('llama.cpp keeps its ladder: an out-of-memory failure still retries with a smaller context', async () => {
    upstreamWith({ ctx_len: 16384, ngl: 100 })
    const startModel = vi
      .fn()
      .mockRejectedValueOnce(oom())
      .mockResolvedValue(undefined)
    const models = {
      getActiveModels: vi.fn().mockResolvedValue(['shared-model']),
      stopAllModels: vi.fn().mockResolvedValue(undefined),
      stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
      startModel,
    }
    const serviceHub = {
      app: () => ({ getServerStatus: vi.fn().mockResolvedValue(false) }),
      models: () => models,
      providers: () => ({ updateSettings: vi.fn() }),
    } as unknown as ServiceHub

    await switchToModel({
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
      serviceHub,
    })

    expect(startModel).toHaveBeenCalledTimes(2)
    expect(modelSetting('ctx_len')).toBe(8192)
  })

  it('does not retry a failure that is not memory', async () => {
    upstreamWith({ ctx_len: 16384, ngl: 100 })
    const startModel = vi.fn().mockRejectedValue(new Error('unsupported arch'))
    const models = {
      getActiveModels: vi.fn().mockResolvedValue([]),
      stopAllModels: vi.fn().mockResolvedValue(undefined),
      stopAllModelsExcept: vi.fn().mockResolvedValue(undefined),
      startModel,
    }
    const serviceHub = {
      app: () => ({ getServerStatus: vi.fn().mockResolvedValue(false) }),
      models: () => models,
      providers: () => ({ updateSettings: vi.fn() }),
    } as unknown as ServiceHub

    await expect(
      switchToModel({
        modelId: 'shared-model',
        providerName: 'llamacpp-upstream',
        serviceHub,
      })
    ).rejects.toThrow('unsupported arch')
    expect(startModel).toHaveBeenCalledTimes(1)
    expect(modelSetting('ctx_len')).toBe(16384)
  })
})

describe('switchToModel beside chat requests', () => {
  const localHub = (loaded: ReturnType<typeof createLoadedEngines>) => {
    const models = {
      getActiveModels: vi.fn(loaded.getActiveModels),
      stopAllModels: vi.fn(loaded.stopAllModels),
      stopAllModelsExcept: vi.fn(loaded.stopAllModelsExcept),
      startModel: vi.fn(loaded.startModel),
    }
    const serviceHub = {
      app: () => ({ getServerStatus: vi.fn().mockResolvedValue(false) }),
      models: () => models,
    } as unknown as ServiceHub
    return { models, serviceHub }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    resetModelLifecycleForTests()
    appState.serverStatus = 'running'
    startServer.mockResolvedValue(1337)
    stopServer.mockResolvedValue(undefined)
    window.core = { api: { startServer, stopServer } } as typeof window.core
  })

  it('lets a request on the model it unloads finish before stopping it', async () => {
    const loaded = createLoadedEngines({ mlx: ['broken-model'] })
    const { models, serviceHub } = localHub(loaded)
    const hold = holdModel('mlx', 'broken-model', 60_000)

    const switching = switchToModel({
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
      serviceHub,
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(models.stopAllModelsExcept).not.toHaveBeenCalled()
    expect(loaded.snapshot().mlx).toEqual(['broken-model'])

    hold.release()
    await switching
    expect(loaded.unloaded).toEqual(['mlx::broken-model'])
    expect(loaded.snapshot()['llamacpp-upstream']).toEqual(['shared-model'])
  })

  it('does not wait for requests on the model it switches to', async () => {
    const loaded = createLoadedEngines({ 'llamacpp-upstream': [] })
    const { models, serviceHub } = localHub(loaded)
    const hold = holdModel('llamacpp-upstream', 'shared-model', 60_000)

    await switchToModel({
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
      serviceHub,
    })
    expect(models.stopAllModelsExcept).toHaveBeenCalled()
    expect(loaded.snapshot()['llamacpp-upstream']).toEqual(['shared-model'])
    hold.release()
  })

  it('leaves the Local API Server running while a request goes through it', async () => {
    const loaded = createLoadedEngines({ 'llamacpp-upstream': [] })
    const { serviceHub } = localHub(loaded)
    const hold = holdModel('openai', 'gpt-x', 60_000)
    startServer.mockRejectedValue(new Error('Server is already running'))

    await switchToModel({
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
      serviceHub,
    })
    expect(stopServer).not.toHaveBeenCalled()
    expect(appState.setServerStatus).toHaveBeenLastCalledWith('running')
    hold.release()
  })

  it('shares its load with a request for the same model, ending once the engine serves it', async () => {
    const loaded = createLoadedEngines({ 'llamacpp-upstream': [] })
    const { models, serviceHub } = localHub(loaded)
    let release!: () => void
    models.startModel.mockImplementation(async (provider, modelId) => {
      await new Promise<void>((resolve) => {
        release = resolve
      })
      await loaded.startModel(provider, modelId)
    })

    const switching = switchToModel({
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
      serviceHub,
    })
    const shared = pendingModelStart('llamacpp-upstream', 'shared-model')
    expect(shared).toBeDefined()
    let joined = false
    void shared!.then(() => {
      joined = true
    })
    await vi.waitFor(() => expect(models.startModel).toHaveBeenCalled())
    expect(joined).toBe(false)

    release()
    await switching
    expect(joined).toBe(true)
    expect(models.startModel).toHaveBeenCalledTimes(1)
  })

  it('passes a failed load on to the request waiting for it', async () => {
    const { models, serviceHub } = localHub(
      createLoadedEngines({ 'llamacpp-upstream': [] })
    )
    models.startModel.mockRejectedValue(new Error('missing vision weights'))

    const switching = switchToModel({
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
      serviceHub,
    })
    const shared = pendingModelStart('llamacpp-upstream', 'shared-model')!
    await expect(switching).rejects.toThrow('missing vision weights')
    await expect(shared).rejects.toThrow('missing vision weights')
  })

  it('waits for a request that was already starting the model itself', async () => {
    const loaded = createLoadedEngines({ 'llamacpp-upstream': [] })
    const { models, serviceHub } = localHub(loaded)
    let finishRequestStart!: () => void
    shareModelStart(
      'llamacpp-upstream',
      'shared-model',
      new Promise<void>((resolve) => {
        finishRequestStart = () => {
          void loaded.startModel(
            { provider: 'llamacpp-upstream' },
            'shared-model'
          )
          resolve()
        }
      })
    )

    const switching = switchToModel({
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
      serviceHub,
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(models.startModel).not.toHaveBeenCalled()

    finishRequestStart()
    await switching
    // The switch's own call found the model up (a no-op in the engine).
    expect(loaded.snapshot()['llamacpp-upstream']).toEqual(['shared-model'])
  })
})

describe('switchToModel with agents Atomic Chat opened', () => {
  const CODEX = { id: 'codex', name: 'Codex CLI' }
  const served = localApiState as typeof localApiState & {
    lastServerModels?: Array<{ model: string; provider: string }>
    defaultModelLocalApiServer?: { model: string; provider: string } | null
  }

  const hubWith = (loaded: ReturnType<typeof createLoadedEngines>) => {
    const models = {
      getActiveModels: vi.fn(loaded.getActiveModels),
      stopAllModels: vi.fn(loaded.stopAllModels),
      stopAllModelsExcept: vi.fn(loaded.stopAllModelsExcept),
      startModel: vi.fn(loaded.startModel),
    }
    const serviceHub = {
      app: () => ({ getServerStatus: vi.fn().mockResolvedValue(true) }),
      models: () => models,
    } as unknown as ServiceHub
    return { models, serviceHub }
  }

  /** Let the reopen queued behind the switch run. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  beforeEach(() => {
    vi.clearAllMocks()
    appState.serverStatus = 'running'
    startServer.mockResolvedValue(1337)
    stopServer.mockResolvedValue(undefined)
    window.core = { api: { startServer, stopServer } } as typeof window.core
    agentGuard.decideAgentsBeforeSwitch.mockResolvedValue({ kind: 'proceed' })
    served.lastServerModels = [{ model: 'broken-model', provider: 'mlx' }]
    served.defaultModelLocalApiServer = null
  })

  afterEach(() => {
    modelProviderState.selectedProvider = ''
    modelProviderState.selectedModel = null
    delete served.lastServerModels
    delete served.defaultModelLocalApiServer
  })

  it('changes nothing on a no, and puts the selection back on the served model', async () => {
    agentGuard.decideAgentsBeforeSwitch.mockResolvedValue({ kind: 'declined' })
    // The dropdown selected the target before asking for the switch.
    modelProviderState.selectedProvider = 'llamacpp-upstream'
    modelProviderState.selectedModel = { id: 'shared-model' }
    const { models, serviceHub } = hubWith(
      createLoadedEngines({ mlx: ['broken-model'] })
    )

    const error = await switchToModel({
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
      serviceHub,
    }).catch((e: unknown) => e)

    expect(isModelLoadCancelled(error)).toBe(true)
    expect(modelProviderState.selectModelProvider).toHaveBeenCalledWith(
      'mlx',
      'broken-model'
    )
    expect(models.stopAllModelsExcept).not.toHaveBeenCalled()
    expect(models.startModel).not.toHaveBeenCalled()
    expect(stopServer).not.toHaveBeenCalled()
    expect(agentGuard.stopAgentsForSwitch).not.toHaveBeenCalled()
  })

  it('does not ask again for the same model queued while the question was open', async () => {
    let answer!: (decision: { kind: 'declined' }) => void
    agentGuard.decideAgentsBeforeSwitch.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve))
    )
    const { serviceHub } = hubWith(
      createLoadedEngines({ mlx: ['broken-model'] })
    )
    const params = {
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
      serviceHub,
      isAutoStart: true,
    }

    const first = switchToModel(params).catch((e: unknown) => e)
    await vi.waitFor(() =>
      expect(agentGuard.decideAgentsBeforeSwitch).toHaveBeenCalledOnce()
    )
    const second = switchToModel(params).catch((e: unknown) => e)
    answer({ kind: 'declined' })

    expect(isModelLoadCancelled(await first)).toBe(true)
    expect(isModelLoadCancelled(await second)).toBe(true)
    expect(agentGuard.decideAgentsBeforeSwitch).toHaveBeenCalledOnce()

    // Asked for again afterwards, it asks again.
    await switchToModel(params)
    expect(agentGuard.decideAgentsBeforeSwitch).toHaveBeenCalledTimes(2)
  })

  it('stops the agents before the switch and opens them again on the model it serves', async () => {
    agentGuard.decideAgentsBeforeSwitch.mockResolvedValue({
      kind: 'restart',
      agents: [CODEX],
    })
    const { models, serviceHub } = hubWith(
      createLoadedEngines({ mlx: ['broken-model'] })
    )

    await switchToModel({
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
      serviceHub,
    })
    // What the switch recorded (the store is mocked here).
    served.lastServerModels = [
      { model: 'shared-model', provider: 'llamacpp-upstream' },
    ]
    await settle()

    expect(agentGuard.stopAgentsForSwitch).toHaveBeenCalledWith([CODEX])
    // Stopped before their model went away.
    expect(
      agentGuard.stopAgentsForSwitch.mock.invocationCallOrder[0]
    ).toBeLessThan(models.stopAllModelsExcept.mock.invocationCallOrder[0])
    expect(agentGuard.reopenAgentsAfterSwitch).toHaveBeenCalledWith([CODEX], {
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
    })
    expect(agentGuard.reportAgentsStopped).not.toHaveBeenCalled()
  })

  it('takes agents to a cloud model the user confirmed', async () => {
    agentGuard.decideAgentsBeforeSwitch.mockResolvedValue({
      kind: 'restart',
      agents: [CODEX],
    })
    modelProviderState.providers.push({
      provider: 'openai',
      api_key: 'sk-test',
      models: [{ id: 'gpt-x' }],
    })
    const { models, serviceHub } = hubWith(
      createLoadedEngines({ mlx: ['broken-model'] })
    )

    try {
      await switchToModel({
        modelId: 'gpt-x',
        providerName: 'openai',
        serviceHub,
      })
      served.lastServerModels = [{ model: 'gpt-x', provider: 'openai' }]
      await settle()
    } finally {
      modelProviderState.providers.pop()
    }

    expect(agentGuard.stopAgentsForSwitch).toHaveBeenCalledWith([CODEX])
    // Stopped before the cloud switch unloaded every local model.
    expect(
      agentGuard.stopAgentsForSwitch.mock.invocationCallOrder[0]
    ).toBeLessThan(models.stopAllModels.mock.invocationCallOrder[0])
    expect(agentGuard.reopenAgentsAfterSwitch.mock.calls).toEqual([
      [[CODEX], { modelId: 'gpt-x', providerName: 'openai' }],
    ])
  })

  it('opens the agents on the model a newer switch serves when it takes over mid-load', async () => {
    agentGuard.decideAgentsBeforeSwitch
      .mockResolvedValueOnce({ kind: 'restart', agents: [CODEX] })
      .mockResolvedValue({ kind: 'proceed' })
    const loaded = createLoadedEngines({ mlx: ['broken-model'] })
    const { models, serviceHub } = hubWith(loaded)
    let release!: () => void
    // The first load waits until a newer switch has been asked for.
    models.startModel.mockImplementationOnce(
      (provider: { provider: string }, modelId: string) =>
        new Promise<void>((resolve) => {
          release = () => resolve(loaded.startModel(provider, modelId))
        })
    )

    const first = switchToModel({
      modelId: 'shared-model',
      providerName: 'llamacpp-upstream',
      serviceHub,
    }).catch((e: unknown) => e)
    await vi.waitFor(() => expect(models.startModel).toHaveBeenCalledOnce())
    const second = switchToModel({
      modelId: 'broken-model',
      providerName: 'mlx',
      serviceHub,
    })
    release()
    await first
    await second
    served.lastServerModels = [{ model: 'broken-model', provider: 'mlx' }]
    await settle()

    expect(agentGuard.reportAgentsStopped).not.toHaveBeenCalled()
    // Opened once, on what the newer switch serves.
    expect(agentGuard.reopenAgentsAfterSwitch.mock.calls).toEqual([
      [[CODEX], { modelId: 'broken-model', providerName: 'mlx' }],
    ])
  })

  it('says the agents were stopped when the switch fails, and opens nothing', async () => {
    agentGuard.decideAgentsBeforeSwitch.mockResolvedValue({
      kind: 'restart',
      agents: [CODEX],
    })
    const { models, serviceHub } = hubWith(createLoadedEngines({}))
    models.startModel.mockRejectedValue(new Error('missing vision weights'))

    await expect(
      switchToModel({
        modelId: 'shared-model',
        providerName: 'llamacpp-upstream',
        serviceHub,
      })
    ).rejects.toThrow()
    await settle()

    expect(agentGuard.reportAgentsStopped).toHaveBeenCalledWith([CODEX])
    expect(agentGuard.reopenAgentsAfterSwitch).not.toHaveBeenCalled()
  })
})
