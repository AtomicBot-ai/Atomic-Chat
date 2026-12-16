import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  CalendarClock,
  CalendarDays,
  Clock3,
  Copy,
  Ellipsis,
  ListFilter,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { UnreadThreadDot } from '@/components/left-sidebar/ThreadStatusDot'
import { Button } from '@/components/ui/button'
import { Dialog, DialogTitle, DialogContent } from '@/components/ui/dialog'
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
  type Draft,
} from '@/lib/scheduled/store'
import { blankDraft } from '@/lib/scheduled/proposal'
import { stateOf, useLabels } from './use-schedule'
import { TaskEditor, type EditorProps } from './TaskEditor'

function Actions({
  task,
  edit,
  remove,
}: {
  task: Task
  edit: (dup: boolean) => void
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
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          disabled={!!run}
          onSelect={() => change({ kind: 'run', taskId: task.id })}
        >
          <Play />
          {l('run')}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!!run} onSelect={() => edit(false)}>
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
        <DropdownMenuItem onSelect={() => edit(true)}>
          <Copy />
          {l('duplicate')}
        </DropdownMenuItem>
        <DropdownMenuItem
          className="text-destructive"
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
  edit: (dup: boolean) => void
  remove: () => void
}) {
  const { label: l, stamp, summary } = useLabels()
  const nav = useNavigate()
  const threads = useThreads((st) => st.threads)
  const unread = useThreadReadStatus((st) => st.unreadThreads)
  const d = task.draft
  return (
    <Dialog open onOpenChange={(v) => !v && close()}>
      <DialogContent className="rounded-3xl !max-w-[min(38rem,90vw)]">
        <DialogTitle className="break-words pr-8">{d.title}</DialogTitle>
        <p className="whitespace-pre-wrap text-sm break-words max-h-52 overflow-y-auto">
          {d.prompt}
        </p>
        <div className="space-y-1 text-sm text-muted-foreground break-words">
          <div>
            {summary(d.schedule)} · {d.schedule.zone}
          </div>
          {task.next && (
            <div>
              {l('next')} · {stamp(task.next, d.schedule.zone)}
            </div>
          )}
          <div>
            {d.model} · {d.auto ? 'Auto' : 'Manual'} ·{' '}
            {l(d.newChat ? 'fresh' : 'shared')}
          </div>
        </div>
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
            onClick={() => edit(false)}
          >
            {l('edit')}
          </Button>
          <Actions task={task} edit={edit} remove={remove} />
        </div>
        <h3 className="border-t pt-4 font-medium">{l('history')}</h3>
        <div className="divide-y max-h-64 overflow-auto text-sm">
          {!task.runs.length && (
            <p className="text-muted-foreground">{l('noHistory')}</p>
          )}
          {task.runs.map((r) => {
            const threadId = r.threadId
            // History is newest first. Show one reminder per chat, even for recurring runs.
            const showUnread =
              threadId &&
              unread[threadId] &&
              task.runs.find((run) => run.threadId === threadId) === r
            return (
              <div key={r.id} className="flex items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div
                    className={r.status === 'failed' ? 'text-destructive' : ''}
                  >
                    {l(r.status)}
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
      </DialogContent>
    </Dialog>
  )
}

export function ScheduledPage() {
  const { label: l, summary, stamp } = useLabels()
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
    edit: (dup: boolean) => {
      show('')
      setEditor({ initial: t.draft, ...(!dup && targetOf(t)) })
    },
    remove: () => {
      show('')
      confirm(t)
    },
  })
  const add = (example?: string) => {
    const d: Draft = blankDraft()
    if (example) {
      d.title = l(example)
      d.prompt = l(example === 'morning' ? 'morningPrompt' : 'weeklyPrompt')
      d.schedule.frequency = 'weekly'
      if (example === 'weeklyReport') d.schedule.weekdays = [5]
    }
    setEditor({ initial: d })
  }
  const columns =
    'grid grid-cols-[minmax(0,2fr)_minmax(0,1.05fr)_minmax(0,1fr)] items-center gap-4 text-left px-3'
  return (
    <main className="size-full overflow-y-auto px-6 py-7 lg:p-10">
      <div className="mx-auto max-w-[90rem]">
        <header className="flex items-center flex-wrap gap-3 mb-5">
          <h1 className="text-2xl font-semibold mr-auto">{l('title')}</h1>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={l('filter')}
                className={
                  filter === 'all' ? 'text-muted-foreground' : 'bg-muted'
                }
              >
                <ListFilter />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {['all', 'active', 'paused', 'done'].map((k) => (
                <DropdownMenuItem
                  key={k}
                  className={filter === k ? 'bg-muted' : ''}
                  onSelect={() => setFilter(k)}
                >
                  {l(k)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <label className="flex gap-2 items-center border bg-background rounded-full py-1.5 px-3 text-muted-foreground w-52">
            <Search className="size-4 shrink-0" />
            <input
              className="bg-transparent outline-none w-full min-w-0 text-sm text-foreground"
              placeholder={l('search')}
              aria-label={l('search')}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <Button size="lg" onClick={() => add()}>
            <Plus />
            {l('add')}
          </Button>
        </header>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {!!rows.length && (
          <div className={columns + ' mr-9 pb-3 text-xs text-muted-foreground'}>
            <span>{l('task')}</span>
            <span>{l('next')}</span>
            <span>{l('schedule')}</span>
          </div>
        )}
        <div className="divide-y">
          {rows.map((t) => {
            const s = t.draft.schedule
            const status = t.runs[0]?.status
            return (
              <div key={t.id} className="py-1">
                <div className="flex items-center hover:bg-muted/70 rounded-xl">
                  <button
                    type="button"
                    className={
                      columns + ' py-4 min-w-0 flex-1 cursor-pointer text-sm'
                    }
                    onClick={() => show(t.id)}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-medium">
                        {hasUnreadMessages(t, unread) && <UnreadThreadDot />}
                        <span className="min-w-0 truncate">{t.draft.title}</span>
                      </div>
                      {status && status !== 'completed' && (
                        <div
                          className={
                            'text-xs mt-1 ' +
                            (status === 'failed'
                              ? 'text-destructive'
                              : 'text-muted-foreground')
                          }
                        >
                          {l(status)}
                        </div>
                      )}
                    </div>
                    <span className="text-muted-foreground tabular-nums">
                      {t.next ? stamp(t.next, s.zone) : l(stateOf(t))}
                    </span>
                    <span title={s.zone} className="text-muted-foreground">
                      {summary(s)}
                    </span>
                  </button>
                  <Actions {...controls(t)} />
                </div>
              </div>
            )
          })}
        </div>
        {loaded &&
          !rows.length &&
          (tasks.length ? (
            <p className="py-16 text-center text-muted-foreground">
              {l('noResults')}
            </p>
          ) : (
            <div className="mx-auto max-w-xl text-center pt-20">
              <CalendarClock
                className="mx-auto size-9 mb-4 text-muted-foreground"
                strokeWidth={1.5}
              />
              <h2 className="text-xl font-medium">{l('empty')}</h2>
              <p className="mt-2 text-sm text-muted-foreground">{l('hint')}</p>
              <div className="flex justify-center gap-2 flex-wrap mt-6">
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => add('morning')}
                >
                  <Clock3 />
                  {l('morning')}
                </Button>
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => add('weeklyReport')}
                >
                  <CalendarDays />
                  {l('weeklyReport')}
                </Button>
              </div>
            </div>
          ))}
        {editor && (
          <TaskEditor {...editor} close={() => setEditor(undefined)} />
        )}
        {task && <TaskDetails {...controls(task)} close={() => show('')} />}
        {deleting && (
          <Dialog open onOpenChange={(v) => !v && confirm(undefined)}>
            <DialogContent>
              <DialogTitle className="break-words pr-6">
                {deleting.draft.title}
              </DialogTitle>
              <p>{l('confirm')}</p>
              <div className="flex justify-end gap-2">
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
            </DialogContent>
          </Dialog>
        )}
      </div>
    </main>
  )
}
