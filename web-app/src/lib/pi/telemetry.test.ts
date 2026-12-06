import { expect, it, vi } from 'vitest'
import { queuedCapture } from '@/lib/telemetry-queue'
import { capturePiMessage, observePiEvent } from './telemetry'

vi.mock('@/lib/telemetry-queue', () => ({ queuedCapture: vi.fn() }))

it('counts two submissions and one execution across a tool round and a retry', () => {
  vi.mocked(queuedCapture).mockClear()
  const id = 'task'
  const model = { id: 'm', provider: 'llamacpp' }
  const message = { role: 'assistant', timestamp: 1, content: 'private reply' }
  capturePiMessage(id, 'prompt', 'private prompt', 1)
  observePiEvent(id, { type: 'agent_start' }, model)
  capturePiMessage(id, 'steer', 'private clarification', 0)
  observePiEvent(id, {
    type: 'message_end',
    message: { ...message, stopReason: 'toolUse', usage: { totalTokens: 7 } },
  })
  observePiEvent(id, {
    type: 'tool_execution_end',
    toolName: 'private-tool',
    isError: true,
    args: 'private path',
  })
  observePiEvent(id, {
    type: 'message_end',
    message: { ...message, stopReason: 'error', errorMessage: 'private error' },
  })
  observePiEvent(id, { type: 'auto_retry_start' })
  observePiEvent(id, { type: 'agent_start' }, model)
  observePiEvent(id, {
    type: 'message_end',
    message: { ...message, stopReason: 'stop', usage: { totalTokens: 11 } },
  })
  observePiEvent(id, { type: 'agent_settled' })
  observePiEvent(id, { type: 'agent_settled' })
  observePiEvent(id, { type: 'exit' })
  const calls = vi.mocked(queuedCapture).mock.calls
  expect(calls.map(([name]) => name)).toEqual([
    'atomic_agent_message_sent',
    'chat_request_sent',
    'atomic_agent_message_sent',
    'chat_response_received',
  ])
  expect(calls[3][1]).toMatchObject({
    source: 'agent',
    engine: 'agent-ipc',
    is_agent_mode: true,
    outcome: 'success',
    turn_id: calls[1][1].turn_id,
    attempt_id: calls[1][1].attempt_id,
    tokens_total: 18,
    tool_names: ['other'],
    tool_error_count: 1,
    auto_retry_count: 1,
  })
  expect(JSON.stringify(calls)).not.toContain('private')
})

it.each([
  ['error', 'agent_settled', 'error'],
  ['aborted', 'agent_settled', 'aborted'],
  ['length', 'agent_settled', 'truncated_stopped'],
  ['toolUse', 'agent_settled', 'unobserved'],
  ['toolUse', 'exit', 'error'],
])('classifies %s followed by %s as %s', (stopReason, terminal, outcome) => {
  vi.mocked(queuedCapture).mockClear()
  observePiEvent('task', { type: 'agent_start' })
  observePiEvent('task', {
    type: 'message_end',
    message: { role: 'assistant', timestamp: 1, content: '', stopReason },
  })
  observePiEvent('task', { type: terminal })
  expect(queuedCapture).toHaveBeenLastCalledWith(
    'chat_response_received',
    expect.objectContaining({ outcome })
  )
})
