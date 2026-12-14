import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { usePiStore, reconnectAgent, sendAgent } from '@/stores/pi-agent-store'
import { useAgentMode } from '@/hooks/useAgentMode'
import { startScheduler } from './runner'
import type { Change, Task } from './store'

const fixture = vi.hoisted(() => ({
  wake: () => {},
  busy: false,
  threads: {
    report: { id: 'report', metadata: { agent: { cwd: '/project' } } },
  },
}))

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ label: 'main' }),
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, handler: () => void) => {
    if (name === 'scheduled-tasks-ready') fixture.wake = handler
    return () => {}
  },
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@/hooks/useAppState', () => ({
  useAppState: { getState: () => ({}) },
}))
vi.mock('@/hooks/useThreads', () => ({
  useThreads: {
    getState: () => ({ threads: fixture.threads }),
    subscribe: () => () => {},
  },
}))
vi.mock('@/hooks/useAssistant', () => ({ useAssistant: {} }))
vi.mock('@/hooks/useThreadManagement', () => ({ useThreadManagementStore: {} }))
vi.mock('@/hooks/useServiceHub', () => ({
  getServiceHub: () => ({ diffusion: () => ({ isSupported: () => false }) }),
}))
vi.mock('@/hooks/useModelProvider', () => ({
  useModelProvider: {
    getState: () => ({
      getProviderByName: () => ({ models: [{ id: 'tiny' }] }),
    }),
  },
}))
vi.mock('@/lib/pi/integrations', () => ({
  piModelAvailable: (_: unknown, model: unknown) => !!model,
}))
vi.mock('@/lib/navigation', () => ({ isPageOnScreen: () => true }))
vi.mock('@/lib/notifications', () => ({ notifyUnlessWatching: vi.fn() }))
vi.mock('@/stores/thread-read-store', () => ({ useThreadReadStatus: {} }))
vi.mock('@/stores/chat-session-store', () => ({
  isAnyChatBusy: () => fixture.busy,
}))
vi.mock('@/utils/switchModel', () => ({ pendingModelSwitch: () => null }))
vi.mock('@/utils/registerRemoteProvider', () => ({
  isLocalProvider: () => true,
}))
vi.mock('@/utils/ensureRemoteProviderReady', () => ({
  ensureRemoteProviderReady: vi.fn(),
}))
vi.mock('@/stores/pi-agent-store', async () => {
  const { createStore } = await import('zustand/vanilla')
  return {
    usePiStore: createStore(() => ({ threads: {} })),
    sendAgent: vi.fn(),
    reconnectAgent: vi.fn(),
  }
})

let task: Task
let stop: () => void
const changes: Change[] = []
function view(streaming: boolean, waiting: boolean, saving = false) {
  usePiStore.setState({
    threads: {
      report: {
        streaming,
        saving,
        messages: [{ role: 'assistant' }],
        dialogs: waiting ? [{ awaitingInput: true }] : [],
      },
    },
  } as unknown as ReturnType<typeof usePiStore.getState>)
}
beforeEach(() => {
  vi.clearAllMocks()
  useAgentMode.getState().clearAll()
  usePiStore.setState({ threads: {} })
  fixture.busy = false
  changes.length = 0
  task = {
    id: 'job',
    revision: 1,
    threadId: 'report',
    next: null,
    paused: false,
    draft: {
      model: 'tiny',
      provider: 'mlx',
      title: 'Review',
      prompt: 'Summarize',
      schedule: {
        frequency: 'once',
        date: '2026-01-01',
        time: '12:00',
        zone: 'UTC',
        interval: 1,
        weekdays: [],
      },
      cwd: '/project',
      auto: true,
      newChat: false,
      notify: 'off',
      tools: false,
      skills: false,
    },
    runs: [{ id: 'slot', status: 'queued', manual: false, due: 1 }],
  }
  vi.mocked(invoke).mockImplementation(async (_, args) => {
    const { change } = args as { change: Change | null }
    if (change) changes.push(change)
    if (change?.kind === 'claim') task.runs[0].status = 'running'
    if (change?.kind === 'progress') task.runs[0].status = change.status
    return structuredClone({ tasks: [task], receipts: {} })
  })
})
afterEach(() => stop())

it('waits for Chat, claims once and keeps manual approval until the transcript is saved', async () => {
  fixture.busy = true
  useAgentMode.getState().setApprovalMode('report', 'manual')
  vi.mocked(sendAgent).mockImplementation(async () => view(true, true))
  stop = startScheduler()
  await vi.waitFor(() => expect(invoke).toHaveBeenCalled())
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(changes).toEqual([])
  fixture.busy = false
  fixture.wake()
  fixture.wake()
  await vi.waitFor(() => expect(task.runs[0].status).toBe('waiting'))
  expect(useAgentMode.getState().getApprovalMode('report')).toBe('manual')
  view(false, false, true)
  await Promise.resolve()
  expect(task.runs[0].status).toBe('waiting')
  view(false, false)
  await vi.waitFor(() => expect(task.runs[0].status).toBe('completed'))
  expect(
    changes.map((c) => (c.kind === 'progress' ? c.status : c.kind))
  ).toEqual(['claim', 'running', 'waiting', 'running', 'completed'])
  expect(sendAgent).toHaveBeenCalledTimes(1)
})

it('reattaches a claimed run after a window reload without prompting again', async () => {
  task.runs[0] = { ...task.runs[0], status: 'running', threadId: 'report' }
  vi.mocked(reconnectAgent).mockImplementation(async () => view(true, true))
  stop = startScheduler()
  await vi.waitFor(() => expect(task.runs[0].status).toBe('waiting'))
  view(false, false)
  await vi.waitFor(() => expect(task.runs[0].status).toBe('completed'))
  expect(sendAgent).not.toHaveBeenCalled()
})

it('fails a missing model without falling back to another provider', async () => {
  task.draft.model = 'removed'
  stop = startScheduler()
  await vi.waitFor(() => expect(task.runs[0].status).toBe('failed'))
  expect(sendAgent).not.toHaveBeenCalled()
})
