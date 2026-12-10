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
