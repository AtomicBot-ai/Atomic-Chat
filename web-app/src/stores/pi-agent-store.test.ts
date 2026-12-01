import { beforeEach, expect, it, vi } from 'vitest'
import { usePrompt } from '@/hooks/usePrompt'
import { agentAction, emptyView, sendAgent, usePiStore } from './pi-agent-store'
import { callPi, startPi } from '@/services/pi-agent/tauri'
import { ensureServedModelRunning } from '@/utils/servedModel'

vi.mock('@/services/pi-agent/tauri', () => ({
  callPi: vi.fn(),
  startPi: vi.fn(),
  strataSessionWindow: async () => 65536,
}))
vi.mock('@/hooks/useThreads', () => ({
  useThreads: {
    getState: () => ({
      threads: { task: { metadata: { agent: { cwd: '/work' } } } },
      awaitThreadPersistence: async () => {},
      updateThread: vi.fn(),
    }),
  },
}))
vi.mock('@/utils/servedModel', () => ({
  servedModel: () => ({ provider: 'strata', model: 'test' }),
  ensureServedModelRunning: vi.fn(),
}))
vi.mock('@/hooks/useModelProvider', () => ({
  useModelProvider: {
    getState: () => ({
      getProviderByName: () => ({ models: [{ id: 'test' }] }),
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
  getSamplingParamsForThread: () => ({}),
}))
vi.mock('@/hooks/useAppState', () => ({
  useAppState: { getState: () => ({ serverStatus: 'running' }) },
}))
vi.mock('@/lib/model-sampling', () => ({ modelSamplingParams: () => ({}) }))

beforeEach(() => {
  vi.resetAllMocks()
  usePiStore.setState({ threads: { task: emptyView } })
  usePrompt.getState().clearDraft('task')
  vi.mocked(startPi).mockResolvedValue({
    sessionFile: 'session',
    model: 'test',
  })
  vi.mocked(callPi).mockResolvedValue({ commands: [], thinkingLevel: 'off' })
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
