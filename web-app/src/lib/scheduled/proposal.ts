import { useToolAvailable } from '@/hooks/useToolAvailable'
import { localStorageKey } from '@/constants/localStorage'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useThreads } from '@/hooks/useThreads'
import { servedModel } from '@/utils/servedModel'
import { piModelAvailable } from '@/lib/pi/integrations'
import { piEffort } from '@/lib/pi/effort'
import {
  localDate,
  preview,
  schedules,
  targetOf,
  type Draft,
  type Schedule,
  type Task,
} from './store'

export function blankDraft(
  threadId?: string,
  sourceModel?: ThreadModel
): Draft {
  const thread = threadId ? useThreads.getState().threads[threadId] : undefined
  const { selectedModel, selectedProvider, getProviderByName } =
    useModelProvider.getState()
  const pin =
    thread?.model ??
    (selectedModel && { id: selectedModel.id, provider: selectedProvider })
  const server = servedModel()
  const choices = [
    pin,
    server && { id: server.model, provider: server.provider },
  ]
  const match =
    sourceModel ??
    choices.find((p) => {
      if (!p) return false
      const provider = getProviderByName(p.provider)
      return (
        provider?.active !== false &&
        piModelAvailable(
          provider,
          provider?.models.find((m) => m.id === p.id)
        )
      )
    })
  const provider = match?.provider ?? ''
  const model = match?.id ?? ''
  const chosen = getProviderByName(provider)?.models.find((m) => m.id === model)
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const modes = useAgentMode.getState()
  const access = useToolAvailable.getState()
  return {
    title: '',
    prompt: '',
    model,
    provider,
    effort: chosen ? piEffort(provider, chosen).level : undefined,
    projectId: thread?.metadata?.project?.id,
    cwd: thread?.metadata?.agent?.cwd ?? '',
    schedule: {
      frequency: 'daily',
      date: localDate(zone),
      zone,
      time: '09:00',
      interval: 1,
      weekdays: [1, 2, 3, 4, 5],
    },
    auto:
      ((threadId && modes.approvalModes[threadId]) ||
        modes.getDraftApprovalMode()) === 'skip',
    newChat: false,
    notify: 'all',
    tools: true,
    skills: true,
    ...(threadId && {
      mutedSkills: access.mutedSkills[threadId] ?? [],
      mutedServers: access.getMutedServersForThread(threadId),
      disabledTools: access.getDisabledToolsForThread(threadId),
    }),
  }
}

export type Proposal = {
  receipt: string
  example?: string
  action: 'create' | 'update' | 'pause' | 'resume'
  taskId?: string
  revision?: number
  draft: Draft
}
// Only a receipt travels through the model transcript. Keep unconfirmed cards
// local and bounded, including the folder, permissions and edited instructions.
export function readCards(): Proposal[] {
  try {
    const cards = JSON.parse(
      localStorage.getItem(localStorageKey.scheduleCards) ?? '[]'
    )
    return Array.isArray(cards) ? cards : []
  } catch {
    return []
  }
}

export function forgetCard(receipt: string) {
  const cards = readCards()
  const pending = cards.filter((c) => c.receipt !== receipt)
  if (pending.length !== cards.length)
    localStorage.setItem(localStorageKey.scheduleCards, JSON.stringify(pending))
}

type Request = Partial<Schedule> & {
  action?: string
  taskId?: string
  title?: string
  prompt?: string
}
export function propose(
  input: Request,
  base: Draft,
  task?: Task,
  now = new Date()
): Proposal {
  const { action } = input
  if (
    action !== 'create' &&
    action !== 'update' &&
    action !== 'pause' &&
    action !== 'resume'
  )
    throw Error('Invalid action')
  if (action !== 'create' && !task)
    throw Error('List tasks first and supply a valid taskId')
  const draft = structuredClone(task?.draft ?? base)
  if (action === 'create' || action === 'update') {
    // An hourly interval is already a complete schedule. Anchor it to
    // this minute so the next slot is one full period away.
    if (action === 'create' && input.frequency === 'hourly' && !input.time) {
      const zone = input.zone || draft.schedule.zone
      draft.schedule.date = localDate(zone, now)
      draft.schedule.time = new Intl.DateTimeFormat('en-GB', {
        timeZone: zone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(now)
    }
    if (
      action === 'create' &&
      (!input.frequency ||
        (!input.time && input.frequency !== 'hourly') ||
        (input.frequency === 'once' && !input.date))
    )
      throw Error('Ask for a schedule and time')
    if (typeof input.prompt === 'string') draft.prompt = input.prompt.trim()
    if (task && draft.prompt !== task.draft.prompt) delete draft.approvedPlan
    if (!draft.prompt) throw Error('Ask what the agent should do')
    if (typeof input.title === 'string') draft.title = input.title.trim()
    draft.title ||= draft.prompt.slice(0, 80)
    if (input.zone && !task && !input.date)
      draft.schedule.date = localDate(input.zone, now)
    if (input.frequency && input.frequency !== draft.schedule.frequency)
      draft.schedule.interval = 1
    if (
      input.frequency === 'weekly' &&
      !input.weekdays?.length &&
      task?.draft.schedule.frequency !== 'weekly'
    )
      throw Error('Specify weekdays')
    for (const key of [
      'frequency',
      'date',
      'time',
      'zone',
      'interval',
      'weekdays',
    ] as const) {
      if (input[key] !== undefined)
        Object.assign(draft.schedule, { [key]: input[key] })
    }
  }
  return {
    receipt: crypto.randomUUID(),
    action,
    draft,
    ...(task && targetOf(task)),
  }
}

/** Tool execution only prepares a card. Only the user's click can mutate the book. */
export async function scheduleRequest(
  threadId: string,
  input: Request,
  example?: string
) {
  const base = blankDraft(threadId)
  const { tasks } = await schedules()
  const visible = tasks.filter(
    (t) => (t.draft.projectId ?? null) === (base.projectId ?? null)
  )
  if (input.action === 'list')
    return JSON.stringify(
      visible.map((t) => ({
        taskId: t.id,
        title: t.draft.title,
        schedule: t.draft.schedule,
        paused: t.paused,
        next: t.next,
      }))
    )
  const task =
    input.action === 'create'
      ? undefined
      : visible.find((t) => t.id === input.taskId)
  const proposal = propose(input, base, task)
  // Preview text stays on the draft card and never becomes model history.
  if (example) proposal.example = example
  if (proposal.action !== 'pause' && !(await preview(proposal.draft.schedule)))
    throw Error('Choose a time in the future')
  localStorage.setItem(
    localStorageKey.scheduleCards,
    JSON.stringify([proposal, ...readCards().slice(0, 49)])
  )
  return JSON.stringify({
    message: 'Draft only. The user must confirm the schedule card.',
    scheduledProposal: proposal.receipt,
  })
}
