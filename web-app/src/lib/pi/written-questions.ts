import type { UIMessage } from 'ai'
import type { Question } from './questions'

// Some local models finish the turn with a Markdown questionnaire instead of
// calling ask_user. Only interpret explicit requests for input with choices.
export function writtenQuestions(message?: UIMessage) {
  if (message?.role !== 'assistant') return
  const texts = message.parts.filter((part) => part.type === 'text')
  if (texts.length !== 1) return
  const text = texts[0].text
  if (
    text.includes('```') ||
    !/(?:жду (?:уточнений|ответа)|мне нужно (?:немного )?больше информации|please (?:choose|clarify)|I need (?:a (?:bit|little) )?more information|let me know your (?:choice|preference))/iu.test(
      text
    )
  )
    return

  const questions: Question[] = []
  const remaining = text
    .split('\n')
    .filter((line) => {
      const match =
        /^\s*(?:\d+[.)]\s+|[-*]\s+)?(?:\*\*)?([^?\n]+\?)(?:\*\*)?\s*\(([^()]+)\)[.!]?\s*$/u.exec(
          line
        )
      if (!match || questions.length === 3) return true
      const question = match[1].trim()
      const options = match[2]
        .replace(/(?:\s+и т\.\s*д\.?|,?\s+etc\.?)\s*$/iu, '')
        .split(/[,;]|\s+(?:или|or)\s+/iu)
        .map((option) =>
          option
            .trim()
            .replace(/(?:\.{3}|…)$/u, '')
            .trim()
        )
        .filter(Boolean)
      if (
        options.length < 2 ||
        options.length > 8 ||
        new Set(options).size !== options.length ||
        questions.some((q) => q.question === question)
      )
        return true
      questions.push({ question, options })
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
