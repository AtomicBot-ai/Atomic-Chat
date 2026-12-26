import { useId, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Check,
  PencilLine,
  Square,
  X,
  ArrowUp,
} from '@/components/icons/lucide'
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
  onDismiss,
  onStop,
}: {
  questions: Question[]
  onDismiss?: () => void
  onStop?: () => void
  submit: (answers: Answer[]) => Promise<void>
}) {
  const { t } = useTranslation('chat')
  const prefix = useId()
  const [drafts, setDrafts] = useState(() =>
    questions.map(() => ({ picks: [] as string[], text: '' }))
  )
  const [page, setPage] = useState(0)
  const [forward, setForward] = useState(true)
  const touch = useRef<{ x: number; y: number } | null>(null)
  const { question, options, multiple } = questions[page]
  const last = page === questions.length - 1
  const draft = drafts[page]
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const filled = drafts.some((d) => d.picks.length || d.text.trim())

  function navigate(next: number) {
    if (busy || next < 0 || next >= questions.length) return
    setForward(next > page)
    setPage(next)
  }

  function updateDraft(picks: string[], text: string) {
    setDrafts((rows) =>
      rows.map((row, i) => (i === page ? { picks, text } : row))
    )
  }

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
      className="mx-auto flex max-h-[60dvh] w-full min-w-0 max-w-3xl flex-col overflow-y-auto rounded-3xl border border-border/80 bg-card px-2.5 pb-2 text-sm shadow-[0_6px_24px_-12px_rgba(0,0,0,0.22)]"
      aria-label={t('pi.inputRequired')}
      onSubmit={(event) => {
        event.preventDefault()
        if (!last) navigate(page + 1)
        else if (filled) void send(false)
      }}
    >
      <div className="flex shrink-0 items-start justify-between gap-3 px-2.5 pb-2 pt-4">
        <h3
          id={prefix + '-title'}
          className="min-w-0 text-base font-semibold leading-snug wrap-anywhere"
        >
          {question}
        </h3>
        <div className="flex shrink-0 items-center text-muted-foreground">
          {questions.length > 1 && (
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={t('common:back')}
                disabled={busy || page === 0}
                onClick={() => navigate(page - 1)}
              >
                <ChevronLeft />
              </Button>
              <span role="status" className="text-xs tabular-nums">
                {page + 1} / {questions.length}
              </span>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={t('common:next')}
                disabled={busy || last}
                onClick={() => navigate(page + 1)}
              >
                <ChevronRight />
              </Button>
            </div>
          )}
          {(onDismiss || onStop) && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={t(onStop ? 'common:stop' : 'common:close')}
              title={t(onStop ? 'common:stop' : 'common:close')}
              onClick={onStop ?? onDismiss}
            >
              {onStop ? (
                <Square className="size-3" />
              ) : (
                <X className="size-4" />
              )}
            </Button>
          )}
        </div>
      </div>
      <fieldset
        aria-labelledby={prefix + '-title'}
        key={page}
        disabled={busy}
        className={
          'min-h-0 min-w-0 touch-pan-y space-y-0.5 overflow-y-auto overscroll-contain px-1 py-1 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200 ' +
          (forward
            ? 'motion-safe:slide-in-from-right-3'
            : 'motion-safe:slide-in-from-left-3')
        }
        onTouchStart={(event) => {
          const point = event.touches[0]
          touch.current =
            event.touches.length === 1 &&
            event.target instanceof Element &&
            !event.target.closest('input')
              ? { x: point.clientX, y: point.clientY }
              : null
        }}
        onTouchCancel={() => {
          touch.current = null
        }}
        onTouchEnd={(event) => {
          const start = touch.current
          touch.current = null
          if (!start) return
          const point = event.changedTouches[0]
          const dx = point.clientX - start.x
          if (
            Math.abs(dx) >= 55 &&
            Math.abs(dx) > 2 * Math.abs(point.clientY - start.y)
          )
            navigate(page + (dx < 0 ? 1 : -1))
        }}
      >
        {options.map((option, index) => {
          const checked = draft.picks.includes(option)
          return (
            <label
              key={option}
              className="relative flex min-w-0 cursor-pointer items-start gap-2.5 rounded-xl border border-transparent px-2.5 py-1.5 transition-colors hover:bg-muted has-checked:border-primary/15 has-checked:bg-primary/5 has-focus-visible:ring-2 has-focus-visible:ring-ring"
            >
              <input
                aria-label={option}
                className="peer sr-only"
                type={multiple ? 'checkbox' : 'radio'}
                name={prefix + page}
                checked={checked}
                onChange={(event) => {
                  if (!multiple) return updateDraft([option], '')
                  const picks = event.target.checked
                    ? [...draft.picks, option]
                    : draft.picks.filter((pick) => pick !== option)
                  updateDraft(picks, draft.text)
                }}
              />
              <span
                aria-hidden="true"
                className="flex size-5 shrink-0 items-center justify-center rounded border text-xs text-muted-foreground peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground"
              >
                {checked ? <Check className="size-3.5" /> : index + 1}
              </span>
              <span className="min-w-0 wrap-anywhere">{option}</span>
            </label>
          )
        })}
      </fieldset>
      {error && (
        <p role="alert" className="text-destructive wrap-anywhere">
          {error}
        </p>
      )}

      <div className="mt-2 flex shrink-0 flex-wrap items-center gap-1.5 rounded-2xl bg-muted/50 px-2 py-1.5">
        <div className="flex min-w-[8rem] flex-1 items-center gap-1 rounded-xl ps-1.5 focus-within:ring-1 focus-within:ring-ring">
          <PencilLine
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
          <Input
            aria-label={t('pi.yourAnswer')}
            placeholder={t('pi.yourAnswer')}
            value={draft.text}
            disabled={busy}
            className="min-w-0 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0 dark:bg-transparent"
            onChange={(event) =>
              updateDraft(multiple ? draft.picks : [], event.target.value)
            }
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => void send(true)}
        >
          {t('pi.skipQuestions')}
        </Button>
        <Button
          type="submit"
          size="icon-sm"
          className="rounded-full"
          aria-label={t('common:continue')}
          title={t('common:continue')}
          disabled={busy || (last && !filled)}
        >
          {last ? <ArrowUp /> : <ChevronRight />}
        </Button>
      </div>
    </form>
  )
}
