import { useId, useRef, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/react-i18next-compat'
import type { Answer, Question } from '@/lib/pi/questions'

export function PiAnswerSummary({ answers }: { answers: Answer[] }) {
  const { t } = useTranslation('chat')
  return (
    <dl className="min-w-0 space-y-2 border-s-2 ps-3 text-sm wrap-anywhere">
      {answers.map((row) => (
        <div key={row.question}>
          <dt className="text-muted-foreground">{row.question}</dt>
          <dd className="whitespace-pre-wrap">
            {row.answers.join(', ') || t('pi.questionSkipped')}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function PiQuestionCard({
  questions,
  submit,
}: {
  questions: Question[]
  submit: (answers: Answer[]) => Promise<void>
}) {
  const { t } = useTranslation('chat')
  const prefix = useId()
  const [drafts, setDrafts] = useState(() =>
    questions.map(() => ({ picks: [] as string[], text: '' }))
  )
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const filled = drafts.some((d) => d.picks.length || d.text.trim())

  async function send(skip: boolean) {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setError('')
    const answers: Answer[] = questions.map(({ question }, i) => {
      const draft = drafts[i]
      const values = skip
        ? []
        : [...new Set([...draft.picks, draft.text.trim()].filter(Boolean))]
      return {
        question,
        answers: values,
        status: values.length ? 'answered' : 'skipped',
      }
    })
    try {
      await submit(answers)
    } catch (reason) {
      setError(String(reason))
      sending.current = false
      setBusy(false)
    }
  }

  return (
    <form
      className="min-w-0 space-y-4 rounded-xl border bg-card p-4 text-sm"
      aria-label={t('pi.inputRequired')}
      onSubmit={(event) => {
        event.preventDefault()
        if (filled) void send(false)
      }}
    >
      <div role="status" className="text-muted-foreground">
        {t('pi.inputRequired')}
      </div>
      {questions.map(({ question, options, multiple }, i) => (
        <fieldset key={question} disabled={busy} className="min-w-0 space-y-1">
          <legend className="mb-1 font-medium wrap-anywhere">{question}</legend>
          {options.map((option) => (
            <label
              key={option}
              className="flex min-w-0 cursor-pointer items-start gap-2 rounded-md px-1 py-1 hover:bg-muted"
            >
              <input
                type={multiple ? 'checkbox' : 'radio'}
                className="mt-1 shrink-0 accent-primary"
                name={prefix + i}
                checked={drafts[i].picks.includes(option)}
                onChange={(event) => {
                  const checked = event.target.checked
                  setDrafts((rows) =>
                    rows.map((row, j) => {
                      if (i !== j) return row
                      if (!multiple) return { picks: [option], text: '' }
                      return {
                        ...row,
                        picks: checked
                          ? [...row.picks, option]
                          : row.picks.filter((pick) => pick !== option),
                      }
                    })
                  )
                }}
              />
              <span className="min-w-0 wrap-anywhere">{option}</span>
            </label>
          ))}
          <Input
            aria-label={t('pi.yourAnswer')}
            placeholder={t('pi.yourAnswer')}
            value={drafts[i].text}
            onChange={(event) => {
              const text = event.target.value
              setDrafts((rows) =>
                rows.map((row, j) =>
                  i === j ? { picks: multiple ? row.picks : [], text } : row
                )
              )
            }}
          />
        </fieldset>
      ))}
      {error && (
        <p role="alert" className="text-destructive wrap-anywhere">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => void send(true)}
        >
          {t('pi.skipQuestions')}
        </Button>
        <Button type="submit" size="sm" disabled={busy || !filled}>
          {t('common:continue')}
        </Button>
      </div>
    </form>
  )
}
