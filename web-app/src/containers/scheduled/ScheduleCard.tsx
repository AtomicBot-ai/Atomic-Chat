import { useEffect, useState } from 'react'
import { CheckCircle2 } from '@/components/icons/lucide'
import { Scheduled } from '@/components/icons/Scheduled'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { useModelProvider } from '@/hooks/useModelProvider'
import { piModelAvailable } from '@/lib/pi/integrations'
import { schedules, useSchedules, type Change } from '@/lib/scheduled/store'
import { readCards, forgetCard, type Proposal } from '@/lib/scheduled/proposal'
import { TaskEditor } from './TaskEditor'
import { stateOf, useLabels, useNext } from './use-schedule'

export function StoredScheduleCard({ receipt }: { receipt: string }) {
  const { label: l } = useLabels()
  const { tasks, receipts, loaded } = useSchedules()
  const applied = receipts[receipt]
  const [card] = useState(() => readCards().find((p) => p.receipt === receipt))
  useEffect(() => {
    if (applied) forgetCard(receipt)
  }, [applied, receipt])
  if (!loaded) return null
  const task = tasks.find((t) => t.id === applied)
  if (task)
    return (
      <ScheduleCard
        proposal={{ receipt, action: 'create', draft: task.draft }}
      />
    )
  if (applied || !card)
    return (
      <p className="text-muted-foreground text-sm">
        {l(applied ? 'removed' : 'stale')}
      </p>
    )
  return <ScheduleCard proposal={card} />
}

export function ScheduleCard({ proposal: p }: { proposal: Proposal }) {
  const { label: l, stamp, summary } = useLabels()
  const [editing, edit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const nav = useNavigate()
  const { tasks, receipts, loaded } = useSchedules()
  const applied = receipts[p.receipt]
  const task = tasks.find((t) => t.id === (applied || p.taskId))
  const d = applied && task ? task.draft : p.draft
  const calculated = useNext(d.schedule)
  const next = applied || p.action === 'pause' ? task?.next : calculated
  const provider = useModelProvider((st) =>
    st.providers.find((v) => v.provider === d.provider)
  )
  const available =
    provider?.active !== false &&
    piModelAvailable(
      provider,
      provider?.models.find((m) => m.id === d.model)
    )
  const toggling = p.action === 'pause' || p.action === 'resume'
  const stale = !!p.taskId && p.revision !== task?.revision
  async function apply() {
    if (busy) return
    setBusy(true)
    const { receipt, taskId, revision } = p
    const change: Change =
      toggling && taskId && revision
        ? {
            kind: 'pause',
            receipt,
            taskId,
            revision,
            paused: p.action === 'pause',
          }
        : { kind: 'save', receipt, taskId, revision, draft: d }
    try {
      await schedules(change)
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  if (loaded && applied && !task)
    return <p className="text-muted-foreground text-sm">{l('removed')}</p>
  return (
    <section className="scheduled-ui rounded-[16px] bg-foreground/[.045] dark:bg-foreground/[.08] p-4 my-3 space-y-3 max-w-[560px] text-sm min-w-0 wrap-anywhere">
      <div className="flex items-start gap-2">
        {applied ? (
          <CheckCircle2 className="size-5 shrink-0" />
        ) : (
          <Scheduled className="size-5 shrink-0" />
        )}
        <h3 className="font-semibold tracking-tight min-w-0">{d.title}</h3>
      </div>
      <p className="whitespace-pre-wrap max-h-52 overflow-y-auto break-words">
        {d.prompt}
      </p>
      {d.approvedPlan && (
        <details>
          <summary className="cursor-pointer">{l('approvedPlan')}</summary>
          <p className="whitespace-pre-wrap">{d.approvedPlan}</p>
        </details>
      )}
      {!applied && p.example && (
        <p className="text-muted-foreground break-words">{p.example}</p>
      )}
      <dl className="py-1 grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-3 gap-y-2 [&_dt]:text-muted-foreground [&_dd]:text-right [&_dd]:break-words">
        <dt>{l('repeat')}</dt>
        <dd>{summary(d.schedule)}</dd>
        <dt>{l('next')}</dt>
        <dd>
          {next
            ? stamp(next, d.schedule.zone) + ' · ' + d.schedule.zone
            : task
              ? l(stateOf(task))
              : '—'}
        </dd>
        <dt>{l('model')}</dt>
        <dd>{d.model ? d.model + ' · ' + d.provider : l('choose')}</dd>
        <dt>{l('access')}</dt>
        <dd>
          {d.auto ? 'Auto' : 'Manual'} · {l(d.newChat ? 'fresh' : 'shared')}
        </dd>
        {!!d.cwd && (
          <>
            <dt>{l('folder')}</dt>
            <dd>{d.cwd}</dd>
          </>
        )}
      </dl>
      {!applied && (
        <p className="text-xs text-muted-foreground">
          {l('local')} {l('catchUp')} {l(d.auto ? 'autoHint' : 'manualAccess')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive break-words">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2 items-center justify-end">
        {applied || stale ? (
          <>
            <span className="mr-auto text-muted-foreground">
              {l(applied ? (task?.paused ? 'paused' : 'connected') : 'stale')}
            </span>
            {task && (
              <Button
                variant="secondary"
                onClick={() => void nav({ to: '/scheduled', hash: task.id })}
              >
                {l('view')}
              </Button>
            )}
          </>
        ) : (
          <>
            {!toggling && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => edit(true)}
              >
                {l('edit')}
              </Button>
            )}
            <Button
              disabled={
                !loaded ||
                busy ||
                (p.action !== 'pause' && (!available || !next))
              }
              onClick={() => void apply()}
            >
              {l(p.action)}
            </Button>
          </>
        )}
      </div>
      {editing && (
        <TaskEditor
          initial={d}
          receipt={p.receipt}
          taskId={p.taskId}
          revision={p.revision}
          close={() => edit(false)}
        />
      )}
    </section>
  )
}
