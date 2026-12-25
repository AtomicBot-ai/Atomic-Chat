import { invoke } from '@tauri-apps/api/core'
import { create } from 'zustand'

export type Schedule = {
  date: string
  time: string
  zone: string
  interval: number
  weekdays: number[]
  frequency: 'once' | 'hourly' | 'daily' | 'weekly' | 'monthly'
}
export type Draft = {
  title: string
  prompt: string
  approvedPlan?: string
  schedule: Schedule
  provider: string
  model: string
  projectId?: string | null
  cwd: string
  effort?: string | null
  auto: boolean
  newChat: boolean
  notify: 'all' | 'errors' | 'off'
  tools: boolean
  skills: boolean
  mutedSkills?: string[]
  mutedServers?: string[]
  disabledTools?: string[]
}
export type Report = {
  text: string
  files: { name: string; content: string }[]
}
export type InitialReport = {
  threadId: string
  completed: number
  report: Report
}
export const readReport = (runId: string) =>
  invoke<Report>('scheduled_report', { runId })

export type Run = {
  original?: boolean
  hasReport?: boolean
  folderUnavailable?: boolean
  id: string
  due: number
  status:
    | 'queued'
    | 'running'
    | 'waiting'
    | 'completed'
    | 'failed'
    | 'interrupted'
    | 'missed'
  threadId?: string | null
  finished?: number | null
  error?: string | null
  manual: boolean
}
export type TaskResult =
  | { kind: 'counter'; value: number }
  | { kind: 'text'; value: string }
export type Task = {
  id: string
  revision: number
  draft: Draft
  paused: boolean
  lastResult?: TaskResult
  next: number | null
  threadId?: string | null
  runs: Run[]
}
type Book = { tasks: Task[]; receipts: Record<string, string> }
type Target = { taskId: string; revision: number }
export type Change =
  | ({
      kind: 'save'
      draft: Draft
      resetThread?: boolean
      expectedNext?: number
      initialReport?: InitialReport
      receipt?: string
    } & Partial<Target>)
  | ({ kind: 'pause'; paused: boolean; receipt?: string } & Target)
  | ({ kind: 'delete' } & Target)
  | { kind: 'run'; taskId: string }
  | ({ kind: 'retryFolder'; runId: string; cwd: string } & Target)
  | { kind: 'claim'; runId: string }
  | {
      kind: 'progress'
      runId: string
      threadId?: string
      status: Run['status']
      error?: string
      result?: TaskResult
      report?: Report
      folderUnavailable?: boolean
    }

export const useSchedules = create<Book & { error?: string; loaded: boolean }>(
  () => ({
    tasks: [],
    receipts: {},
    loaded: false,
  })
)
export const targetOf = (task: Task) => ({
  taskId: task.id,
  revision: task.revision,
})
export const preview = (schedule: Schedule) =>
  invoke<number | null>('scheduled_preview', { schedule })
let serial = 0
export async function schedules(change?: Change) {
  const request = ++serial
  try {
    const book = await invoke<Book>('scheduled_tasks', {
      change: change ?? null,
    })
    if (serial === request)
      useSchedules.setState({ ...book, loaded: true, error: undefined })
    return book
  } catch (error) {
    if (!change && serial === request)
      useSchedules.setState({ error: String(error) })
    throw error
  }
}
export function localDate(zone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  return ['year', 'month', 'day']
    .map((k) => parts.find((p) => p.type === k)?.value)
    .join('-')
}
export function pending(task: Task) {
  return task.runs.find((r) =>
    ['queued', 'running', 'waiting'].includes(r.status)
  )
}

export function hasUnreadMessages(task: Task, unread: Record<string, true>) {
  // A task can reuse a chat or create a separate one for each run.
  return (
    (!!task.threadId && unread[task.threadId] === true) ||
    task.runs.some((run) => !!run.threadId && unread[run.threadId] === true)
  )
}
