import { describe, expect, it } from 'vitest'
import {
  convertThreadMessageToUIMessage,
  extractContentPartsFromUIMessage,
} from '@/lib/messages'
import { MessageStatus, type ThreadMessage } from '@janhq/core'
import {
  groupPiSteps,
  historyFromEntries,
  messageToUi,
  planMetadata,
  proposedPlan,
  reducePiEvent,
  type PiEvent,
} from './protocol'
import { filterSidebarHistoryThreads } from '@/lib/sidebar-thread-mode'
import {
  currentModeHome,
  projectDestination,
  threadRoute,
  useChatMode,
} from './navigation'
import { reconcileQueue } from './queue'
import { presentTool } from '@/lib/tools/registry'

describe('pi RPC transcripts', () => {
  it('keeps the original skill invocation and attachment when Pi expands queued text', () => {
    const item = {
      id: 'one',
      delivery: 'steer' as const,
      text: '/review',
      acknowledged: false,
    }
    const queue = reconcileQueue([item], ['expanded skill instructions'], [])
    expect(queue).toMatchObject([
      { id: 'one', text: '/review', acknowledged: true },
    ])
    expect(reconcileQueue(queue, [], [])).toEqual([])
  })
  const call = {
    type: 'toolCall',
    id: 'one',
    name: 'bash',
    arguments: { command: 'echo ok' },
  }
  const message = {
    role: 'assistant',
    timestamp: 42,
    content: [{ type: 'thinking', thinking: 'Consider' }, call],
  }
  it('folds consecutive tool rounds together and keeps intermediate replies and user turns', () => {
    const entry = (
      id: string,
      role: string,
      content: typeof message.content | string
    ) => messageToUi({ role, timestamp: 1, content }, id)!
    const steps = [
      entry('u', 'user', 'Check the folder'),
      entry('a', 'assistant', message.content),
      entry('b', 'assistant', message.content),
      entry('c', 'assistant', 'First result'),
      entry('d', 'assistant', 'Final answer'),
      entry('u2', 'user', 'Another question'),
    ]
    const groups = groupPiSteps(steps)
    expect(groups.map((m) => m.id)).toEqual(['u', 'a', 'd', 'u2'])
    expect(groups[1].parts).toEqual(steps.slice(1, 4).flatMap((m) => m.parts))
    expect(steps[1].parts).toHaveLength(2)
  })
  it('keeps a model comment between two tools in transcript order', () => {
    const first = messageToUi({ ...message, content: [call] }, 'first')!
    const second = messageToUi(
      {
        ...message,
        content: [
          { type: 'text', text: 'I found the config.' },
          { ...call, id: 'two' },
        ],
      },
      'second'
    )!
    const groups = groupPiSteps([first, second])
    expect(groups.map((m) => m.parts.map((p) => p.type))).toEqual([
      ['tool-bash', 'text'],
      ['tool-bash'],
    ])
  })
  it('displays the skill invocation while retaining the arguments and attachments', () => {
    const content = [
      {
        type: 'text',
        text: '<skill name="records" location="/data/skills/records/SKILL.md">\nReferences are relative to /data/skills/records.\n\nLong skill body\n</skill>\n\nLook up 42',
      },
      { type: 'image', data: 'AA==', mimeType: 'image/png' },
    ]
    expect(
      messageToUi({ role: 'user', timestamp: 1, content }, 'user')?.parts
    ).toMatchObject([
      { type: 'text', text: '/records Look up 42' },
      { type: 'file' },
    ])
  })
  it('streams indexed deltas, command output and denials', () => {
    let messages = reducePiEvent([], {
      type: 'message_start',
      message: { ...message, content: [] },
    })
    for (const [type, delta] of [
      ['thinking_start', ''],
      ['thinking_delta', 'Con'],
      ['thinking_delta', 'sider'],
    ]) {
      messages = reducePiEvent(messages, {
        type: 'message_update',
        assistantMessageEvent: { type, contentIndex: 0, delta },
      })
    }
    expect(messages[0].parts[0]).toMatchObject({
      type: 'reasoning',
      text: 'Consider',
    })
    messages = reducePiEvent(messages, {
      type: 'message_update',
      assistantMessageEvent: {
        type: 'toolcall_end',
        contentIndex: 1,
        toolCall: call,
      },
    })
    const result = { content: [{ type: 'text', text: 'working' }] }
    const update: PiEvent = {
      type: 'tool_execution_update',
      toolCallId: 'one',
      partialResult: result,
    }
    expect(reducePiEvent(messages, update)[0].parts[1]).toMatchObject({
      state: 'input-available',
      output: 'working',
    })
    const failed = reducePiEvent(messages, {
      type: 'tool_execution_end',
      toolCallId: 'one',
      result,
      isError: true,
    })
    expect(failed[0].parts[1]).toMatchObject({
      state: 'output-error',
      errorText: 'working',
    })
    expect(messages[0].parts[1]).not.toHaveProperty('errorText')
  })
  it('shows tool activity from the first block and matches execution updates by call ID', () => {
    let messages = reducePiEvent([], {
      type: 'message_start',
      message: { ...message, content: [] },
    })
    messages = reducePiEvent(messages, {
      type: 'message_update',
      assistantMessageEvent: {
        type: 'toolcall_start',
        contentIndex: 0,
        id: 'read-1',
        toolName: 'read',
      },
    })
    expect(messages[0].parts[0]).toMatchObject({
      state: 'input-streaming',
      toolCallId: 'read-1',
    })
    messages = reducePiEvent(messages, {
      type: 'tool_execution_start',
      toolCallId: 'read-1',
      toolName: 'read',
      args: { path: 'README.md' },
    })
    expect(messages[0].parts).toHaveLength(1)
    expect(messages[0].parts[0]).toMatchObject({
      state: 'input-available',
      input: { path: 'README.md' },
    })
    messages = reducePiEvent(messages, {
      type: 'tool_execution_end',
      toolCallId: 'read-1',
      result: { content: [{ type: 'text', text: 'done' }] },
    })
    expect(messages[0].parts[0]).toMatchObject({
      state: 'output-available',
      output: 'done',
    })
  })
  it('restores ordered reasoning and a denied tool with the same entry ID from stored chat messages', () => {
    const [ui] = historyFromEntries([
      { id: 'first', type: 'message', message },
      {
        id: 'second',
        type: 'message',
        message: {
          role: 'toolResult',
          timestamp: 43,
          toolCallId: 'one',
          isError: true,
          content: [{ type: 'text', text: 'declined' }],
        },
      },
    ])
    const row: ThreadMessage = {
      id: ui.id,
      role: 'assistant' as ThreadMessage['role'],
      object: 'thread.message',
      thread_id: 'thread',
      status: MessageStatus.Ready,
      created_at: 42,
      completed_at: 42,
      content: extractContentPartsFromUIMessage(ui),
    }
    expect(convertThreadMessageToUIMessage(row)).toMatchObject({
      id: 'first',
      parts: ui.parts,
    })
  })
  it('routes existing chats and tasks to their own views', () => {
    const old = { id: 'old', metadata: {} } as Thread
    const agent = { id: 'one', metadata: { kind: 'agent' } } as Thread
    expect(threadRoute(old)).toBe('/threads/$threadId')
    expect(threadRoute(agent)).toBe('/agent/$threadId')
    expect(filterSidebarHistoryThreads([agent, old], 'chat')).toEqual([old])
    expect(filterSidebarHistoryThreads([agent, old], 'agent')).toEqual([agent])
  })
  it('shows individual removed and added lines and bounds large writes', () => {
    const edit = presentTool({
      toolName: 'edit',
      state: 'input-available',
      input: { path: 'a', edits: [{ oldText: 'old', newText: 'new\nmore' }] },
    })
    expect(edit).toMatchObject({
      kind: 'pi_file',
      lines: [
        { kind: 'remove', text: 'old' },
        { kind: 'add', text: 'new' },
        { kind: 'add', text: 'more' },
      ],
    })
    const write = presentTool({
      toolName: 'write',
      state: 'input-available',
      input: { content: 'line\n'.repeat(50000) },
    })
    expect(write.kind === 'pi_file' && write.lines.length).toBe(501)
  })
})

it('opens the selected home and preserves the project identity in either mode', () => {
  useChatMode.getState().select('agent')
  expect(currentModeHome()).toBe('/agent')
  useChatMode.getState().select('chat')
  expect(currentModeHome()).toBe('/')
  expect(projectDestination('shared', 'chat')).toEqual({
    to: '/project/$projectId',
    params: { projectId: 'shared' },
    search: {},
  })
  expect(projectDestination('shared', 'agent')).toEqual({
    to: '/project/$projectId',
    params: { projectId: 'shared' },
    search: { mode: 'agent' },
  })
})

it('exposes only complete plans from a successful planning turn', () => {
  const block = '<proposed_plan>\n1. Review\n2. Test\n</proposed_plan>'
  const plan = {
    role: 'assistant',
    timestamp: 42,
    content: block,
    atomicPlanning: true,
    stopReason: 'stop',
  }
  const projectedPlan = (message: typeof plan) =>
    proposedPlan(messageToUi(message, 'p'))
  expect(projectedPlan(plan)).toBe('1. Review\n2. Test')
  for (const change of [
    { role: 'user' },
    { atomicPlanning: false },
    { stopReason: 'length' },
    { stopReason: 'aborted' },
    { content: 'Which file?' },
    { content: block.slice(0, -1) },
    { content: '<proposed_plan>\n   \n</proposed_plan>' },
    { content: block + '\n' + block },
    { content: '<proposed_plan>\n' + block + '\n</proposed_plan>' },
    { content: 'Example:\n```markdown\n' + block + '\n```' },
    { content: 'Example: ' + block },
  ]) {
    expect(projectedPlan({ ...plan, ...change })).toBeUndefined()
  }
})

it.each([
  ['', ''],
  ['I reviewed the project.', ''],
  ['', 'One caveat.'],
  ['I reviewed the project.', 'One caveat.'],
])(
  'keeps prose outside the live and restored plan (%s / %s)',
  (before, after) => {
    const markdown = 'Review the <think> tag in the parser.'
    const [live] = reducePiEvent([], {
      type: 'message_end',
      message: {
        role: 'assistant',
        timestamp: 1,
        atomicPlanning: true,
        stopReason: 'stop',
        content: [
          { type: 'thinking', thinking: 'Check the syntax' },
          { type: 'text', text: before + '\r\n\r\n<proposed_' },
          {
            type: 'text',
            text: 'plan>\r\n' + markdown + '\r\n</proposed_plan>\r\n' + after,
          },
        ],
      },
    })
    expect(proposedPlan(live)).toBe(markdown)
    expect(
      live.parts.filter((part) => part.type === 'text').map((part) => part.text)
    ).toEqual([before, markdown, after].filter(Boolean))
    const restored = convertThreadMessageToUIMessage({
      id: live.id,
      thread_id: 'task',
      object: 'thread.message',
      role: 'assistant',
      created_at: 1,
      completed_at: 1,
      status: MessageStatus.Ready,
      content: extractContentPartsFromUIMessage(live),
      metadata: planMetadata(live),
    })
    expect(restored.parts).toEqual(live.parts)
    expect(proposedPlan(restored ?? undefined)).toBe(markdown)
    const steps = messageToUi(
      {
        role: 'assistant',
        content: [{ type: 'thinking', thinking: 'Check the parser first' }],
      },
      'steps'
    )!
    const groups = groupPiSteps([steps, restored!])
    expect(groups.map(proposedPlan)).toEqual([undefined, markdown])
    expect(groups[1].id).toBe(live.id)
  }
)

it('restores a completed question between assistant messages in its original position', () => {
  const question = { question: 'Platform?', options: ['Browser', 'Console'] }
  const answers = [
    { question: 'Platform?', answers: ['Browser'], status: 'answered' },
  ]
  const history = historyFromEntries([
    {
      id: 'a',
      type: 'message',
      message: {
        role: 'assistant',
        timestamp: 1,
        content: [
          { type: 'text', text: 'Checking requirements' },
          {
            type: 'toolCall',
            id: 'q',
            name: 'ask_user',
            arguments: { questions: [question] },
          },
        ],
      },
    },
    {
      id: 'b',
      type: 'message',
      message: {
        role: 'toolResult',
        timestamp: 2,
        toolCallId: 'q',
        content: JSON.stringify(answers),
      },
    },
    {
      id: 'c',
      type: 'message',
      message: {
        role: 'assistant',
        timestamp: 3,
        content: 'Building for the browser',
      },
    },
  ])
  const groups = groupPiSteps(history)
  expect(groups.map((g) => g.parts[0].type)).toEqual([
    'text',
    'tool-ask_user',
    'text',
  ])
  expect(groups[1].parts[0]).toMatchObject({
    state: 'output-available',
    output: JSON.stringify(answers),
  })
})
