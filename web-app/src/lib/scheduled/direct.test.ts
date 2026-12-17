import { expect, it } from 'vitest'
import {
  readUIMessageStream,
  lastAssistantMessageIsCompleteWithToolCalls,
  type UIMessage,
} from 'ai'
import { directRequest, scheduleStream } from './direct'

it.each([
  'Раз в 3 часа прибавляй к числу 42 по 7',
  'Добавляй 7 к 42 каждые 3 часа',
  'Add 7 to 42 every 3 hours',
])('separates the initial value and step from the interval in %s', (text) => {
  expect(directRequest(text)).toMatchObject({
    frequency: 'hourly',
    interval: 3,
    counter: { initial: 42, step: 7 },
  })
})

it('uses the cadence for the interval and leaves task quantities in the prompt', () => {
  expect(
    directRequest('Создай задачу каждые 2 часа собирать 5 новостей')
  ).toMatchObject({ body: 'собирать 5 новостей', interval: 2 })
  expect(
    directRequest(
      'Create a scheduled task to add 10 to the previous value every hour'
    )
  ).toMatchObject({ body: 'add 10 to the previous value', interval: 1 })
})

it('routes daily and weekday tasks only when their time is specified', () => {
  expect(
    directRequest('Настрой задачу по будням в 9:05 готовить сводку')
  ).toMatchObject({
    body: 'готовить сводку',
    frequency: 'weekly',
    time: '09:05',
    weekdays: [1, 2, 3, 4, 5],
  })
  expect(
    directRequest('Schedule a task to review changes daily at 16:00')
  ).toMatchObject({
    body: 'review changes',
    frequency: 'daily',
    time: '16:00',
  })
})

it.each([
  'Настрой задачу по будням собирать новости',
  'Создай задачу каждый час в 10 утра',
  'Create a task to run daily at 10:00 pm',
  'Как написать скрипт, который прибавляет 10 каждый час?',
  'Сделай задачу в cron каждый час обновлять данные',
  'Создай задачу на завтра, чтобы каждый час писать отчёт',
  'Создай задачу каждый час',
  'Не создавай задачу каждый час',
  'Create a task to run every hour at 10:00',
  'Explain how to schedule a task every hour',
  'Pause the task that runs hourly',
  'Создай задачу каждый час делать это',
  'Создай задачу каждые 2 часа собирать новости 5 раз',
  'Create a task to do this every hour',
  'Каждый час прибавляй 10 к 100 в таблице',
  'Do not add 10 to 100 every hour',
])('leaves other intents to the model: %s', (text) => {
  expect(directRequest(text)).toBeUndefined()
})

it('delivers the finished Chat card without requesting another tool round', async () => {
  const output = JSON.stringify({ scheduledProposal: 'receipt' })
  const stream = scheduleStream({
    input: {
      action: 'create',
      frequency: 'hourly',
      interval: 1,
      title: 'Report',
      prompt: 'Report',
    },
    output,
    toolCallId: 'call',
  })
  const messages: UIMessage[] = []
  for await (const message of readUIMessageStream({ stream }))
    messages.push(message)
  const final = messages.at(-1)!
  expect(final.parts).toContainEqual(
    expect.objectContaining({
      type: 'tool-schedule_task',
      state: 'output-available',
      output,
    })
  )
  expect(
    lastAssistantMessageIsCompleteWithToolCalls({ messages: [final] })
  ).toBe(false)
})
