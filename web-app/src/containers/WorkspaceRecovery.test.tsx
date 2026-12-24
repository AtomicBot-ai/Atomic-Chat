import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useThreads } from '@/hooks/useThreads'
import { usePiStore } from '@/stores/pi-agent-store'
import { resolveAgentWorkspaceRoot } from '@/services/agent/tauri'
import { seedServiceHub } from '@/test/service-hub'
import { withTranslations } from '@/test/layout'
import { WorkspaceRecovery } from './WorkspaceRecovery'

vi.mock('@/services/agent/tauri', () => ({
  resolveAgentWorkspaceRoot: vi.fn(),
}))
vi.mock('@/stores/pi-agent-store', () => ({
  emptyView: {},
  cloneBusy: (view: { streaming?: boolean }) => Boolean(view.streaming),
  usePiStore: { getState: vi.fn() },
}))

const pick = vi.fn()
const updateThread = vi.fn()
const root = { rootId: 'new', name: 'new', path: '/new' }
const agent = { cwd: '/old', sessionFile: 'saved' }

beforeEach(() => {
  vi.clearAllMocks()
  useAgentMode.getState().clearAll()
  useThreads.setState({
    currentThreadId: 'task',
    threads: {
      task: { id: 'task', metadata: { agent, piAllowed: ['old'] } } as Thread,
    },
    updateThread,
  })
  vi.mocked(usePiStore.getState).mockReturnValue({ threads: {} } as ReturnType<
    typeof usePiStore.getState
  >)
  seedServiceHub({ dialog: { open: pick, save: vi.fn() } })
  pick.mockResolvedValue(root.path)
  vi.mocked(resolveAgentWorkspaceRoot).mockResolvedValue(root)
})

async function choose() {
  await act(async () =>
    fireEvent.click(screen.getByRole('button', { name: 'Choose a folder' }))
  )
}

it('updates the task and viewer together without reusing approvals from a replaced folder', async () => {
  render(
    withTranslations(<WorkspaceRecovery threadId="task" disabled={false} />)
  )
  await choose()
  expect(updateThread).toHaveBeenCalledWith('task', {
    metadata: { agent: { ...agent, cwd: '/new' }, piAllowed: [] },
  })
  expect(useAgentMode.getState().getWorkingDir('task')).toBe('/new')
})

it.each(['cancel', 'navigate', 'busy', 'failure'])(
  'ignores a stale or unsuccessful picker result (%s)',
  async (reason) => {
    render(
      withTranslations(<WorkspaceRecovery threadId="task" disabled={false} />)
    )
    pick.mockImplementationOnce(async () => {
      if (reason === 'cancel') return null
      if (reason === 'navigate')
        useThreads.setState({ currentThreadId: 'other' })
      if (reason === 'failure') throw new Error('unavailable')
      if (reason === 'busy')
        vi.mocked(usePiStore.getState).mockReturnValue({
          threads: { task: { streaming: true } },
        } as ReturnType<typeof usePiStore.getState>)
      return root.path
    })
    await choose()
    if (reason === 'failure') expect(screen.getByRole('alert')).toBeVisible()
    expect(updateThread).not.toHaveBeenCalled()
    expect(useAgentMode.getState().getWorkingDir('task')).toBeUndefined()
  }
)

it('only retries the configured folder when the project controls access', () => {
  const retry = vi.fn()
  render(
    withTranslations(
      <WorkspaceRecovery threadId="task" disabled={false} retry={retry} />
    )
  )
  expect(
    screen.queryByRole('button', { name: 'Choose a folder' })
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(retry).toHaveBeenCalledOnce()
  expect(pick).not.toHaveBeenCalled()
})
