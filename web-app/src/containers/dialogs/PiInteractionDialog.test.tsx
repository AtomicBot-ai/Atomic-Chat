import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useThreads } from '@/hooks/useThreads'
import { useAgentMode } from '@/hooks/useAgentMode'
import { type PiEvent } from '@/lib/pi/protocol'
import {
  savedAgentInput,
  isInputWaiting,
  setAgentInputStatus,
} from '@/stores/agent-input-status'
import { dismissWrittenQuestion } from '@/stores/pi-agent-store'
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
  setAgentInputStatus('task')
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
it('auto-approves successive tool calls in a new task without prompting or notifying', async () => {
  const modes = useAgentMode.getState()
  modes.setApprovalMode('task', modes.getDraftApprovalMode('pi-agent-home'))
  render(<Pending />)
  for (const id of ['first', 'second']) {
    await act(async () => receive({ ...approval, id }))
    expect(replyPi).toHaveBeenCalledWith('task', id, { value: 'Allow' })
  }
  expect(replyPi).toHaveBeenCalledTimes(2)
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
  expect(isInputWaiting(savedAgentInput('task'))).toBe(true)
  expect(screen.getAllByRole('group')).toHaveLength(1)
  expect(screen.getByRole('button', { name: /back/i })).toBeDisabled()
  expect(screen.queryByLabelText('PDF')).toBeNull()
  const submit = screen.getByRole('button', { name: /continue/i })
  expect(submit).toBeEnabled()
  fireEvent.click(screen.getByLabelText('Terminal'))
  const field = screen.getByRole('textbox')
  fireEvent.change(field, { target: { value: 'Desktop' } })
  expect(screen.getByLabelText('Terminal')).not.toBeChecked()
  fireEvent.click(screen.getByLabelText('Browser'))
  expect(field).toHaveValue('')
  fireEvent.click(submit)
  fireEvent.click(screen.getByRole('button', { name: /back/i }))
  expect(screen.getByLabelText('Browser')).toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: /next/i }))
  fireEvent.click(screen.getByLabelText('PDF'))
  fireEvent.click(screen.getByLabelText('CSV'))
  fireEvent.click(screen.getByLabelText('PDF'))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'JSON' } })
  await act(async () => receive(group))
  expect(replyPi).not.toHaveBeenCalled()
  fireEvent.click(submit)
  expect(screen.getByRole('status')).toHaveTextContent('3 / 3')
  expect(screen.getByRole('button', { name: /next/i })).toBeDisabled()
  fireEvent.click(submit)
  fireEvent.click(submit)
  await waitFor(() => expect(screen.queryByRole('form')).toBeNull())
  expect(isInputWaiting(savedAgentInput('task'))).toBe(false)
  expect(notifyUnlessWatching).toHaveBeenCalledTimes(1)
  expect(replyPi).toHaveBeenCalledTimes(1)
  expect(
    JSON.parse(vi.mocked(replyPi).mock.calls[0][2].value as string)
  ).toEqual([
    { question: 'Platform?', status: 'answered', answers: ['Browser'] },
    { question: 'Formats?', status: 'answered', answers: ['CSV', 'JSON'] },
    { question: 'Genre?', status: 'skipped', answers: [] },
  ])
})

it('pages with horizontal swipes while allowing vertical scrolling and text editing', async () => {
  render(<Pending />)
  await act(async () => receive(group))
  function swipe(target: HTMLElement, x: number, y: number) {
    fireEvent.touchStart(target, { touches: [{ clientX: 100, clientY: 100 }] })
    fireEvent.touchEnd(target, { changedTouches: [{ clientX: x, clientY: y }] })
  }
  swipe(screen.getByRole('group'), 95, 10)
  swipe(screen.getByRole('textbox'), 15, 100)
  expect(screen.getByRole('status')).toHaveTextContent('1 / 3')
  swipe(screen.getByRole('group'), 15, 105)
  expect(screen.getByRole('status')).toHaveTextContent('2 / 3')
  swipe(screen.getByRole('group'), 190, 98)
  expect(screen.getByRole('status')).toHaveTextContent('1 / 3')
  expect(replyPi).not.toHaveBeenCalled()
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

it('announces a written questionnaire once on settlement and clears it on dismissal', () => {
  const message = {
    role: 'assistant',
    timestamp: 42,
    stopReason: 'stop',
    content: 'Please choose:\n1. Which platform? (Browser, Desktop)',
  }
  receive({ type: 'agent_start' })
  receive({ type: 'message_end', message })
  expect(isInputWaiting(savedAgentInput('task'))).toBe(false)
  receive({ type: 'agent_settled' })
  receive({ type: 'agent_settled' })
  expect(isInputWaiting(savedAgentInput('task'))).toBe(true)
  expect(notifyUnlessWatching).toHaveBeenCalledTimes(1)
  dismissWrittenQuestion('task')
  expect(usePiStore.getState().threads.task.writtenQuestion).toBeUndefined()
  expect(isInputWaiting(savedAgentInput('task'))).toBe(false)
})

it('presents written scheduling choices after reasoning and preserves the original message', () => {
  const text =
    'Мне нужно уточнить детали:\n1. **Что прибавлять?** (например, один, два?)\n- Когда начать?'
  receive({ type: 'agent_start' })
  receive({
    type: 'message_end',
    message: {
      role: 'assistant',
      timestamp: 45,
      stopReason: 'stop',
      content: [
        { type: 'thinking', thinking: 'Check the schedule.' },
        { type: 'text', text },
      ],
    },
  })
  expect(usePiStore.getState().threads.task.writtenQuestion).toBeUndefined()
  receive({ type: 'agent_settled' })
  const view = usePiStore.getState().threads.task
  expect(view.writtenQuestion?.message.parts).toEqual([
    { type: 'reasoning', text: 'Check the schedule.' },
    { type: 'text', text: 'Мне нужно уточнить детали:\n- Когда начать?' },
  ])
  expect(savedAgentInput('task')).toMatchObject({
    kind: 'questions',
    writtenAt: 45,
    questions: [{ question: 'Что прибавлять?', options: ['один', 'два'] }],
  })
  expect(view.messages.at(-1)?.parts.at(-1)).toEqual({ type: 'text', text })
})

it('restores unanswered choices after a cold restart and keeps a dismissed card closed', async () => {
  await act(async () => receive(group))
  usePiStore.setState({ threads: {} })
  vi.mocked(attachPi).mockResolvedValue(false)
  await reconnectAgent('task')
  expect(
    usePiStore.getState().threads.task.recoveredQuestion?.questions
  ).toEqual(questions)
  expect(usePiStore.getState().threads.task.dialogs).toEqual([])
  dismissWrittenQuestion('task')
  usePiStore.setState({ threads: {} })
  await reconnectAgent('task')
  expect(usePiStore.getState().threads.task.recoveredQuestion).toBeUndefined()
  expect(isInputWaiting(savedAgentInput('task'))).toBe(false)
})

it('reattaches a live request after a reload without notifying twice', async () => {
  await act(async () => receive(group))
  usePiStore.setState({ threads: {} })
  vi.mocked(attachPi).mockImplementation(async (_, callback) => {
    callback(group)
    return true
  })
  await reconnectAgent('task')
  const view = usePiStore.getState().threads.task
  expect(view.dialogs[0]?.awaitingInput).toBe(true)
  expect(view.recoveredQuestion).toBeUndefined()
  expect(notifyUnlessWatching).toHaveBeenCalledTimes(1)
  await answerPi('task', view.dialogs[0])
  expect(isInputWaiting(savedAgentInput('task'))).toBe(false)
})

it('recovers written choices if the app closed before history was flushed', async () => {
  const message = {
    role: 'assistant',
    timestamp: 42,
    stopReason: 'stop',
    content: 'Please choose.\nWhich platform? (Browser, Desktop)',
  }
  receive({ type: 'agent_start' })
  receive({ type: 'message_end', message })
  receive({ type: 'agent_settled' })
  usePiStore.setState({ threads: {} })
  vi.mocked(attachPi).mockResolvedValue(false)
  await reconnectAgent('task')
  expect(
    usePiStore.getState().threads.task.recoveredQuestion?.questions
  ).toEqual([{ question: 'Which platform?', options: ['Browser', 'Desktop'] }])
  dismissWrittenQuestion('task')
  expect(savedAgentInput('task')).toEqual({ kind: 'dismissed', at: 42 })
})
