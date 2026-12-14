import type { UIMessage } from 'ai'
import type { Question } from './questions'

// Some local models finish the turn with a Markdown questionnaire instead of
// calling ask_user. Only interpret explicit requests for input with choices.
const russianRequest =
  /жду (?:уточнений|ответа)|мне нужно (?:уточнить|(?:немного )?больше информации)|(?:пожалуйста,?\s+|^\s*(?:\*\*)?)уточните(?=[\s,:.!*]|$)/imu
const englishRequest =
  /please (?:choose|clarify)|I need (?:to clarify|(?:a (?:bit|little) )?more information)|let me know your (?:choice|preference)/iu

function parseChoice(line: string): Question | undefined {
  const item = line
    .trim()
    .replace(/^(?:\d+[.)]|[-*•])\s+/u, '')
    .replaceAll('**', '')
  // Both "Where? (here, there)" and "Where (here, there)?" occur in lists.
  const match = /^(.+)\(([^()]+)\)([?!.]?)$/u.exec(item)
  if (!match) return
  const label = match[1].trim()
  if (!label.endsWith('?') && match[3] !== '?') return
  const stem = label.replace(/\?$/u, '').trim()
  // Keep quotations and explanatory paragraphs in the transcript.
  if (!stem || /^>|\?|[.!]\s/u.test(stem)) return

  const options = match[2]
    .trim()
    .replace(/^(?:например|e\.g\.|for example)\s*[:,]\s*/iu, '')
    .replace(/\?$/u, '')
    .replace(/(?:,?\s+и т\.\s*д\.?|,?\s+etc\.?)\s*$/iu, '')
    .split(/[,;]|\s+(?:или|or)\s+/iu)
    .map((option) => option.trim().replace(/(?:\.{3}|…)$/u, '').trim())
    .filter(Boolean)
  if (
    options.length < 2 ||
    options.length > 8 ||
    new Set(options).size !== options.length
  )
    return
  return { question: stem + '?', options }
}

export function writtenQuestions(message?: UIMessage) {
  if (message?.role !== 'assistant') return
  const texts = message.parts.filter((part) => part.type === 'text')
  if (texts.length !== 1) return
  const text = texts[0].text
  if (
    text.includes('```') ||
    !(russianRequest.test(text) || englishRequest.test(text))
  )
    return

  const questions: Question[] = []
  const remaining = text
    .split('\n')
    .filter((line) => {
      if (questions.length === 3) return true
      const choice = parseChoice(line)
      if (!choice || questions.some((q) => q.question === choice.question))
        return true
      questions.push(choice)
      return false
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!questions.length) return
  return {
    questions,
    message: {
      ...message,
      parts: message.parts.map((part) =>
        part === texts[0] ? { ...part, text: remaining } : part
      ),
    },
  }
}
