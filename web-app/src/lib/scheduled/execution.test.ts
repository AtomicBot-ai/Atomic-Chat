import { expect, it } from 'vitest'
import { counterStep, executionPrompt } from './execution'
import ru from '@/locales/ru/chat.json'
import en from '@/locales/en/chat.json'

it.each([ru, en])(
  'continues a confirmed counter card from durable state',
  async (strings) => {
    const prompt = strings.scheduled.counterPrompt
      .replace('{{initial}}', '100')
      .replace('{{step}}', '10')
    const draft = { prompt, newChat: false }
    expect(await counterStep({ draft })).toEqual({
      expression: '100 + 10',
      value: 110,
    })
    expect(
      await counterStep({ draft, lastResult: { kind: 'counter', value: 120 } })
    ).toEqual({ expression: '120 + 10', value: 130 })
  }
)

it('executes a one-step instruction from the scheduler skill', async () => {
  const prompt =
    'Start at 40 on the first run. Otherwise take the last reported total in this chat. Add 3 once and report the new total.'
  expect(await counterStep({ draft: { prompt, newChat: true } })).toEqual({
    expression: '40 + 3',
    value: 43,
  })
})

it.each([
  'Every hour, add 7 to a counter. The counter starts at 12 and increases by 3 each hour.',
  'Add 10 to a counter, starting at 90. Write to counter.txt',
  'Add 10 to 90 and send an email',
  'Start at 40 and add 3 until 100',
  'List the top 3 changes every 2 hours',
])('does not silently reduce other work to a counter: %s', async (prompt) => {
  expect(
    await counterStep({ draft: { prompt, newChat: false } })
  ).toBeUndefined()
})

it('keeps fresh conversations isolated from previous generated text', () => {
  const prompt = executionPrompt({
    draft: { prompt: 'Check the forecast', newChat: true },
    lastResult: { kind: 'text', value: 'Previous forecast' },
  })
  expect(prompt).not.toContain('Previous forecast')
  expect(prompt).toContain('Check the forecast')
})

it('retains the approved plan for an existing scheduled task', () => {
  const draft = {
    prompt: 'Write a project review',
    approvedPlan: 'Read the changelog',
    newChat: true,
  }
  expect(executionPrompt({ draft })).toContain(draft.approvedPlan)
})
