import { expect, it } from 'vitest'
import type { UIMessage } from 'ai'
import { writtenQuestions } from './written-questions'

function assistant(text: string): UIMessage {
  return { id: 'turn', role: 'assistant', parts: [{ type: 'text', text }] }
}

it('recovers the LFM game questionnaire and preserves surrounding prose and the open-ended question', () => {
  const turn = assistant(
    'Мне нужно немного больше информации:\n1. **Какой жанр игры?** (пазл, RPG, платформер и т.д.)\n2. **На какой платформе?** (ПК, мобильный Android/iOS, веб)\n3. **Какая тема?** (классическая, современная...)\n4. **Особые механики?**\nПока жду уточнений!'
  )
  const result = writtenQuestions(turn)
  expect(result?.questions).toEqual([
    { question: 'Какой жанр игры?', options: ['пазл', 'RPG', 'платформер'] },
    {
      question: 'На какой платформе?',
      options: ['ПК', 'мобильный Android/iOS', 'веб'],
    },
    { question: 'Какая тема?', options: ['классическая', 'современная'] },
  ])
  expect(result?.message.parts).toEqual([
    {
      type: 'text',
      text: 'Мне нужно немного больше информации:\n4. **Особые механики?**\nПока жду уточнений!',
    },
  ])
  expect(turn.parts).not.toEqual(result?.message.parts)
})

it('leaves recipes, examples, code and ordinary open questions alone', () => {
  for (const text of [
    '1. Нарежьте овощи (морковь, лук).\n2. Варите 20 минут.',
    'Example questionnaire:\n1. Which platform? (Browser, Console)',
    'Please choose:\n```\nWhich platform? (Browser, Console)\n```',
    'I need more information. What went wrong?',
  ])
    expect(writtenQuestions(assistant(text))).toBeUndefined()
})

it('recovers scheduling choices without treating examples or tool details as answers', () => {
  const turn = assistant([
    'Я понял вашу задачу. Но мне нужно уточнить несколько деталей, чтобы сделать всё правильно:',
    '',
    '1. **Что именно должно прибавляться?**\u00a0(например, счетчик, конкретное число, что-то из базы данных?)',
    '2. **На какой период это должно работать?** (один раз, на какое время, бесконечно?)',
    '3. **Какая система/инструмент для реализации?** У меня есть инструмент `schedule_task`, но он поддерживает только периодичность: "once", "hourly", "daily", "weekly", "monthly".',
    '',
    'Можно попробовать приблизиться, создав несколько задач. Или вы хотите что-то другое (например, скрипт, который запускается вручную через интервал)?',
    '',
    'Пожалуйста, уточните:',
    '- Какой объект нужно изменять (число, таблица и т.д.)?',
    '- На какое время должно начаться?',
    '- Дuration — сколько нужно выполнить?',
    '',
    'Также могу предложить альтернативу.',
  ].join('\n'))
  const result = writtenQuestions(turn)
  expect(result?.questions).toEqual([
    {
      question: 'Что именно должно прибавляться?',
      options: ['счетчик', 'конкретное число', 'что-то из базы данных'],
    },
    {
      question: 'На какой период это должно работать?',
      options: ['один раз', 'на какое время', 'бесконечно'],
    },
    {
      question: 'Какой объект нужно изменять?',
      options: ['число', 'таблица'],
    },
  ])
  const part = result?.message.parts[0]
  expect(part?.type).toBe('text')
  if (part?.type !== 'text') return
  expect(part.text).toContain('`schedule_task`')
  expect(part.text).toContain('скрипт, который запускается вручную')
  expect(part.text).toContain('На какое время должно начаться?')
  expect(part.text).toContain('Также могу предложить альтернативу.')
  expect(part.text).not.toContain('Что именно должно прибавляться?')
})

it.each([
  ['Мне нужно уточнить детали:', '1) **Где запускать?** (например: ПК или сервер?)'],
  ['Пожалуйста, уточните:', '- Где запускать (ПК, сервер и т. д.)?'],
  ['Уточните, пожалуйста:', '* **Где запускать (ПК или сервер)?**'],
])('recognizes the clarification prompt "%s" independently', (intro, line) => {
  expect(writtenQuestions(assistant(intro + '\n' + line))?.questions).toEqual([
    { question: 'Где запускать?', options: ['ПК', 'сервер'] },
  ])
})

it('does not turn surrounding prose, quotations or a single example into choices', () => {
  for (const line of [
    'Как запустить? (например, на ПК)',
    'Укажите дату (день, месяц).',
    'Я могу помочь. Вам нужен скрипт (например, Python, Bash)?',
    '> Где запускать (ПК, сервер)?',
    'Сколько раз повторить?',
  ]) {
    expect(writtenQuestions(assistant('Пожалуйста, уточните:\n' + line))).toBeUndefined()
  }
})
