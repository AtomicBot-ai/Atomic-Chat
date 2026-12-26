import { expect, it } from 'vitest'
import type { UIMessage } from 'ai'
import { captureReport } from './report'

const request: UIMessage = {
  id: 'request',
  role: 'user',
  parts: [{ type: 'text', text: 'Write a project review' }],
}
const done: UIMessage = {
  id: 'done',
  role: 'assistant',
  metadata: { createdAt: 42 },
  parts: [
    { type: 'reasoning', text: 'private' },
    { type: 'text', text: 'Saved the report.' },
  ],
}
const write = (content: string): UIMessage => ({
  id: content,
  role: 'assistant',
  parts: [
    {
      type: 'tool-write',
      toolCallId: content,
      state: 'output-available',
      input: { path: 'report.md', content },
      output: 'Saved',
    },
  ],
})

it('skips plan previews and scheduling proposals when capturing reports', () => {
  expect(
    captureReport([request, { ...done, metadata: { proposedPlan: true } }])
  ).toBeUndefined()
  expect(
    captureReport([
      request,
      {
        ...done,
        parts: [
          {
            type: 'tool-schedule_task',
            toolCallId: 'schedule',
            state: 'output-available',
            input: { action: 'create' },
            output: { scheduledProposal: 'draft' },
          },
        ],
      },
      done,
    ])
  ).toBeUndefined()
})

it('keeps only successful full writes from this turn and never follows a mutable link', () => {
  const messages = [
    request,
    write('old'),
    done,
    request,
    write('first'),
    write('final'),
    done,
  ]
  expect(captureReport(messages)).toEqual({
    text: 'Saved the report.',
    files: [{ name: 'report.md', content: 'final' }],
  })
  expect(captureReport([...messages, request, done])?.files).toEqual([])
  expect(
    captureReport([
      request,
      {
        ...done,
        parts: [
          {
            type: 'tool-write',
            toolCallId: 'bad',
            input: { path: 'report.md', content: 'failed' },
            state: 'output-error',
            errorText: 'failed',
          },
        ],
      },
      done,
    ])?.files
  ).toEqual([])
})
