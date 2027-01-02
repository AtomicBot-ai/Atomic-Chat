import { useToolAvailable } from '@/hooks/useToolAvailable'
import { beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { usePackageSelection, usePiPackages } from './pi-packages'
import { savedAgentInput } from './agent-input-status'
import { queuedCapture } from '@/lib/telemetry-queue'
import { heldModels, resetModelLifecycleForTests } from '@/lib/model-lifecycle'
import { useAgentMode } from '@/hooks/useAgentMode'
import { usePrompt } from '@/hooks/usePrompt'
import {
  agentAction,
  cloneAgentTask,
  emptyView,
  executeAgentPlan,
  reconnectAgent,
  recordCounterStep,
  sendAgent,
  usePiStore,
} from './pi-agent-store'
import {
  attachPi,
  callPi,
  cloneSnapshot,
  persistAgentClone,
  servedSessionWindow,
  splashAgentCapabilities,
  startPi,
} from '@/services/pi-agent/tauri'
import { getSamplingParamsForThread } from '@/lib/samplingParams'
import { modelSamplingParams } from '@/lib/model-sampling'
import { invoke } from '@tauri-apps/api/core'
import { mergeProviderModels } from '@/lib/refresh-provider-models'
import { TauriProvidersService } from '@/services/providers/tauri'
import { ensureServedModelRunning } from '@/utils/servedModel'
import { readCards } from '@/lib/scheduled/proposal'

const { startModel, getActiveModels, pendingSwitch, captureStreamError, served, listen } =
  vi.hoisted(() => ({
    listen: vi.fn(async () => () => {}),
    getActiveModels: vi.fn(),
    startModel: vi.fn(),
    served: vi.fn(),
    pendingSwitch: vi.fn(),
    captureStreamError: vi.fn(),
  }))
vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  invoke: vi.fn(),
}))
vi.mock('@/utils/switchModel', () => ({ pendingModelSwitch: pendingSwitch }))
vi.mock('@/lib/sentry', () => ({ captureHandledError: captureStreamError }))
vi.mock('@/lib/telemetry-queue', () => ({ queuedCapture: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }))
vi.mock('@/services/provider-registry', async (original) => {
  const { BASELINE_PROVIDERS } = await import('@/constants/providers')
  return {
    ...(await original<typeof import('@/services/provider-registry')>()),
    getProvidersOrFallback: async () => ({ providers: BASELINE_PROVIDERS, source: 'baseline' }),
  }
})

vi.mock('@/services/pi-agent/tauri', () => ({
  callPi: vi.fn(),
  cloneSnapshot: vi.fn(),
  persistAgentClone: vi.fn(),
  startPi: vi.fn(),
  attachPi: vi.fn(),
  splashAgentCapabilities: vi.fn(),
  servedSessionWindow: vi.fn(),
}))
const { threads, fetchMessages, modifyMessage } = vi.hoisted(() => ({
  fetchMessages: vi.fn(),
  modifyMessage: vi.fn(),
  threads: { task: { metadata: { agent: { cwd: '/work' } } } } as Record<
    string,
    Thread
  >,
}))
vi.mock('@/hooks/useServiceHub', () => ({
  getServiceHub: () => ({
    events: () => ({ listen }),
    models: () => ({ getActiveModels, startModel }),
    diffusion: () => ({ isSupported: () => false }),
    messages: () => ({
      fetchMessages,
      createMessage: async () => {},
      modifyMessage,
    }),
  }),
}))
vi.mock('@/hooks/useThreads', () => ({
  useThreads: {
    getState: () => ({
      threads,
      addPersistedThread: (copy: Thread) => {
        threads[copy.id] = copy
      },
      awaitThreadPersistence: async () => {},
      updateThread: (id: string, changes: Partial<Thread>) => {
        threads[id].metadata = { ...threads[id].metadata, ...changes.metadata }
      },
    }),
  },
}))
vi.mock('@/utils/servedModel', () => ({
  servedModel: served,
  servedContextLength: async () => undefined,
  ensureServedModelRunning: vi.fn(),
}))
const endpoint: ModelProvider = {
  provider: 'MyStrata',
  base_url: 'http://127.0.0.1:8080/v1',
  active: true,
  settings: [],
  models: [],
}
vi.mock('@/hooks/useModelProvider', () => ({
  useModelProvider: {
    getState: () => ({
      providers: [endpoint],
      getProviderByName: (provider: string) =>
        provider === endpoint.provider
          ? endpoint
          : {
              provider,
              models: [{ id: 'test' }, { id: 'next' }, { id: served()?.model }],
            },
    }),
  },
}))
vi.mock('@/lib/pi/effort', () => ({ piEffort: () => ({ level: 'off' }) }))
vi.mock('@/lib/pi/integrations', () => ({
  piModelAvailable: () => true,
  piConnectors: async () => [],
}))
vi.mock('@/lib/samplingParams', () => ({
  resolveAssistantForThread: () => undefined,
  getSamplingParamsForThread: vi.fn(),
}))
vi.mock('@/hooks/useAppState', () => ({
  useAppState: { getState: () => ({ serverStatus: 'running' }) },
}))
vi.mock('@/lib/model-sampling', () => ({ modelSamplingParams: vi.fn(() => ({})) }))

beforeEach(() => {
  vi.resetAllMocks()
  fetchMessages.mockResolvedValue([])
  vi.mocked(invoke).mockResolvedValue([])
  useAgentMode.getState().clearAll()
  resetModelLifecycleForTests()
  endpoint.models = []
  served.mockReturnValue({ provider: 'strata', model: 'test' })
  getActiveModels.mockImplementation(async () => [served()?.model ?? 'test'])
  vi.mocked(getSamplingParamsForThread).mockReturnValue({
    params: {},
    overridden: false,
  })
  threads.task.metadata = { agent: { cwd: '/work' } }
  usePiStore.setState({ threads: { task: emptyView } })
  usePrompt.getState().clearDraft('task')
  vi.mocked(startPi).mockResolvedValue({
    sessionFile: 'session',
    model: 'test',
  })
  vi.mocked(servedSessionWindow).mockResolvedValue(65536)
  vi.mocked(callPi).mockImplementation(async (_id, command) =>
    command === 'get_entries'
      ? { entries: [] }
      : { commands: [], thinkingLevel: 'off' }
  )
})

it('resumes a short task for manual compaction without sending a prompt or losing the draft', async () => {
  const view = () => usePiStore.getState().threads.task
  const prompt = (text: string) => sendAgent('task', text, undefined, (key) => key)
  threads.task.metadata = {
    agent: { cwd: '/work', sessionFile: 'session' },
    piContext: { model: served(), tokens: 4890, contextWindow: 32768 },
  }
  usePrompt.getState().setDraft('task', 'unfinished')
  vi.mocked(servedSessionWindow).mockResolvedValue(32768)
  vi.mocked(callPi).mockImplementation(async (_, command) => {
    if (command === 'compact') {
      expect(view().status).toBe('compaction_start')
      expect(view().pendingPrompt).toBeUndefined()
      await prompt('/compact')
      vi.mocked(startPi).mock.calls[0][1]({ type: 'compaction_end', result: {} })
      return { summary: 'A short summary' }
    }
    if (command === 'get_session_stats')
      return { contextUsage: { tokens: null, contextWindow: 32768 } }
    return { commands: [], thinkingLevel: 'off' }
  })
  await prompt('/compact')
  expect(startPi).toHaveBeenCalledOnce()
  expect(startPi).toHaveBeenCalledWith(
    expect.objectContaining({ sessionFile: 'session', manualCompaction: true }),
    expect.any(Function)
  )
  expect(vi.mocked(callPi).mock.calls.filter(([, type]) => type === 'compact')).toHaveLength(1)
  expect(vi.mocked(callPi).mock.calls.some(([, type]) => type === 'prompt')).toBe(false)
  expect(toast.success).toHaveBeenCalledWith('chat:contextCompaction.dividerTitle')
  expect(view()).toMatchObject({ starting: false, context: { tokens: null } })
  expect(view().status).toBeUndefined()
  expect(usePrompt.getState().getDraft('task')).toBe('unfinished')
  await prompt('continue')
  expect(vi.mocked(startPi).mock.calls[1][0].manualCompaction).toBe(false)
})

it('reports when there is no history to compact and releases the task', async () => {
  vi.mocked(callPi).mockImplementation(async (_, command) => {
    if (command === 'compact') throw new Error('Already compacted')
    return { commands: [], thinkingLevel: 'off' }
  })
  await sendAgent('task', '/compact', undefined, key => key)
  expect(toast.info).toHaveBeenCalledWith('chat:contextCompaction.nothing')
  expect(toast.success).not.toHaveBeenCalled()
  expect(usePiStore.getState().threads.task).toMatchObject({ starting: false, failures: [] })
})

it('resumes imported text on the first follow-up without rewriting the transcript', async () => {
  const id = 'agent-codex-example'
  const agent = { cwd: '', sessionFile: 'saved.jsonl' }
  threads[id] = {
    id,
    title: 'Imported',
    updated: 1,
    metadata: { kind: 'agent', importedFrom: 'codex', agent },
  }
  const entries = ['user', 'assistant'].map((role, timestamp) => ({
    id: role,
    type: 'message',
    message: {
      role,
      timestamp,
      content: [{ type: 'text', text: role + ' text' }],
    },
  }))
  fetchMessages.mockResolvedValueOnce(
    entries.map(({ id, message }) => ({
      id,
      role: message.role,
      created_at: message.timestamp,
      content: [{ type: 'text', text: { value: message.content[0].text } }],
    }))
  )
  vi.mocked(attachPi).mockResolvedValue(true)
  vi.mocked(callPi).mockImplementation(async (_, command) =>
    command === 'get_entries'
      ? { entries }
      : { commands: [], thinkingLevel: 'off' }
  )
  await reconnectAgent(id)
  expect(usePiStore.getState().threads[id].messages.map((m) => m.id)).toEqual([
    'user',
    'assistant',
  ])
  expect(modifyMessage).not.toHaveBeenCalled()
  await sendAgent(id, 'Continue', undefined, (key) => key)
  expect(startPi).toHaveBeenCalledWith(
    expect.objectContaining({ threadId: id, ...agent }),
    expect.any(Function)
  )
  delete threads[id]
})

it('remembers an answered written question even if the saved transcript still ends at that question', async () => {
  const receiveHistory = [
    {
      id: 'question',
      type: 'message',
      message: {
        role: 'assistant',
        timestamp: 42,
        content: 'Please choose.\nWhich platform? (Browser, Desktop)',
      },
    },
  ]
  vi.mocked(callPi).mockImplementation(async (_, command) =>
    command === 'get_entries'
      ? { entries: receiveHistory }
      : { commands: [], thinkingLevel: 'off' }
  )
  vi.mocked(attachPi).mockResolvedValue(true)
  await reconnectAgent('task')
  expect(
    usePiStore.getState().threads.task.writtenQuestion?.questions
  ).toHaveLength(1)
  await sendAgent('task', 'Desktop', undefined, (key) => key)
  expect(savedAgentInput('task')).toEqual({ kind: 'dismissed', at: 42 })
  usePiStore.setState({ threads: {} })
  await reconnectAgent('task')
  expect(usePiStore.getState().threads.task.writtenQuestion).toBeUndefined()
})

it('marks a submitted prompt pending immediately and launches with the installed package selection', async () => {
  useToolAvailable.getState().setSkillMuted('task','pdf',true)
  usePiPackages.setState({ loaded: true })
  usePackageSelection.setState({ byChat: {}, installedIds: ['calculator'] })
  try {
    const send = sendAgent('task', 'calculate', undefined, (key) => key)
    expect(usePiStore.getState().threads.task).toMatchObject({
      starting: true,
      pendingPrompt: { text: 'calculate' },
    })
    await send
    expect(startPi).toHaveBeenCalledWith(
      expect.objectContaining({ packageIds: ['calculator'], mutedSkills: ['pdf'] }),
      expect.any(Function)
    )
  } finally {
    useToolAvailable.setState({mutedSkills:{}})
    usePiPackages.setState({ loaded: false })
    usePackageSelection.setState({ byChat: {}, installedIds: undefined })
  }
})

it('keeps task cloning out of slash suggestions before and after reconnecting', async () => {
  expect(emptyView.commands).not.toContain('clone')
  await sendAgent('task', 'hello', undefined, (key) => key)
  expect(usePiStore.getState().threads.task.commands).not.toContain('clone')
  vi.mocked(attachPi).mockResolvedValue(true)
  await reconnectAgent('task')
  expect(usePiStore.getState().threads.task.commands).not.toContain('clone')
})

// Standalone Strata /v1/models, GitHub #500.
const strataEntry = {
  id: 'qwen4-35b-a3b-custom-qwen4-sc117-compact',
  object: 'model',
  created: 1797038283,
  owned_by: 'strata',
  status: { value: 'loaded' },
  max_model_len: 262144,
  context_length: 262144,
  max_context_length: 262144,
  limit: { context: 262144, output: 262136 },
  meta: { n_ctx: 262144, llamaswap: { max_output_tokens: 262136 } },
  architecture: {
    input_modalities: ['text', 'image'],
    output_modalities: ['text'],
  },
}

async function discoverRemote(entry: { id: string }) {
  vi.mocked(invoke).mockResolvedValueOnce(JSON.stringify({ data: [entry] }))
  const listing = await new TauriProvidersService().fetchModelsFromProvider(
    endpoint
  )
  endpoint.models = mergeProviderModels(endpoint, listing)
  served.mockReturnValue({ provider: endpoint.provider, model: entry.id })
}

it.each([
  [262144, strataEntry],
  [32768, { id: strataEntry.id }],
] as const)(
  'starts a new remote Agent with a %i token window',
  async (contextWindow, entry) => {
    await discoverRemote(entry)
    await sendAgent('task', 'hello', undefined, (key) => key)
    expect(startPi).toHaveBeenCalledWith(
      expect.objectContaining({ contextWindow, maxOutputTokens: undefined }),
      expect.any(Function)
    )
    expect(threads.task.metadata?.piContext?.contextWindow).toBe(contextWindow)
  }
)

function savedRemoteTask() {
  threads.task.metadata = {
    agent: { cwd: '/work', sessionFile: 'saved.jsonl' },
    piContext: {
      model: { id: strataEntry.id, provider: endpoint.provider },
      contextWindow: 32768,
      tokens: 420,
    },
  }
}

it.each([true, false])(
  'refreshes the remote window on a cold reopen and resume (saved profile: %s)',
  async (hasProfile) => {
    await discoverRemote(strataEntry)
    savedRemoteTask()
    vi.mocked(attachPi).mockImplementation(async (_id, receive) => {
      if (hasProfile)
        receive({
          type: 'atomic_context_window',
          modelId: strataEntry.id,
          contextWindow: 32768,
        })
      return false
    })
    await reconnectAgent('task')
    expect(usePiStore.getState().threads.task.context).toMatchObject({
      contextWindow: 262144,
      tokens: 420,
    })
    expect(threads.task.metadata.piContext?.contextWindow).toBe(262144)
    expect(startPi).not.toHaveBeenCalled()
    await sendAgent('task', 'resume', undefined, (key) => key)
    expect(startPi).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionFile: 'saved.jsonl',
        contextWindow: 262144,
      }),
      expect.any(Function)
    )
  }
)

it('uses the running Pi window when reconnecting to a live remote session', async () => {
  await discoverRemote(strataEntry)
  savedRemoteTask()
  vi.mocked(attachPi).mockImplementation(async (_id, receive) => {
    receive({
      type: 'atomic_context_window',
      modelId: strataEntry.id,
      provider: endpoint.provider,
      contextWindow: 65536,
    })
    return true
  })
  await reconnectAgent('task')
  expect(usePiStore.getState().threads.task.context?.contextWindow).toBe(65536)
  expect(startPi).not.toHaveBeenCalled()
})

it('keeps the manual window and output limit independent of discovery', async () => {
  await discoverRemote(strataEntry)
  endpoint.models[0].settings = {
    ctx_len: { controller_props: { value: 65536 } } as ProviderSetting,
    max_output_tokens: { controller_props: { value: 4096 } } as ProviderSetting,
  }
  await sendAgent('task', 'hello', undefined, (key) => key)
  expect(threads.task.metadata?.piContext?.contextWindow).toBe(65536)
  expect(startPi).toHaveBeenCalledWith(
    expect.objectContaining({ contextWindow: 65536, maxOutputTokens: 4096 }),
    expect.any(Function)
  )
})

it('starts Agent with the capabilities and context of the exact running Splash binding', async () => {
  const launch = 'splash-binding:' + 'a'.repeat(64)
  served.mockReturnValue({ provider: 'splash', model: launch })
  vi.mocked(splashAgentCapabilities).mockResolvedValue({
    tools: true, reasoning: true, vision: false, contextPlan: { maxCtx: 40960 },
  })

  await sendAgent('task', 'fixture prompt', undefined, (key) => key)

  expect(splashAgentCapabilities).toHaveBeenCalledExactlyOnceWith(launch)
  expect(startPi).toHaveBeenCalledWith(
    expect.objectContaining({ provider: 'splash', model: launch, contextWindow: 40960, vision: false }),
    expect.any(Function)
  )
})

it('preserves the prompt when the running Splash context is too short for Agent', async () => {
  served.mockReturnValue({ provider: 'splash', model: 'test' })
  vi.mocked(splashAgentCapabilities).mockResolvedValue({
    tools: true, reasoning: false, vision: false, contextPlan: { maxCtx: 8192 },
  })

  await sendAgent('task', 'fixture prompt', undefined, (key) => key)

  expect(startPi).not.toHaveBeenCalled()
  expect(usePiStore.getState().threads.task.error).toContain('chat:pi.splashContext')
  expect(usePrompt.getState().getDraft('task')).toBe('fixture prompt')
})

it.each(['maya-ds4', 'ds41-r2'])('passes DeepSeek sampling and vision to Pi for %s', async (runtime) => {
  const provider = 'atomic-engine'
  const model = 'DeepSeek-V4_1-Flash-1214-Uncensored-GSQ-RCO-v2-IQ2_XS'
  const id = 'AtomicChat/' + model.replace('4_1', '4.1')
  served.mockReturnValue({ provider, model })
  const r2 = runtime === 'ds41-r2'
  vi.mocked(invoke).mockImplementation(async (_, args) =>
    (args as { path?: string })?.path === '/models/atomic-engine/check'
      ? { models: [{ id, runtime, r2Available: r2, activeContextLength: 65536, capabilities: { vision: true } }] }
      : []
  )
  const actual = await vi.importActual<typeof import('@/lib/model-sampling')>('@/lib/model-sampling')
  vi.mocked(modelSamplingParams).mockImplementationOnce(actual.modelSamplingParams)
  const params = Object.freeze({ temperature: 0.45, top_p: 0.9, top_k: 20, repeat_penalty: 1.1 })
  vi.mocked(getSamplingParamsForThread).mockReturnValue({ params, overridden: true })
  await sendAgent('task', 'use lookup', undefined, (key) => key)
  expect(startPi).toHaveBeenCalledWith(
    expect.objectContaining({
      provider, model, vision: !r2,
      sampling: r2 ? { temperature: 0, top_p: 1, top_k: 1, repeat_penalty: 1 } : params,
    }),
    expect.any(Function)
  )
})

it('uses the registered DeepSeek alias for a scheduled Pi run', async () => {
  const provider = 'atomic-engine'
  const model = 'AtomicChat/DeepSeek-V4.1-Flash-1214-GSQ-RCO-IQ1_M'
  const alias = model.split('/')[1].replace('4.1', '4_1')
  served.mockReturnValue({ provider, model: alias })
  vi.mocked(invoke).mockResolvedValue({
    models: [{ id: alias, runtime: 'ds41-r2', r2Available: true, activeContextLength: 65536 }],
  })
  const actual = await vi.importActual<typeof import('@/lib/model-sampling')>('@/lib/model-sampling')
  vi.mocked(modelSamplingParams).mockImplementationOnce(actual.modelSamplingParams)
  await sendAgent('task', 'review', undefined, (key) => key, 'follow_up', false, {
    title: 'Review', prompt: 'review', provider, model, cwd: '/work',
    auto: false, newChat: false, notify: 'off', tools: false, skills: false,
    schedule: {
      frequency: 'daily', date: '2026-01-01', time: '12:00', zone: 'UTC', interval: 1, weekdays: [],
    },
  })
  expect(startPi).toHaveBeenCalledWith(
    expect.objectContaining({
      scheduled: true, provider, model: alias,
      sampling: { temperature: 0, top_p: 1, top_k: 1, repeat_penalty: 1 },
    }),
    expect.any(Function)
  )
  expect(startModel).not.toHaveBeenCalled()
})

it('blocks an externally started DeepSeek IQ2_XXS Maya session in Pi', async () => {
  const model = 'DeepSeek-V4_1-Flash-1214-Uncensored-GSQ-RCO-IQ2_XXS'
  served.mockReturnValue({ provider: 'atomic-engine', model })
  vi.mocked(invoke).mockResolvedValue({ models: [{ id: model, runtime: 'maya-ds4' }] })
  await sendAgent('task', 'use lookup', undefined, (key) => key)
  expect(startPi).not.toHaveBeenCalled()
  expect(usePiStore.getState().threads.task.error).toContain('DeepSeek 1214')
})

it.each([8192, 1_048_576])(
  'passes the served DeepSeek window and R2 greedy sampling (%s)',
  async (contextWindow) => {
    const provider = 'atomic-engine'
    const model = contextWindow === 8192
      ? 'AtomicChat/DeepSeek-V4.1-Flash-1214-GSQ-RCO-IQ2_XXS'
      : 'AtomicChat/DeepSeek-V4.1-Flash-1214-Uncensored-GSQ-RCO-IQ2_XXS'
    served.mockReturnValue({ provider, model })
    vi.mocked(invoke).mockResolvedValue({
      models: [{ id: model, runtime: 'ds41-r2', r2Available: true, activeContextLength: contextWindow }],
    })
    vi.mocked(servedSessionWindow).mockResolvedValue(contextWindow)
    const actual = await vi.importActual<typeof import('@/lib/model-sampling')>('@/lib/model-sampling')
    vi.mocked(modelSamplingParams).mockImplementationOnce(actual.modelSamplingParams)
    const params = { temperature: 0.7, top_p: 0.8, top_k: 20, repeat_penalty: 1.12 }
    vi.mocked(getSamplingParamsForThread).mockReturnValue({ params, overridden: false })
    await sendAgent('task', 'use lookup', undefined, (key) => key)
    expect(startPi).toHaveBeenCalledWith(
      expect.objectContaining({
        provider, model, contextWindow,
        sampling: { temperature: 0, top_p: 1, top_k: 1, repeat_penalty: 1 },
      }),
      expect.any(Function)
    )
  }
)

it.each([32768, 4096, undefined])(
  'checks the served Muse window (%s) before starting Agent',
  async (contextWindow) => {
    const provider = 'atomic-engine'
    const model = 'AtomicChat/Muse-Glimmer-1.5-30B-IQ4_XS'
    served.mockReturnValue({ provider, model })
    vi.mocked(servedSessionWindow).mockResolvedValue(contextWindow)
    await sendAgent('task', 'use lookup', undefined, (key) => key)
    expect(servedSessionWindow).toHaveBeenCalledWith(
      expect.any(String), expect.anything(), model, provider
    )
    if (contextWindow === 32768) {
      expect(startPi).toHaveBeenCalledWith(
        expect.objectContaining({ provider, model, contextWindow, localModel: true }),
        expect.any(Function)
      )
    } else {
      expect(startPi).not.toHaveBeenCalled()
      expect(usePiStore.getState().threads.task.error).toContain('chat:pi.atomicEngineContext')
      expect(usePrompt.getState().getDraft('task')).toBe('use lookup')
    }
  }
)

it.each(['fastflowlm', 'mlx', 'foundry-local', 'geniex', 'litert-lm', 'vllm', 'sglang', 'tensorrt-llm', 'atomic-engine', 'strata'])(
  'starts Agent at the reported window of the running %s model',
  async (provider) => {
    served.mockReturnValue({ provider, model: 'exact-model' })
    vi.mocked(servedSessionWindow).mockResolvedValue(40960)

    await sendAgent('task', 'fixture prompt', undefined, (key) => key)

    expect(servedSessionWindow).toHaveBeenCalledWith(
      expect.stringMatching(/^http:\/\/127\.0\.0\.1:/), expect.anything(), 'exact-model', provider
    )
    expect(startPi).toHaveBeenCalledWith(
      expect.objectContaining({ provider, model: 'exact-model', contextWindow: 40960 }),
      expect.any(Function)
    )
  }
)

it.each([
  ['fastflowlm', 'chat:pi.fastFlowLmContext'],
  ['vllm', 'chat:pi.sessionContextTooShort'],
])('preserves the draft when the %s session reports fewer than 32K tokens', async (provider, error) => {
  served.mockReturnValue({ provider, model: 'test' })
  vi.mocked(servedSessionWindow).mockResolvedValue(8192)

  await sendAgent('task', 'fixture prompt', undefined, (key) => key)

  expect(startPi).not.toHaveBeenCalled()
  expect(usePiStore.getState().threads.task.error).toContain(error)
  expect(usePrompt.getState().getDraft('task')).toBe('fixture prompt')
})

it.each(['loading', 'handshake'] as const)(
  'stops during %s and accepts the next prompt',
  async (phase) => {
    let resume = () => {}
    const gate = new Promise<void>((resolve) => {
      resume = resolve
    })
    if (phase === 'loading')
      vi.mocked(ensureServedModelRunning).mockImplementationOnce(async () => {
        await gate
        return undefined
      })
    else
      vi.mocked(startPi).mockImplementationOnce(async () => {
        await gate
        return { sessionFile: 'session', model: 'test' }
      })

    const first = sendAgent('task', 'cancel this', undefined, (key) => key)
    await vi.waitFor(() =>
      expect(
        phase === 'loading' ? ensureServedModelRunning : startPi
      ).toHaveBeenCalledOnce()
    )
    await agentAction('task', 'abort')
    expect(usePiStore.getState().threads.task.starting).toBe(false)
    expect(usePrompt.getState().getDraft('task')).toBe('cancel this')
    await sendAgent('task', 'replacement', undefined, (key) => key)
    resume()
    await first
    expect(callPi).not.toHaveBeenCalledWith('task', 'abort', {})
    expect(
      vi.mocked(callPi).mock.calls.filter(([, type]) => type === 'prompt')
    ).toEqual([['task', 'prompt', { message: 'replacement', images: [] }]])
  }
)

it('delivers both kinds in submission order and reconciles repeated text with distinct attachments', async () => {
  await sendAgent('task', 'start', undefined, (key) => key)
  const receive = vi.mocked(startPi).mock.calls[0][1]
  receive({ type: 'agent_start' })
  const image = (name: string) => [
    {
      name,
      type: 'file',
      mediaType: 'image/png',
      url: 'data:image/png;base64,QQ==',
    },
  ]
  await Promise.all([
    sendAgent('task', 'same', image('a.png'), (key) => key),
    sendAgent('task', 'later', undefined, (key) => key, 'follow_up'),
    sendAgent('task', 'same', image('b.png'), (key) => key),
  ])
  const view = () => usePiStore.getState().threads.task
  const ids = view().queue.map((item) => item.id)
  expect(
    vi
      .mocked(callPi)
      .mock.calls.map((call) => call[1])
      .filter((kind) => ['steer', 'follow_up'].includes(kind))
  ).toEqual(['steer', 'follow_up', 'steer'])
  receive({
    type: 'queue_update',
    steering: ['same', 'same'],
    followUp: ['later'],
  })
  expect(view().queue.map((item) => item.id)).toEqual(ids)
  receive({ type: 'queue_update', steering: ['same'], followUp: ['later'] })
  expect(view().queue.map((item) => item.id)).toEqual(ids.slice(1))
  expect(view().queue[1].files?.[0].name).toBe('b.png')
  await agentAction('task', 'clear_queue')
  receive({ type: 'queue_update', steering: [], followUp: [] })
  expect(view().queue).toEqual([])
})

it('recovers the same session after exit and restores context when reopened offline', async () => {
  const prompt = (text: string) =>
    sendAgent('task', text, undefined, (key) => key)
  const view = () => usePiStore.getState().threads.task
  await prompt('start')
  const receive = vi.mocked(startPi).mock.calls[0][1]
  expect(view().context).toMatchObject({ tokens: null, contextWindow: 65536 })
  receive({ type: 'agent_start' })
  receive({
    type: 'message_start',
    message: { role: 'user', content: 'start', timestamp: 1 },
  })
  receive({
    type: 'message_update',
    assistantMessageEvent: {
      type: 'thinking_delta',
      contentIndex: 0,
      delta: 'Checking',
    },
    usage: { totalTokens: 512 },
  })
  expect(view().context?.tokens).toBe(512)
  receive({ type: 'compaction_end', result: {} })
  expect(view().context?.tokens).toBeNull()
  receive({ type: 'message_update', usage: { totalTokens: 123 } })
  receive({ type: 'exit' })
  expect(view().failures).toMatchObject([{ afterUser: 1 }])
  await prompt('continue')
  expect(vi.mocked(startPi).mock.calls[1][0].sessionFile).toBe('session')
  expect(
    vi
      .mocked(callPi)
      .mock.calls.filter((c) => c[1] === 'prompt')
      .map((c) => c[2]?.message)
  ).toEqual(['start', 'continue'])
  receive({ type: 'agent_start' })
  expect(view().streaming).toBe(false)
  usePiStore.setState({ threads: {} })
  vi.mocked(attachPi).mockResolvedValue(false)
  await reconnectAgent('task')
  expect(view().context).toMatchObject({ tokens: 123, contextWindow: 65536 })
})

it.each([
  ['stop', 'Done', 'settled'],
  ['stop', '  ', undefined],
  ['toolUse', 'Checking', undefined],
  ['error', 'Partial', undefined],
  ['length', 'Truncated', undefined],
  ['aborted', 'Cancelled', undefined],
] as const)('recognizes a completed interactive reply only after settlement (%s, "%s")', async (stopReason, content, expected) => {
  const reply = () => usePiStore.getState().threads.task.interactiveReply
  await sendAgent('task', 'hello', undefined, (key) => key)
  const receive = vi.mocked(startPi).mock.calls[0][1]
  receive({ type: 'agent_start' })
  receive({
    type: 'message_end',
    message: { role: 'user', timestamp: 1, content: 'hello' },
  })
  receive({
    type: 'message_end',
    message: { role: 'assistant', timestamp: 2, stopReason, content },
  })
  expect(reply()).not.toBe('settled')
  receive({ type: 'agent_settled' })
  expect(reply()).toBe(expected)
  await vi.waitFor(() => expect(usePiStore.getState().threads.task.saving).toBe(false))
})

it('keeps final-only provider usage on a cold reopen without starting Pi', async () => {
  await sendAgent('task', 'hello', undefined, (key) => key)
  const receive = vi.mocked(startPi).mock.calls[0][1]
  receive({
    type: 'message_end',
    message: {
      role: 'assistant',
      timestamp: 2,
      content: 'hello',
      stopReason: 'stop',
      usage: { totalTokens: 321 },
    },
  })
  expect(threads.task.metadata?.piContext?.tokens).toBe(321)
  usePiStore.setState({ threads: {} })
  vi.mocked(startPi).mockClear()
  vi.mocked(attachPi).mockImplementation(async (_id, receive, sessionFile) => {
    expect(sessionFile).toBeUndefined()
    receive({
      type: 'atomic_context_window',
      modelId: 'test',
      contextWindow: 65536,
    })
    return false
  })
  await reconnectAgent('task')
  expect(usePiStore.getState().threads.task.context?.tokens).toBe(321)
  expect(startPi).not.toHaveBeenCalled()
})

it('recovers missing usage from the saved session and caches it for the next reopen', async () => {
  threads.task.metadata = {
    agent: { cwd: '/work', sessionFile: 'saved.jsonl' },
    piContext: {
      model: { id: 'm', provider: 'llamacpp' },
      tokens: null,
      contextWindow: 65536,
    },
  }
  vi.mocked(attachPi).mockImplementation(async (_id, receive, sessionFile) => {
    expect(sessionFile).toBe('saved.jsonl')
    receive({
      type: 'atomic_context_window',
      modelId: 'm',
      contextWindow: 65536,
      tokens: 420,
    })
    return false
  })
  await reconnectAgent('task')
  expect(usePiStore.getState().threads.task.context?.tokens).toBe(420)
  expect(threads.task.metadata.piContext?.tokens).toBe(420)
  expect(startPi).not.toHaveBeenCalled()
})

it('restores a pre-measurement task’s saved window before an offline attach returns', async () => {
  vi.mocked(attachPi).mockImplementation(async (_id, receive) => {
    receive({
      type: 'atomic_context_window',
      modelId: 'old-model',
      contextWindow: 98304,
    })
    return false
  })
  await reconnectAgent('task')
  expect(usePiStore.getState().threads.task.context).toMatchObject({
    contextWindow: 98304,
    tokens: null,
  })
  expect(startPi).not.toHaveBeenCalled()
})

it('counts only acknowledged submissions and classifies a rejected prompt without its content', async () => {
  vi.mocked(callPi).mockImplementation(async (_id, method) => {
    if (method === 'prompt') throw new Error('private prompt details')
    return { commands: [], thinkingLevel: 'off' }
  })
  await sendAgent('task', 'private message', undefined, (key) => key)
  expect(queuedCapture).toHaveBeenCalledWith(
    'atomic_agent_send_failed',
    expect.objectContaining({ failure_stage: 'submission' })
  )
  expect(queuedCapture).not.toHaveBeenCalledWith(
    'atomic_agent_message_sent',
    expect.anything()
  )
  expect(JSON.stringify(vi.mocked(queuedCapture).mock.calls)).not.toContain(
    'private'
  )
})

it.each([
  ['atomic-engine', 8192],
  ['llamacpp-upstream', 512],
] as const)('scopes the atomic-engine output limit in Pi with %s', async (provider, expected) => {
  served.mockReturnValue({ provider, model: 'test' })
  vi.mocked(getSamplingParamsForThread).mockReturnValue({
    params: { max_output_tokens: 512 },
    atomicEngineMaxOutputTokens: 8192,
    overridden: false,
  })
  await sendAgent('task', 'start', undefined, (key) => key)
  expect(vi.mocked(startPi).mock.calls[0][0].maxOutputTokens).toBe(expected)
})

it('passes an explicitly larger assistant output limit to Pi', async () => {
  vi.mocked(getSamplingParamsForThread).mockReturnValue({
    params: { max_output_tokens: 28000 },
    overridden: true,
  })
  await sendAgent('task', 'start', undefined, (key) => key)
  expect(vi.mocked(startPi).mock.calls[0][0].maxOutputTokens).toBe(28000)
})

it('waits for the picker load and refuses to prompt a missing engine session', async () => {
  let loaded!: () => void
  const loading = new Promise<void>((resolve) => {
    loaded = resolve
  })
  pendingSwitch.mockReturnValueOnce(loading)
  getActiveModels.mockResolvedValue([])
  const submitting = sendAgent('task', 'continue', undefined, (key) => key)
  await vi.waitFor(() => expect(pendingSwitch).toHaveBeenCalled())
  expect(startPi).not.toHaveBeenCalled()
  loaded()
  await submitting
  expect(getActiveModels).toHaveBeenCalledWith('strata')
  expect(startPi).not.toHaveBeenCalled()
  expect(usePiStore.getState().threads.task.error).toContain('modelNotReady')
})

it.each([
  ['length', 'outputLimit'],
  ['error', 'streamInterrupted'],
])(
  'keeps partial reasoning and records the %s stop without replaying the prompt',
  async (stopReason, interruption) => {
    await sendAgent('task', 'sensitive prompt', undefined, (key) => key)
    const receive = vi.mocked(startPi).mock.calls[0][1]
    const message = { role: 'assistant', timestamp: 2, content: [] }
    receive({ type: 'message_start', message })
    receive({
      type: 'message_update',
      assistantMessageEvent: {
        type: 'thinking_delta',
        contentIndex: 0,
        delta: 'partial reasoning',
      },
    })
    receive({
      type: 'message_end',
      message: {
        ...message,
        stopReason,
        errorMessage:
          stopReason === 'error'
            ? 'Stream ended without finish_reason'
            : undefined,
        atomicLimits: { outputLimit: 16000, reasoningBudget: 4096 },
        usage: { output: 123 },
      },
    })
    const view = usePiStore.getState().threads.task
    expect(view.messages.at(-1)?.parts).toEqual([
      { type: 'reasoning', text: 'partial reasoning' },
    ])
    expect(threads.task.metadata?.piFailures?.at(-1)?.interruption).toBe(
      interruption
    )
    expect(
      vi.mocked(callPi).mock.calls.filter((call) => call[1] === 'prompt')
    ).toHaveLength(1)
    if (stopReason === 'error') {
      expect(captureStreamError).toHaveBeenCalledWith(
        expect.any(String),
        'warning',
        expect.objectContaining({ model_id: 'test', finish_reason: 'missing' }),
        {
          max_output_tokens: 16000,
          reasoning_budget_tokens: 4096,
          output_tokens: 123,
        }
      )
      expect(JSON.stringify(captureStreamError.mock.calls)).not.toContain(
        'sensitive prompt'
      )
    } else expect(captureStreamError).not.toHaveBeenCalled()
  }
)

it.each(['length', 'error'])(
  'shows a partial %s response without a failure notice during native continuation',
  async (stopReason) => {
    await sendAgent('task', 'start', undefined, (key) => key)
    const receive = vi.mocked(startPi).mock.calls[0][1]
    const message = {
      role: 'assistant',
      timestamp: 2,
      content: [{ type: 'text', text: 'Partial answer' }],
      stopReason,
      ...(stopReason === 'error' && {
        atomicStreamError: 'Stream ended without finish_reason',
        errorMessage: 'Incomplete assistant response',
      }),
      atomicContinue: true,
    }
    receive({ type: 'message_end', message })
    expect(usePiStore.getState().threads.task.failures).toEqual([])
    expect(usePiStore.getState().threads.task.messages.at(-1)?.parts).toEqual([
      { type: 'text', text: 'Partial answer' },
    ])
    expect(captureStreamError).toHaveBeenCalledTimes(
      stopReason === 'error' ? 1 : 0
    )
    receive({
      type: 'message_end',
      message: { ...message, timestamp: 3, atomicContinue: false },
    })
    expect(usePiStore.getState().threads.task.failures).toMatchObject([
      {
        interruption:
          stopReason === 'error' ? 'streamInterrupted' : 'outputLimit',
      },
    ])
  }
)

it('protects the current turn through tool work and submits after the next model is ready', async () => {
  const send = (text: string) =>
    sendAgent('task', text, undefined, (key) => key)
  await send('first')
  const receive = vi.mocked(startPi).mock.calls[0][1]
  receive({ type: 'agent_start' })
  expect(heldModels()).toContainEqual({ provider: 'strata', modelId: 'test' })
  let loaded!: () => void
  const loading = new Promise<void>((resolve) => {
    loaded = resolve
  })
  pendingSwitch.mockReturnValue(loading)
  const second = send('second')
  await vi.waitFor(() =>
    expect(usePiStore.getState().threads.task.pendingPrompt?.text).toBe(
      'second'
    )
  )
  receive({ type: 'agent_settled' })
  expect(heldModels()).toEqual([])
  expect(
    vi.mocked(callPi).mock.calls.some(([, kind]) => kind === 'steer')
  ).toBe(false)
  expect(startPi).toHaveBeenCalledTimes(1)
  pendingSwitch.mockReturnValue(null)
  served.mockReturnValue({ provider: 'strata', model: 'next' })
  getActiveModels.mockResolvedValue(['next'])
  loaded()
  await second
  expect(vi.mocked(startPi).mock.calls[1][0].model).toBe('next')
  expect(
    vi
      .mocked(callPi)
      .mock.calls.filter(([, kind]) => kind === 'prompt')
      .map(([, , args]) => args?.message)
  ).toEqual(['first', 'second'])
})

it('sends planMode on the first planning turn', async () => {
  useAgentMode.getState().setPlanMode('task', true)
  await sendAgent('task', 'Investigate', undefined, (key) => key)
  expect(threads.task.metadata?.agent?.sessionFile).toBe('session')
  expect(startPi).toHaveBeenCalledWith(
    expect.objectContaining({ planMode: true, connectors: [] }),
    expect.any(Function)
  )
})

it('executes only the latest finished plan once and preserves the draft after a failed start', async () => {
  useAgentMode.getState().setPlanMode('task', true)
  const plan = 'Review the configuration'
  const view = {
    ...emptyView,
    historyLoaded: true,
    messages: [
      {
        role: 'assistant' as const,
        id: 'latest',
        metadata: { proposedPlan: true },
        parts: [{ type: 'text' as const, text: plan }],
      },
    ],
  }
  usePiStore.setState({ threads: { task: view } })
  const run = (text: string) => executeAgentPlan('task', text, (key) => key)
  await run('Earlier version')
  expect(startPi).not.toHaveBeenCalled()
  vi.mocked(startPi).mockRejectedValueOnce(new Error('Cannot start'))
  usePrompt.getState().setDraft('task', 'Another idea')
  await run(plan)
  expect(useAgentMode.getState().planModes.task).toBe(true)
  expect(usePrompt.getState().getDraft('task')).toBe('Another idea')
  const edited = 'Review the revised configuration'
  const save = (skipped: boolean) => useAgentMode.getState().savePlanReview(
    'task', 'plan:task:latest', {markdown: edited, skipped}
  )
  save(true)
  await run(edited)
  save(false)
  await run(plan)
  expect(startPi).toHaveBeenCalledTimes(1)
  await Promise.all([run(edited), run(edited)])
  expect(startPi).toHaveBeenCalledTimes(2)
  expect(callPi).toHaveBeenCalledWith('task', 'prompt', {
    message: 'chat:pi.executePlan\n\n' + edited,
    images: [],
  })
  expect(
    vi.mocked(callPi).mock.calls.filter(([, type]) => type === 'prompt')
  ).toHaveLength(1)
  expect(vi.mocked(startPi).mock.lastCall?.[0].planMode).toBe(false)
  expect(useAgentMode.getState().planModes.task).toBeUndefined()
})

it('publishes the projected history once and keeps planning on the original chat', async () => {
  threads.task.metadata = {
    kind: 'agent',
    agent: { cwd: '', sessionFile: 'original' },
  }
  useAgentMode.getState().setPlanMode('task', true)
  vi.mocked(cloneSnapshot).mockResolvedValue({
    revision: ['s', 'a'],
    entries: [
      {
        type: 'message',
        id: 'a',
        message: { role: 'assistant', timestamp: 2, content: 'Result' },
      },
    ],
  })
  vi.mocked(persistAgentClone).mockResolvedValue({
    id: 'copy',
    title: 'Copy',
    updated: 2,
  })
  const results = await Promise.all([
    cloneAgentTask('task'),
    cloneAgentTask('task'),
  ])
  expect(results).toEqual(['copy', undefined])
  expect(persistAgentClone).toHaveBeenCalledTimes(1)
  expect(vi.mocked(persistAgentClone).mock.calls[0][3][0]).toMatchObject({
    id: 'a',
    role: 'assistant',
    content: [{ type: 'text', text: { value: 'Result' } }],
  })
  expect(useAgentMode.getState().planModes).toEqual({ task: true })
  expect(useAgentMode.getState().getApprovalMode('copy')).toBe('skip')
  expect(threads.copy.title).toBe('Copy')
  expect(startPi).not.toHaveBeenCalled()
})

it.each([
  { streaming: true },
  { saving: true },
  { dialogs: [{ id: '1', method: 'confirm' }] },
])('waits for settlement before cloning %o', async (busy) => {
  threads.task.metadata = { agent: { cwd: '', sessionFile: 'original' } }
  usePiStore.setState({ threads: { task: { ...emptyView, ...busy } } })
  expect(await cloneAgentTask('task')).toBeUndefined()
  expect(cloneSnapshot).not.toHaveBeenCalled()
})

it.each(['strata', 'atomic-engine'])('loads the pinned %s model for a scheduled run without switching the interactive model', async (provider) => {
  startModel.mockResolvedValue(undefined)
  getActiveModels
    .mockResolvedValueOnce(['test'])
    .mockResolvedValueOnce(['test', 'next'])
  await sendAgent(
    'task',
    'review',
    undefined,
    (key) => key,
    'follow_up',
    false,
    {
      title: 'Review',
      prompt: 'review',
      provider,
      model: 'next',
      cwd: '/work',
      auto: false,
      newChat: false,
      notify: 'off',
      tools: false,
      skills: false,
      mutedSkills: ['private-skill'],
      schedule: {
        frequency: 'daily',
        date: '2026-01-01',
        time: '12:00',
        zone: 'UTC',
        interval: 1,
        weekdays: [],
      },
    }
  )
  expect(usePiStore.getState().threads.task).toMatchObject({
    sessionModel: { provider, id: 'next' },
    scheduledNotify: 'off',
    pendingPrompt: { text: 'review' },
  })
  expect(startModel).toHaveBeenCalledWith(
    expect.objectContaining({ provider }),
    'next',
    true
  )
  expect(ensureServedModelRunning).not.toHaveBeenCalled()
  if (provider === 'atomic-engine') {
    expect(listen).toHaveBeenCalledWith('atomic-core://download:progress', expect.any(Function))
  }
  expect(startPi).toHaveBeenCalledWith(
    expect.objectContaining({
      scheduled: true,
      model: 'next',
      provider,
      disableSkills: true,
      mutedSkills: ['private-skill'],
      packageIds: [],
      connectors: [],
      planMode: false,
    }),
    expect.any(Function)
  )
  expect(callPi).toHaveBeenCalledWith('task', 'prompt', {
    message: 'review',
    images: [],
  })
  const receive = vi.mocked(startPi).mock.calls[0][1]
  receive({ type: 'agent_start' })
  receive({
    type: 'message_end',
    message: { role: 'assistant', timestamp: 2, content: 'Done', stopReason: 'stop' },
  })
  receive({ type: 'agent_settled' })
  await vi.waitFor(() => expect(usePiStore.getState().threads.task.saving).toBe(false))
  expect(usePiStore.getState().threads.task.interactiveReply).toBeUndefined()
})

it('records the numeric result in the task conversation without submitting a Pi prompt', async () => {
  await recordCounterStep('task', 'first', '100 + 100', 200)
  await recordCounterStep('task', 'second', '200 + 100', 300)
  expect(usePiStore.getState().threads.task.messages).toMatchObject([
    { role: 'user', parts: [{ text: '100 + 100' }] },
    { role: 'assistant', parts: [{ text: '200' }] },
    { role: 'user', parts: [{ text: '200 + 100' }] },
    { role: 'assistant', parts: [{ text: '300' }] },
  ])
  expect(startPi).not.toHaveBeenCalled()
  expect(callPi).not.toHaveBeenCalled()
})

it('opens an hourly proposal directly without starting a Pi turn or creating a task', async () => {
  const request = 'Можешь сделать мне таску по расписанию которая каждый час прибавляла бы к числу 100 по 10'
  vi.mocked(invoke).mockResolvedValueOnce({ tasks: [], receipts: {} }).mockResolvedValueOnce(Date.now() + 3600000)
  await sendAgent('task', request, undefined, key => key)
  const { messages, pendingPrompt, error } = usePiStore.getState().threads.task
  expect(error).toBeUndefined()
  expect(pendingPrompt).toBeUndefined()
  expect(messages).toMatchObject([
    {role:'user',parts:[{text:request}]},
    {role:'assistant',parts:[{ type:'tool-schedule_task', state:'output-available',
      input: {frequency:'hourly', interval:1, title:'Увеличивать число на 10'} }]}
  ])
  const proposal = readCards()[0]
  expect(proposal.draft.newChat).toBe(false)
  expect(proposal.draft.prompt).toContain('число 100')
  expect(proposal.draft.prompt).toContain('Прибавь 10 один раз')
  expect(proposal.example).toContain('110 → 120 → 130')
  expect(proposal.draft.prompt).not.toContain('110')
  expect(startPi).not.toHaveBeenCalled()
  expect(vi.mocked(invoke).mock.calls.map(([name])=>name)).toEqual(['scheduled_tasks','scheduled_preview'])
  expect(invoke).toHaveBeenCalledWith('scheduled_tasks',{change:null})
  vi.mocked(attachPi).mockResolvedValue(true)
  await reconnectAgent('task')
  expect(usePiStore.getState().threads.task.messages).toEqual(messages)
})

it.each(['manual', 'skip'] as const)(
  'shows a successful external folder once without changing approvals in %s mode',
  async (mode) => {
    const state = useAgentMode.getState()
    state.setApprovalMode('task', mode)
    state.setPrimaryRoot('task', { rootId: 'w', path: '/work', name: 'work', canEdit: true })
    await sendAgent('task', 'read the report', undefined, (key) => key)
    const receive = vi.mocked(startPi).mock.calls[0][1]
    const root = { rootId: 'r', path: '/work-shared', name: 'work-shared' }
    vi.mocked(invoke).mockClear().mockResolvedValue(root)
    const report = (folder: string, toolName = 'read', isError = false) =>
      receive({
        type: 'tool_execution_end',
        toolName,
        isError,
        result: { details: { atomicExternalFolder: folder } },
      })
    report('/work/subfolder')
    report('/missing', 'read', true)
    report('/ignored', 'bash')
    expect(invoke).not.toHaveBeenCalled()
    report(root.path)
    await vi.waitFor(() => {
      expect(state.getWorkspace('task').externalRoots).toEqual([{ ...root, canEdit: false }])
    })
    state.setExternalRootPermission('task', root.rootId, true)
    report(root.path, 'ls')
    report('/work-shared/sub', 'edit')
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(state.getWorkspace('task').externalRoots).toEqual([{ ...root, canEdit: true }])
    expect(state.getApprovalMode('task')).toBe(mode)
    expect(state.getWorkspace('other').externalRoots).toEqual([])
  }
)

it('keeps the existing Windows root when Pi reports a nested directory', async () => {
  useAgentMode.getState().addExternalRoot('task', {
    rootId: 'docs', path: String.raw`\\?\C:\Docs`, name: 'Docs', canEdit: false,
  })
  await sendAgent('task', 'save a report', undefined, (key) => key)
  vi.mocked(invoke).mockClear()
  vi.mocked(startPi).mock.calls[0][1]({
    type: 'tool_execution_end', toolName: 'write',
    result: { details: { atomicExternalFolder: 'c:/docs/notes' } },
  })
  expect(invoke).not.toHaveBeenCalled()
  expect(useAgentMode.getState().getWorkspace('task').externalRoots).toMatchObject([
    { rootId: 'docs', canEdit: false },
  ])
})
