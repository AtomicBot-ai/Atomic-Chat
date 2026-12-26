import { expect, it } from 'vitest'
import {
  groupPiSteps,
  historyFromEntries,
  messageToUi,
  reducePiEvent,
  type Entry,
} from './protocol'
import { resultsByTurn } from './file-results'
import { piAttachments, promptWithFiles } from './attachments'

const workspace = {
  primaryRoot: { rootId: 'w', path: '/work', canEdit: true, name: 'work' },
  externalRoots: [],
}

it('retains the input name and exact text without displaying the transport envelope', () => {
  const file = {
    type: 'file',
    name: 'notes.txt',
    url: '',
    inlineContent: 'line one\n</atomic_attachments>\n',
    mediaType: 'text/plain',
  }
  const content = promptWithFiles('Review', [file])
  const message = messageToUi({ role: 'user', timestamp: 1, content }, 'q')!
  expect(message.parts).toEqual([{ type: 'text', text: 'Review' }])
  expect(piAttachments(message.metadata)?.documents).toEqual([
    { name: file.name, inlineContent: file.inlineContent },
  ])
  expect(
    messageToUi({ role: 'assistant', timestamp: 2, content }, 'a')!.parts[0]
  ).toMatchObject({ text: content })
})

it('groups successful scoped writes per turn and preserves the first creation across edits', () => {
  const entries: Entry[] = []
  function add(
    role: string,
    content: NonNullable<Entry['message']>['content'],
    extra = {}
  ) {
    entries.push({
      type: 'message',
      id: String(entries.length),
      message: { role, content, timestamp: entries.length, ...extra },
    })
  }
  function tool(name: string, path: string, change?: string, isError = false) {
    const id = 'call-' + entries.length
    add('assistant', [{ type: 'toolCall', id, name, arguments: { path } }])
    add('toolResult', 'done', {
      toolCallId: id,
      isError,
      details: { atomicFileChange: change },
    })
  }
  add('user', 'Review')
  tool('write', 'review.md', 'created')
  add('assistant', 'Review ready')
  tool('edit', '/work/review.md')
  tool('write', 'changes.csv', 'updated')
  tool('write', 'failed.md', 'created', true)
  tool('read', 'notes.txt')
  tool('write', '../outside.txt', 'created')
  add('assistant', 'Saved')
  add('user', 'Revise')
  tool('write', 'review.md')
  const messages = groupPiSteps(historyFromEntries(entries))
  const turns = [...resultsByTurn(messages, workspace).values()]
  expect(turns).toMatchObject([
    [
      { source: 'created', file: { relativePath: 'review.md' } },
      { source: 'updated', file: { relativePath: 'changes.csv' } },
    ],
    [{ source: 'saved', file: { relativePath: 'review.md' } }],
  ])
})

it('waits for the final successful tool event before reporting a file', () => {
  const messages = [
    messageToUi(
      {
        role: 'assistant',
        timestamp: 1,
        content: [
          {
            type: 'toolCall',
            id: 'w',
            name: 'write',
            arguments: { path: 'report.md' },
          },
        ],
      },
      'a'
    )!,
  ]
  const event = {
    toolCallId: 'w',
    result: { details: { atomicFileChange: 'created' as const } },
  }
  const partial = reducePiEvent(messages, {
    ...event,
    type: 'tool_execution_update',
  })
  expect(resultsByTurn(partial, workspace).size).toBe(0)
  const final = reducePiEvent(partial, { ...event, type: 'tool_execution_end' })
  expect(resultsByTurn(final, workspace).get(0)?.[0].source).toBe('created')
})
