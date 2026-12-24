import { expect, it } from 'vitest'
import type { UIMessage } from 'ai'
import { captureReport, scheduleSource } from './report'
import { executionPrompt } from './execution'

const request: UIMessage = {
  id: 'request',
  role: 'user',
  parts: [{ type: 'text', text: 'Write a project review' }],
}
const plan: UIMessage = {
  id: 'plan',
  role: 'assistant',
  metadata: { proposedPlan: true },
  parts: [{ type: 'text', text: 'Read the changelog' }],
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

it('carries only the exact executed plan and the original request into a schedule', () => {
  const execute: UIMessage = {
    ...request,
    parts: [{ type: 'text', text: 'Execute plan\n\nRead the changelog' }],
  }
  const source = scheduleSource(
    [request, plan, execute, done],
    ['Execute plan']
  )!
  expect(source).toEqual({
    prompt: 'Write a project review',
    approvedPlan: 'Read the changelog',
    report: { text: 'Saved the report.', files: [] },
    completed: 42,
  })
  expect(executionPrompt({ draft: { ...source, newChat: true } })).toContain(
    'Read the changelog'
  )
  expect(
    scheduleSource([request, plan, request, done], ['Execute plan'])
      ?.approvedPlan
  ).toBeUndefined()
  expect(scheduleSource([request, plan], ['Execute plan'])).toBeUndefined()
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
