// Shared by the bundled Pi extension and the desktop client.
export const questionDialog = 'atomic-chat-questions-v1'
export type Question = {
  question: string
  options: string[]
  multiple?: boolean
}
export type Answer = {
  question: string
  answers: string[]
  status: 'answered' | 'skipped'
}

const label = { type: 'string', minLength: 1 }
export const questionParameters = {
  type: 'object',
  required: ['questions'],
  properties: {
    questions: {
      type: 'array',
      minItems: 1,
      maxItems: 3,
      items: {
        type: 'object',
        required: ['question', 'options'],
        properties: {
          question: label,
          options: {
            type: 'array',
            minItems: 2,
            maxItems: 4,
            uniqueItems: true,
            items: label,
          },
          multiple: {
            type: 'boolean',
            description: 'Allow several compatible choices.',
          },
        },
      },
    },
  },
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim())
}

export function validQuestions(value: unknown, maxOptions = 4): value is Question[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= 3 &&
    value.every(
      (q) =>
        q &&
        nonempty(q.question) &&
        Array.isArray(q.options) &&
        q.options.length >= 2 &&
        q.options.length <= maxOptions &&
        q.options.every(nonempty) &&
        new Set(q.options.map((s: string) => s.trim())).size ===
          q.options.length &&
        (q.multiple === undefined || typeof q.multiple === 'boolean')
    ) &&
    new Set(value.map((q) => q.question.trim())).size === value.length
  )
}

export function readAnswers(
  value: unknown,
  questions: Question[]
): Answer[] | undefined {
  if (typeof value !== 'string') return
  try {
    const rows = JSON.parse(value)
    if (
      Array.isArray(rows) &&
      rows.length === questions.length &&
      rows.every(
        (row, i) =>
          row?.question === questions[i].question &&
          Array.isArray(row.answers) &&
          row.answers.every(nonempty) &&
          (questions[i].multiple || row.answers.length <= 1) &&
          row.status === (row.answers.length ? 'answered' : 'skipped')
      )
    )
      return rows
  } catch {
    /* Older or interrupted transcripts can lack a complete result. */
  }
}
