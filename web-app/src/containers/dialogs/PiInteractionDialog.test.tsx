import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useThreads } from '@/hooks/useThreads'
import { useAgentMode } from '@/hooks/useAgentMode'
import { type PiEvent } from '@/lib/pi/protocol'
import { notifyUnlessWatching } from '@/lib/notifications'
import { attachPi, callPi, replyPi } from '@/services/pi-agent/tauri'
import { PiQuestionCard } from '../PiQuestionCard'
import { dialogQuestions } from '@/lib/pi/questions'
import {
  answerPi,
  emptyView,
  reconnectAgent,
  usePiStore,
} from '@/stores/pi-agent-store'
import { PiInteractionDialog } from './PiInteractionDialog'

vi.mock('@/services/pi-agent/tauri', () => ({
  attachPi: vi.fn(),
  callPi: vi.fn(),
  replyPi: vi.fn(),
}))
vi.mock('@/lib/notifications', () => ({ notifyUnlessWatching: vi.fn() }))
vi.mock('@/hooks/useServiceHub', () => ({
  getServiceHub: () => ({
    messages: () => ({ fetchMessages: async () => [] }),
    threads: () => ({ updateThread: vi.fn() }),
  }),
}))

let receive: (event: PiEvent) => void
const approval = {
  type: 'extension_ui_request',
  id: 'request',
  method: 'select',
  title: JSON.stringify({
    type: 'atomic-approval',
    tool: 'write',
    input: { path: 'notes.txt' },
  }),
}
function Pending() {
  const dialog = usePiStore((s) => s.threads.task.dialogs[0])
  const group = dialog?.awaitingInput && dialogQuestions(dialog)
  if (group)
    return (
      <PiQuestionCard
        key={dialog.id}
        questions={group}
        submit={(rows) => answerPi('task', dialog, JSON.stringify(rows))}
      />
    )
  return dialog?.awaitingInput ? (
    <PiInteractionDialog key={dialog.id} threadId="task" request={dialog} />
  ) : null
}
beforeEach(async () => {
  vi.clearAllMocks()
  useAgentMode.getState().setApprovalMode('task', 'manual')
  usePiStore.setState({ threads: { task: emptyView } })
  vi.mocked(attachPi).mockImplementation(async (_, callback) => {
    receive = callback
    return true
  })
  vi.mocked(callPi).mockResolvedValue({ commands: [], entries: [] })
  await reconnectAgent('task')
})
it('asks once for a replayed request and sends a single approval', async () => {
  render(<Pending />)
  act(() => {
    receive(approval)
    receive(approval)
  })
  const dialog = await screen.findByRole('dialog')
  expect(dialog).toHaveTextContent('notes.txt')
  expect(notifyUnlessWatching).toHaveBeenCalledTimes(1)
  expect(replyPi).not.toHaveBeenCalled()
  const approve = screen.getByRole('button', { name: /approveOnce/i })
  fireEvent.click(approve)
  fireEvent.click(approve)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(replyPi).toHaveBeenCalledTimes(1)
  expect(replyPi).toHaveBeenCalledWith('task', 'request', { value: 'Allow' })
})
it('handles automatic approval without prompting or notifying', async () => {
  useAgentMode.getState().setApprovalMode('task', 'skip')
  render(<Pending />)
  await act(async () => receive(approval))
  expect(replyPi).toHaveBeenCalledWith('task', 'request', { value: 'Allow' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(notifyUnlessWatching).not.toHaveBeenCalled()
})
it('closes a stopped task’s pending request without surfacing a cancellation error', async () => {
  render(<Pending />)
  act(() => receive(approval))
  await screen.findByRole('dialog')
  const message = {
    role: 'assistant',
    timestamp: 42,
    content: 'Partial answer',
    stopReason: 'aborted',
    errorMessage: 'Request was aborted',
  }
  await act(async () => {
    receive({ type: 'message_end', message })
    receive({ type: 'agent_settled' })
  })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(usePiStore.getState().threads.task.error).toBeUndefined()
  act(() =>
    receive({
      type: 'message_end',
      message: {
        ...message,
        stopReason: 'error',
        errorMessage: 'Model unavailable',
      },
    })
  )
  expect(usePiStore.getState().threads.task.error).toBe('Model unavailable')
})
it('denies on dismissal, then returns edited text to the next request', async () => {
  render(<Pending />)
  act(() => {
    receive(approval)
    receive({
      type: 'extension_ui_request',
      id: 'edit',
      method: 'editor',
      title: 'Description',
      prefill: 'Draft',
    })
  })
  await screen.findByRole('dialog')
  fireEvent.keyDown(document, { key: 'Escape' })
  const field = await screen.findByRole('textbox', { name: 'Description' })
  expect(replyPi).toHaveBeenCalledWith('task', 'request', { value: 'Deny' })
  expect(field).toHaveValue('Draft')
  fireEvent.change(field, { target: { value: 'Finished' } })
  fireEvent.click(screen.getByRole('button', { name: /confirm/i }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(replyPi).toHaveBeenCalledWith('task', 'edit', { value: 'Finished' })
})

it('remembers an explicit site approval only for the same task and origin', async () => {
  const thread = { id: 'task', title: 'Review', updated: 0 }
  useThreads.setState({
    threads: { task: thread, other: { ...thread, id: 'other' } },
  })
  const request = (id: string, origin: string, path: string) => ({
    ...approval,
    id,
    title: JSON.stringify({
      type: 'atomic-approval',
      tool: 'bash',
      input: { command: 'curl ' + origin + path },
      scope: { kind: 'site', target: origin, key: origin },
    }),
  })
  render(<Pending />)
  act(() => receive(request('one', 'https://docs.example.com', '/a')))
  fireEvent.click(
    await screen.findByRole('button', { name: /allowSite.*docs.example.com/ })
  )
  await waitFor(() =>
    expect(useThreads.getState().threads.task.metadata?.piAllowed).toHaveLength(
      1
    )
  )
  act(() => receive(request('two', 'https://docs.example.com', '/b')))
  await waitFor(() =>
    expect(replyPi).toHaveBeenCalledWith('task', 'two', {
      value: 'Allow scope',
    })
  )
  act(() => receive(request('three', 'https://other.example.com', '/b')))
  expect(
    await screen.findByRole('button', { name: /allowSite.*other.example.com/ })
  ).toBeVisible()
  expect(
    useThreads.getState().threads.other.metadata?.piAllowed
  ).toBeUndefined()
})

const questions = [
  { question: 'Platform?', options: ['Browser', 'Terminal'] },
  { question: 'Formats?', options: ['PDF', 'CSV'], multiple: true },
  { question: 'Genre?', options: ['Puzzle', 'Arcade'] },
]
const group = {
  ...approval,
  method: 'input',
  title: 'atomic-chat-questions-v1',
  placeholder: JSON.stringify(questions),
}

it('stages and edits a group, handles replay, and submits all answers exactly once', async () => {
  useAgentMode.getState().setApprovalMode('task', 'skip')
  render(<Pending />)
  await act(async () => receive(group))
  expect(screen.getAllByRole('group')).toHaveLength(3)
  const submit = screen.getByRole('button', { name: /continue/i })
  expect(submit).toBeDisabled()
  fireEvent.click(screen.getByLabelText('Terminal'))
  const fields = screen.getAllByRole('textbox')
  fireEvent.change(fields[0], { target: { value: 'Desktop' } })
  expect(screen.getByLabelText('Terminal')).not.toBeChecked()
  fireEvent.click(screen.getByLabelText('Browser'))
  expect(fields[0]).toHaveValue('')
  fireEvent.click(screen.getByLabelText('PDF'))
  fireEvent.click(screen.getByLabelText('CSV'))
  fireEvent.click(screen.getByLabelText('PDF'))
  fireEvent.change(fields[1], { target: { value: 'JSON' } })
  await act(async () => receive(group))
  expect(replyPi).not.toHaveBeenCalled()
  fireEvent.click(submit)
  fireEvent.click(submit)
  await waitFor(() => expect(screen.queryByRole('form')).toBeNull())
  expect(replyPi).toHaveBeenCalledTimes(1)
  expect(
    JSON.parse(vi.mocked(replyPi).mock.calls[0][2].value as string)
  ).toEqual([
    { question: 'Platform?', status: 'answered', answers: ['Browser'] },
    { question: 'Formats?', status: 'answered', answers: ['CSV', 'JSON'] },
    { question: 'Genre?', status: 'skipped', answers: [] },
  ])
})

it('replays a pending group on return and distinguishes skipping from stopping', async () => {
  const first = render(<Pending />)
  await act(async () => receive(group))
  first.unmount()
  render(<Pending />)
  fireEvent.click(screen.getByRole('button', { name: /skipQuestions/ }))
  await waitFor(() => expect(screen.queryByRole('form')).toBeNull())
  expect(
    JSON.parse(vi.mocked(replyPi).mock.calls[0][2].value as string)
  ).toEqual(
    questions.map((q) => ({
      question: q.question,
      status: 'skipped',
      answers: [],
    }))
  )
  await act(async () => receive({ ...group, id: 'second' }))
  expect(screen.getByRole('form')).toBeInTheDocument()
  await act(async () => receive({ type: 'agent_settled' }))
  expect(screen.queryByRole('form')).toBeNull()
  expect(replyPi).toHaveBeenCalledTimes(1)
})
