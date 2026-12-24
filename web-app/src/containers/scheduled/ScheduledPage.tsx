import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  CalendarDays,
  Ellipsis,
  ListFilter,
  Pencil,
  Plus,
  Sunrise,
} from '@/components/icons/lucide'
import { Copy, Pause, Play, Search, Trash2 } from '@/components/icons/downloads'
import { Check, ChevronRight } from '@/components/icons/setup'
import { Scheduled } from '@/components/icons/Scheduled'
import HeaderPage from '@/containers/HeaderPage'
import { toast } from 'sonner'
import { UnreadThreadDot } from '@/components/left-sidebar/ThreadStatusDot'
import { Button } from '@/components/ui/button'
import { Dialog, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuContent,
} from '@/components/ui/dropdown-menu'
import { useThreads } from '@/hooks/useThreads'
import { useThreadReadStatus } from '@/stores/thread-read-store'
import { useChatMode } from '@/lib/pi/navigation'
import {
  hasUnreadMessages,
  schedules,
  targetOf,
  useSchedules,
  pending,
  type Change,
  type Task,
} from '@/lib/scheduled/store'
import { blankDraft } from '@/lib/scheduled/proposal'
import { ScheduleDialogContent } from './shared'
import { stateOf, useLabels } from './use-schedule'
import { RunReport } from './RunReport'
import { FolderRetry } from './FolderRetry'
import { useSecureEnvironments } from '@/hooks/useSecureEnvironments'
import { TaskEditor, type EditorProps } from './TaskEditor'

type EditMode = 'edit' | 'duplicate' | 'advanced'

function Actions({
  task,
  edit,
  remove,
}: {
  task: Task
  edit: (mode: EditMode) => void
  remove: () => void
}) {
  const { label: l } = useLabels()
  const run = pending(task)
  const change = (c: Change) =>
    void schedules(c).catch((e) => toast.error(String(e)))
  const target = targetOf(task)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={l('options')}
          variant="ghost"
          size="icon"
          className="text-muted-foreground"
        >
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="composer-menu scheduled-menu min-w-40"
      >
        <DropdownMenuItem
          disabled={!!run}
          onSelect={() => change({ kind: 'run', taskId: task.id })}
        >
          <Play />
          {l('run')}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!!run} onSelect={() => edit('edit')}>
          <Pencil />
          {l('edit')}
        </DropdownMenuItem>
        {stateOf(task) !== 'done' && (
          <DropdownMenuItem
            onSelect={() =>
              change({ kind: 'pause', ...target, paused: !task.paused })
            }
          >
            {task.paused ? <Play /> : <Pause />}
            {l(task.paused ? 'resume' : 'pause')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => edit('duplicate')}>
          <Copy />
          {l('duplicate')}
        </DropdownMenuItem>
        <DropdownMenuItem
          variant="destructive"
          disabled={!!run && run.status !== 'queued'}
          onSelect={remove}
        >
          <Trash2 />
          {l('delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function TaskDetails({
  task,
  close,
  edit,
  remove,
}: {
  task: Task
  close: () => void
  edit: (mode: EditMode) => void
  remove: () => void
}) {
  const { label: l, stamp, summary } = useLabels()
  const nav = useNavigate()
  const threads = useThreads((st) => st.threads)
  const unread = useThreadReadStatus((st) => st.unreadThreads)
  const d = task.draft
  const secure = useSecureEnvironments(
    (st) => d.projectId && st.environments[d.projectId]
  )
  const folder = secure
    ? (secure.folders.find((f) => f.canEdit) ?? secure.folders[0])?.path
    : d.cwd
  const [reading, read] = useState<string>()
  const report = task.runs.find((run) => run.id === reading)
  if (report)
    return (
      <RunReport
        key={report.id}
        run={report}
        zone={d.schedule.zone}
        close={() => read(undefined)}
      />
    )
  return (
    <Dialog open onOpenChange={(v) => !v && close()}>
      <ScheduleDialogContent className="!max-w-[min(560px,90vw)]">
        <DialogTitle className="flex items-start gap-2 pr-8 font-semibold leading-snug tracking-tight">
          <Scheduled size={21} className="shrink-0" />
          <span className="min-w-0">{d.title}</span>
        </DialogTitle>
        <p className="management-panel whitespace-pre-wrap text-sm p-4 max-h-52 overflow-y-auto">
          {d.prompt}
        </p>
        <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-x-3 gap-y-2 text-sm [&_dt]:text-muted-foreground [&_dd]:text-right">
          <dt>{l('schedule')}</dt>
          <dd>
            {summary(d.schedule)} · {d.schedule.zone}
          </dd>
          <dt>{l('next')}</dt>
          <dd>
            {task.next ? stamp(task.next, d.schedule.zone) : l(stateOf(task))}
          </dd>
          <dt>{l('folder')}</dt>
          <dd className="truncate" title={folder}>
            {folder || l('default')}
          </dd>
          <dt>{l('model')}</dt>
          <dd className="truncate" title={d.model}>
            {d.model}
          </dd>
          <dt>{l('access')}</dt>
          <dd>
            {d.auto ? 'Auto' : 'Manual'} · {l(d.newChat ? 'fresh' : 'shared')}
          </dd>
        </dl>
        <div className="flex items-center flex-wrap gap-2">
          <Button
            disabled={!!pending(task)}
            onClick={() =>
              void schedules({ kind: 'run', taskId: task.id }).catch((e) =>
                toast.error(String(e))
              )
            }
          >
            <Play />
            {l('run')}
          </Button>
          <Button
            variant="secondary"
            disabled={!!pending(task)}
            onClick={() => edit('edit')}
          >
            {l('edit')}
          </Button>
          <Button
            variant="secondary"
            className="max-w-full"
            disabled={!!pending(task)}
            onClick={() => edit('advanced')}
          >
            <span className="truncate">{l('advanced')}</span>
          </Button>
          <Actions task={task} edit={edit} remove={remove} />
        </div>
        {!secure && d.cwd && task.runs[0]?.folderUnavailable && (
          <FolderRetry key={task.runs[0].id + task.revision} task={task} />
        )}
        <h3 className="mt-1 font-semibold tracking-tight">{l('history')}</h3>
        <div className="management-panel px-4 py-1 max-h-64 overflow-auto text-sm">
          {!task.runs.length && (
            <p className="py-3 text-muted-foreground">{l('noHistory')}</p>
          )}
          {task.runs.map((r) => {
            const threadId = r.threadId
            // History is newest first. Show one reminder per chat, even for recurring runs.
            const showUnread =
              threadId &&
              unread[threadId] &&
              task.runs.find((run) => run.threadId === threadId) === r
            return (
              <div
                key={r.id}
                className="flex flex-wrap items-center gap-2 py-2.5"
              >
                <div className="min-w-0 flex-1 basis-32">
                  <div
                    className={r.status === 'failed' ? 'text-destructive' : ''}
                  >
                    {l(r.original ? 'originalReport' : r.status)}
                  </div>
                  <div className="text-muted-foreground text-xs">
                    {stamp(r.due, d.schedule.zone)}{' '}
                    {r.manual && ' · ' + l('manual')}
                  </div>
                  {r.error && (
                    <p className="break-words text-xs text-destructive">
                      {r.error}
                    </p>
                  )}
                </div>
                {r.hasReport && (
                  <Button variant="secondary" onClick={() => read(r.id)}>
                    {l('viewReport')}
                  </Button>
                )}
                {threadId && threads[threadId] && (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      useChatMode.getState().select('agent', threadId)
                      close()
                      void nav({ to: '/agent/$threadId', params: { threadId } })
                    }}
                  >
                    {showUnread && <UnreadThreadDot />}
                    {l('open')}
                  </Button>
                )}
              </div>
            )
          })}
        </div>
      </ScheduleDialogContent>
    </Dialog>
  )
}

export function ScheduledPage() {
  const { label: l, summary, stamp, day } = useLabels()
  const { tasks, error, loaded } = useSchedules()
  const unread = useThreadReadStatus((st) => st.unreadThreads)
  const [query, search] = useState('')
  const [filter, setFilter] = useState('all')
  const [detail, show] = useState(() => window.location.hash.slice(1))
  const task = tasks.find((t) => t.id === detail)
  const [editor, setEditor] = useState<Omit<EditorProps, 'close'>>()
  const [deleting, confirm] = useState<Task>()
  const rows = tasks
    .filter(
      (t) =>
        (filter === 'all' || stateOf(t) === filter) &&
        (t.draft.title + ' ' + t.draft.prompt)
          .toLocaleLowerCase()
          .includes(query.trim().toLocaleLowerCase())
    )
    .sort((a, b) => (a.next ?? Infinity) - (b.next ?? Infinity))
  const controls = (t: Task) => ({
    task: t,
    edit: (mode: EditMode) => {
      show('')
      setEditor({
        initial: t.draft,
        ...(mode !== 'duplicate' && targetOf(t)),
        openAdvanced: mode === 'advanced',
      })
    },
    remove: () => {
      show('')
      confirm(t)
    },
  })
  const examples = [
    {
      key: 'morning',
      icon: Sunrise,
      days: l('weekdays'),
      weekdays: [1, 2, 3, 4, 5],
    },
    { key: 'weeklyReport', icon: CalendarDays, days: day(5), weekdays: [5] },
  ]
  const exampleTime = '09:00'
  const startExample = (key: string, weekdays: number[]) => {
    const draft = blankDraft()
    setEditor({
      initial: {
        ...draft,
        title: l(key),
        prompt: l(key === 'morning' ? 'morningPrompt' : 'weeklyPrompt'),
        schedule: {
          ...draft.schedule,
          frequency: 'weekly',
          interval: 1,
          time: exampleTime,
          weekdays,
        },
      },
    })
  }
  const empty = loaded && !tasks.length && !error
  return (
    <main className="management-page scheduled-ui scheduled-page flex h-svh w-full min-w-0 flex-col">
      <HeaderPage>
        <div className="flex items-center flex-wrap gap-2">
          <h1 className="management-title mr-auto">{l('title')}</h1>
          {!empty && (
            <>
              <label className="scheduled-search management-field flex items-center gap-2 h-(--control-height) px-3 text-muted-foreground w-52 min-w-0 focus-within:ring-2 focus-within:ring-ring">
                <Search size={16} className="shrink-0" />
                <input
                  type="search"
                  className="bg-transparent outline-none! w-full min-w-0 text-sm text-foreground"
                  placeholder={l('search')}
                  aria-label={l('search')}
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={l('filter') + ' · ' + l(filter)}
                    className="max-w-[35%]"
                  >
                    <ListFilter />
                    <span className="truncate">{l(filter)}</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  className="composer-menu scheduled-menu min-w-36"
                >
                  {['all', 'active', 'paused', 'done'].map((k) => (
                    <DropdownMenuItem key={k} onSelect={() => setFilter(k)}>
                      <Check className={filter === k ? '' : 'invisible'} />
                      {l(k)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button onClick={() => setEditor({ initial: blankDraft() })}>
                <Plus />
                {l('add')}
              </Button>
            </>
          )}
        </div>
      </HeaderPage>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-2 pb-6">
        {error && (
          <p role="alert" className="text-destructive wrap-anywhere">
            {error}
          </p>
        )}
        {!!rows.length && (
          <div className="management-panel">
            <div
              aria-hidden="true"
              className="scheduled-columns mr-[calc(var(--control-height)+8px)] pt-3 pb-1 text-xs font-medium text-muted-foreground"
            >
              <span>{l('task')}</span>
              <span>{l('next')}</span>
              <span>{l('schedule')}</span>
            </div>
            {rows.map((t) => {
              const s = t.draft.schedule
              const latest = t.runs[0]
              const status = latest?.status
              const previous =
                latest &&
                [
                  l(latest.original ? 'originalReport' : 'previousRun'),
                  stamp(latest.due, s.zone),
                  l(latest.folderUnavailable ? 'lostFolder' : status),
                ].join(' · ')
              return (
                <div
                  key={t.id}
                  className="management-tile flex items-center rounded-[14px] pr-[8px]"
                >
                  <button
                    type="button"
                    className="scheduled-columns py-3 min-w-0 flex-1 rounded-[14px] cursor-pointer text-sm"
                    onClick={() => show(t.id)}
                  >
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 font-medium">
                        {hasUnreadMessages(t, unread) && <UnreadThreadDot />}
                        <span
                          className="min-w-0 truncate"
                          title={t.draft.title}
                        >
                          {t.draft.title}
                        </span>
                      </span>
                      <span
                        title={previous}
                        className={
                          'block truncate text-xs mt-0.5 ' +
                          (status === 'failed'
                            ? 'text-destructive'
                            : 'text-muted-foreground')
                        }
                      >
                        {previous || t.draft.prompt}
                      </span>
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      <span data-column-label className="hidden">
                        {l('next')} ·{' '}
                      </span>
                      {t.next ? stamp(t.next, s.zone) : l(stateOf(t))}
                    </span>
                    <span title={s.zone} className="text-muted-foreground">
                      <span data-column-label className="hidden">
                        {l('schedule')} ·{' '}
                      </span>
                      {summary(s)}
                    </span>
                  </button>
                  <Actions {...controls(t)} />
                </div>
              )
            })}
          </div>
        )}
        {loaded && !rows.length && !!tasks.length && (
          <p className="py-16 text-center text-muted-foreground">
            {l('noResults')}
          </p>
        )}
        {empty && (
          <div className="m-auto flex w-full max-w-[560px] flex-col items-center text-center pb-12">
            <Scheduled size={42} className="mb-4 text-muted-foreground" />
            <h2 className="text-2xl font-semibold tracking-tight">
              {l('empty')}
            </h2>
            <p className="mt-1.5 text-sm text-muted-foreground">{l('hint')}</p>
            <Button
              size="lg"
              className="mt-5"
              onClick={() => setEditor({ initial: blankDraft() })}
            >
              <Plus />
              {l('when')}
            </Button>
            <div className="mt-8 grid w-full grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-3">
              {examples.map(({ key, icon: Icon, days, weekdays }) => (
                <button
                  key={key}
                  type="button"
                  className="management-panel management-tile flex items-center gap-3 px-4 py-4 text-left cursor-pointer"
                  onClick={() => startExample(key, weekdays)}
                >
                  <Icon className="size-5 shrink-0" strokeWidth={1.6} />
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    <span className="block font-medium">{l(key)}</span>
                    <span className="block mt-0.5 text-xs text-muted-foreground">
                      {days} · {exampleTime}
                    </span>
                  </span>
                  <ChevronRight
                    className="shrink-0 text-muted-foreground"
                    size={16}
                  />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      {editor && <TaskEditor {...editor} close={() => setEditor(undefined)} />}
      {task && <TaskDetails {...controls(task)} close={() => show('')} />}
      {deleting && (
        <Dialog open onOpenChange={(v) => !v && confirm(undefined)}>
          <ScheduleDialogContent>
            <DialogTitle className="pr-8 font-semibold leading-snug tracking-tight">
              {deleting.draft.title}
            </DialogTitle>
            <p>{l('confirm')}</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => confirm(undefined)}>
                {l('cancel')}
              </Button>
              <Button
                variant="destructive"
                onClick={() =>
                  void schedules({ kind: 'delete', ...targetOf(deleting) })
                    .then(() => confirm(undefined))
                    .catch((e) => toast.error(String(e)))
                }
              >
                {l('delete')}
              </Button>
            </div>
          </ScheduleDialogContent>
        </Dialog>
      )}
    </main>
  )
}
