import { usePackageSelection } from '@/stores/pi-packages'
import { StrictMode } from 'react'
import { queuedCapture } from '@/lib/telemetry-queue'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { TaskWorkspacePicker } from '../TaskWorkspacePicker'
import { TaskComposer } from '../TaskComposer'
import { useAgentMode } from '@/hooks/useAgentMode'
import { usePrompt } from '@/hooks/usePrompt'
import {
  startProjectChat,
  startNewChat,
  useChatMode,
  taskDraftKey,
} from '@/lib/pi/navigation'
import { useInitialMessage } from '@/hooks/useInitialMessage'
import type { SecureEnvironment } from '@/services/chat-exec/types'

const { navigate, dialog, create, persist, policy } = vi.hoisted(() => ({
  navigate: vi.fn(),
  dialog: vi.fn(),
  create: vi.fn(),
  persist: vi.fn(),
  policy: vi.fn<() => SecureEnvironment | undefined>(),
}))
vi.mock('@/lib/telemetry-queue', () => ({ queuedCapture: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }))
vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => ({ dialog: () => ({ open: dialog }) }),
}))
vi.mock('@/hooks/useTools', () => ({ useTools: () => undefined }))
vi.mock('@/hooks/useSecureEnvironments', () => ({
  useComposerSecureEnvironment: policy,
}))
vi.mock('@/utils/servedModel', () => ({
  servedModel: () => ({ model: 'model', provider: 'strata' }),
}))
vi.mock('@/hooks/useModelProvider', () => ({
  useModelProvider: { getState: () => ({}) },
}))
vi.mock('@/hooks/useThreads', () => ({
  useThreads: {
    getState: () => ({ createThread: create, awaitThreadPersistence: persist }),
  },
}))
vi.mock('@/hooks/useAssistant', () => ({
  useAssistant: {
    getState: () => ({
      assistants: [
        { id: 'default', instructions: 'Help' },
        { id: 'helper', instructions: 'Proofread' },
      ],
      defaultAssistantId: 'default',
      setPendingAssistant: vi.fn(),
    }),
  },
}))
vi.mock('@/services/agent/tauri', () => ({
  resolveAgentWorkspaceRoot: async (path = '/app/data/agent-workspace') => ({
    rootId: 'root',
    path,
    name: 'repo',
    canEdit: true,
  }),
}))
vi.mock('@/containers/ChatInput', () => ({
  default: ({
    onSubmit,
    composerKey,
  }: {
    onSubmit: (text: string) => void
    composerKey: string
  }) => (
    <button onClick={() => onSubmit('Review this project')}>
      {composerKey}
    </button>
  ),
}))

const project = {
  id: 'shared',
  name: 'Shared project',
  updated_at: 42,
  assistantId: 'helper',
}
beforeEach(() => {
  vi.clearAllMocks()
  useChatMode.getState().select('agent')
  useAgentMode.setState({ defaultApprovalMode: undefined })
  useAgentMode.getState().clearAll()
  usePrompt.getState().setDraft('pi-agent-project:shared', '')
  create.mockResolvedValue({ id: 'task' })
  persist.mockResolvedValue(undefined)
  dialog.mockResolvedValue('/repo')
  policy.mockReturnValue(undefined)
})

describe('creating a task', () => {
  it('counts each displayed agent surface once across Strict Mode and rerenders', () => {
    const { rerender } = render(
      <StrictMode>
        <TaskComposer />
      </StrictMode>
    )
    rerender(
      <StrictMode>
        <TaskComposer />
      </StrictMode>
    )
    rerender(
      <StrictMode>
        <TaskComposer project={project} />
      </StrictMode>
    )
    expect(vi.mocked(queuedCapture).mock.calls).toEqual([
      [
        'atomic_agent_screen_viewed',
        { agent_surface: 'home', is_agent_mode: true },
      ],
      [
        'atomic_agent_screen_viewed',
        { agent_surface: 'project', is_agent_mode: true },
      ],
    ])
  })

  it('persists the chat project and its assistant before opening the task', async () => {
    let saved!: () => void
    persist.mockReturnValue(
      new Promise<void>((resolve) => {
        saved = resolve
      })
    )
    render(<TaskComposer project={project} />)
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(persist).toHaveBeenCalledWith('task'))
    expect(navigate).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent(
      'chat:activity.working'
    )
    expect(screen.getByRole('status')).not.toHaveClass('sr-only')
    expect(create).toHaveBeenCalledWith(
      { id: 'model', provider: 'strata' },
      'Review this project',
      { id: 'helper', instructions: 'Proofread' },
      { id: 'shared', name: 'Shared project', updated_at: 42 },
      false,
      { kind: 'agent', agent: { cwd: '/app/data/agent-workspace' } }
    )
    saved()
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({
        to: '/agent/$threadId',
        params: { threadId: 'task' },
      })
    )
    expect(useAgentMode.getState().getApprovalMode('task')).toBe('skip')
    expect(useInitialMessage.getState().consume('task')?.text).toBe(
      'Review this project'
    )
  })

  it('starts fresh home and project chats outside Plan with the remembered permissions', async () => {
    const modes = useAgentMode.getState()
    modes.setPlanMode('existing', true)
    modes.setPlanMode(taskDraftKey(), true)
    modes.setPlanMode(taskDraftKey(project.id), true)
    modes.chooseApprovalMode('existing', 'manual')

    expect(startNewChat()).toBe('/agent')
    expect(useAgentMode.getState().planModes).toEqual({
      existing: true,
      [taskDraftKey(project.id)]: true,
    })
    startProjectChat(project.id, 'agent')
    expect(useAgentMode.getState().planModes).toEqual({ existing: true })
    render(<TaskComposer project={project} />)
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(modes.getApprovalMode('task')).toBe('manual')
    expect(useAgentMode.getState().planModes).toEqual({ existing: true })
  })

  it('hands the draft package selection to the new task before navigation', async () => {
    const draft = taskDraftKey(project.id)
    usePackageSelection.setState({ byChat: { other: ['other-package'] } })
    usePackageSelection.getState().setPackage(draft, 'reviewer', true)
    render(<TaskComposer project={project} />)
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(usePackageSelection.getState().byChat).toEqual({
      task: ['reviewer'],
      other: ['other-package'],
    })
  })

  it('moves planning from a project draft to its first turn only', async () => {
    const draft = taskDraftKey(project.id)
    useAgentMode.getState().setPlanMode(draft, true)
    render(<TaskComposer project={project} />)
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(useAgentMode.getState().planModes).toEqual({ task: true })
    await useAgentMode.persist.rehydrate()
    expect(useAgentMode.getState().planModes).toEqual({ task: true })
  })

  it('can choose and reset the project folder from Files before starting a task', async () => {
    render(
      <>
        <TaskWorkspacePicker projectId={project.id} />
        <TaskComposer project={project} />
      </>
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'chat:agentWorkspace.choose' })
    )
    const custom = await screen.findByRole('button', {
      name: 'chat:agentWorkspace.change',
    })
    expect(custom).toHaveAttribute('title', 'chat:agentWorkspace.change')
    dialog.mockResolvedValueOnce(null)
    fireEvent.click(custom)
    await waitFor(() => expect(dialog).toHaveBeenCalledTimes(2))
    expect(
      useAgentMode.getState().getWorkingDir('pi-agent-project:shared')
    ).toBe('/repo')
    fireEvent.click(
      screen.getByRole('button', { name: 'chat:agentWorkspace.clearSelection' })
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'pi-agent-project:shared' })
    )
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(create.mock.calls[0][5].agent.cwd).toBe('/app/data/agent-workspace')
    expect(dialog).toHaveBeenCalledTimes(2)
  })

  it('uses the workspace chosen in Files without opening the picker again', async () => {
    render(
      <>
        <TaskWorkspacePicker />
        <TaskComposer />
      </>
    )
    const [picker, submit] = screen.getAllByRole('button')
    fireEvent.click(picker)
    await screen.findByRole('button', { name: 'chat:agentWorkspace.change' })
    fireEvent.click(submit)
    await waitFor(() => expect(persist).toHaveBeenCalledWith('task'))
    expect(dialog).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][5].agent.cwd).toBe('/repo')
  })

  it('starts the next standalone session in its own default workspace', async () => {
    create
      .mockResolvedValueOnce({ id: 'first' })
      .mockResolvedValueOnce({ id: 'second' })
    const modes = useAgentMode.getState()
    modes.setWorkingDir(taskDraftKey(), '/personal')
    modes.setWorkingDir(taskDraftKey(project.id), '/project')
    render(<TaskComposer />)
    const send = screen.getByRole('button')
    fireEvent.click(send)
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1))
    expect(create.mock.calls[0][5].agent).toEqual({ cwd: '/personal' })

    expect(startNewChat()).toBe('/agent')
    fireEvent.click(send)
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(2))
    expect(create.mock.calls[1][5].agent).toEqual({ cwd: '' })
    expect(modes.getWorkingDir('first')).toBe('/personal')
    expect(modes.getWorkingDir(taskDraftKey(project.id))).toBe('/project')
    expect(dialog).not.toHaveBeenCalled()
  })

  it('remembers a selected workspace only for tasks in that project', async () => {
    useAgentMode.getState().setWorkingDir(taskDraftKey(project.id), '/repo')
    const { rerender } = render(<TaskComposer project={project} />)
    const send = screen.getByRole('button')
    for (const count of [1, 2]) {
      fireEvent.click(send)
      await waitFor(() => expect(navigate).toHaveBeenCalledTimes(count))
      expect(create.mock.calls[count - 1][5].agent).toEqual({ cwd: '/repo' })
    }
    rerender(<TaskComposer project={{ ...project, id: 'other' }} />)
    fireEvent.click(send)
    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(3))
    expect(create.mock.calls[2][5].agent).toEqual({
      cwd: '/app/data/agent-workspace',
    })
    expect(dialog).not.toHaveBeenCalled()
  })

  it('uses the native scratch folder in a secure project with no shared folder', async () => {
    policy.mockReturnValue({
      folders: [],
      network: false,
      allowedMcpServers: [],
    })
    render(<TaskComposer project={project} />)
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(dialog).not.toHaveBeenCalled()
    expect(create.mock.calls[0][5]).toEqual({
      kind: 'agent',
      agent: { cwd: '' },
    })
  })

  it('binds the draft assistant when starting a standalone task', async () => {
    render(<TaskComposer />)
    fireEvent.click(screen.getByRole('button', { name: 'pi-agent-home' }))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(create.mock.calls[0].slice(2, 4)).toEqual([
      { id: 'default', instructions: 'Help' },
      undefined,
    ])
  })
})
