import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useThreads } from '@/hooks/useThreads'
import { useAssistant } from '@/hooks/useAssistant'
import { useThreadManagementStore } from '@/hooks/useThreadManagement'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useAppState } from '@/hooks/useAppState'
import { getServiceHub } from '@/hooks/useServiceHub'
import { piModelAvailable } from '@/lib/pi/integrations'
import { heldModels } from '@/lib/model-lifecycle'
import { isPageOnScreen } from '@/lib/navigation'
import { notifyUnlessWatching } from '@/lib/notifications'
import { useThreadReadStatus } from '@/stores/thread-read-store'
import { isAnyChatBusy } from '@/stores/chat-session-store'
import { pendingModelSwitch } from '@/utils/switchModel'
import { ensureRemoteProviderReady } from '@/utils/ensureRemoteProviderReady'
import { isLocalProvider } from '@/utils/registerRemoteProvider'
import {
  reconnectAgent,
  recordCounterStep,
  sendAgent,
  usePiStore,
} from '@/stores/pi-agent-store'
import i18n from '@/i18n/setup'
import {
  pending,
  schedules,
  targetOf,
  type Run,
  type Task,
  type TaskResult,
} from './store'
import { resolveAgentWorkspaceRoot } from '@/services/agent/tauri'
import { captureReport } from './report'
import { counterStep, executionPrompt } from './execution'

function occupied() {
  const app = useAppState.getState()
  return (
    app.serverStatus === 'pending' ||
    app.loadingModel ||
    pendingModelSwitch() ||
    isAnyChatBusy() ||
    heldModels().length > 0 ||
    Object.values(usePiStore.getState().threads).some(
      (v) => v.streaming || v.starting || v.pendingPrompt
    )
  )
}

async function prepareThread(task: Task, localStep: boolean) {
  const d = task.draft
  const provider = useModelProvider.getState().getProviderByName(d.provider)
  if (
    !provider ||
    provider.active === false ||
    !piModelAvailable(
      provider,
      provider.models.find((m) => m.id === d.model)
    )
  )
    throw Error(i18n.t('chat:scheduled.unavailable'))
  if (!localStep && !isLocalProvider(d.provider))
    await ensureRemoteProviderReady(provider, getServiceHub())
  const project = d.projectId
    ? await useThreadManagementStore.getState().getProjectById(d.projectId)
    : undefined
  if (d.projectId && !project) throw Error(i18n.t('chat:scheduled.missing'))
  const threads = useThreads.getState()
  let thread = task.threadId ? threads.threads[task.threadId] : undefined
  if (
    task.threadId &&
    (!thread?.metadata?.agent ||
      thread.metadata.project?.id !== project?.id ||
      thread.metadata.agent.cwd !== d.cwd)
  )
    throw Error(i18n.t('chat:scheduled.missing'))
  if (!thread) {
    const { assistants, defaultAssistantId } = useAssistant.getState()
    thread = await threads.createThread(
      { id: d.model, provider: d.provider },
      d.title,
      assistants.find(
        (a) => a.id === (project?.assistantId ?? defaultAssistantId)
      ),
      project && {
        id: project.id,
        name: project.name,
        updated_at: project.updated_at,
      },
      false,
      { kind: 'agent', agent: { cwd: d.cwd }, scheduledTaskId: task.id },
      true
    )
    await threads.awaitThreadPersistence(thread.id)
  }
  const modes = useAgentMode.getState()
  // Respect a user tightening approval on the dedicated thread between runs.
  const manual = task.threadId && modes.approvalModes[thread.id] === 'manual'
  modes.setApprovalMode(thread.id, d.auto && !manual ? 'skip' : 'manual')
  return thread.id
}

// Pi acknowledges a prompt before its last tool call. Observe settlement and
// transcript persistence, including any intervening approval or question.
function settled(threadId: string, run: Run): Promise<Run['status']> {
  return new Promise((resolve, reject) => {
    let waiting = run.status === 'waiting'
    const check = () => {
      const v = usePiStore.getState().threads[threadId]
      if (!v) {
        unsubscribe()
        resolve('interrupted')
        return
      }
      if (v.starting || v.saving) return
      const input = v.dialogs.some((d) => d.awaitingInput)
      if (input !== waiting) {
        waiting = input
        void schedules({
          kind: 'progress',
          runId: run.id,
          status: input ? 'waiting' : 'running',
        }).catch(() => {})
      }
      if (v.streaming || v.dialogs.length || v.pendingPrompt) return
      unsubscribe()
      if (v.interrupted) resolve('interrupted')
      else if (v.error) reject(Error(v.error))
      else
        resolve(
          v.messages.at(-1)?.role === 'assistant' ? 'completed' : 'interrupted'
        )
    }
    const unsubscribe = usePiStore.subscribe(() => queueMicrotask(check))
    check()
  })
}

async function execute(task: Task, run: Run) {
  const d = task.draft
  let threadId = run.threadId ?? undefined
  let status: Run['status'] = 'interrupted'
  let error: string | undefined
  let folderUnavailable = false
  let result: TaskResult | undefined
  if (run.status === 'queued') await schedules({ kind: 'claim', runId: run.id })
  try {
    if (run.status === 'queued') {
      const step = await counterStep(task)
      if (d.cwd && !step) {
        try {
          await resolveAgentWorkspaceRoot(d.cwd)
        } catch {
          folderUnavailable = true
          throw Error(i18n.t('chat:scheduled.lostFolder'))
        }
      }
      threadId = await prepareThread(task, !!step)
      await schedules({
        kind: 'progress',
        runId: run.id,
        status: 'running',
        threadId,
      })
      if (step) {
        await recordCounterStep(threadId, run.id, step.expression, step.value)
        result = { kind: 'counter', value: step.value }
        status = 'completed'
      } else {
        await sendAgent(
          threadId,
          executionPrompt(task),
          undefined,
          i18n.t,
          'follow_up',
          false,
          d
        )
        status = await settled(threadId, run)
      }
    } else if (threadId) {
      // The webview was reloaded. Reattach without sending the prompt again.
      await reconnectAgent(threadId)
      if (usePiStore.getState().threads[threadId]?.streaming)
        status = await settled(threadId, run)
    }
  } catch (reason) {
    status = 'failed'
    error = String(reason)
  }
  const report =
    status === 'completed' && threadId
      ? result?.kind === 'counter'
        ? { text: String(result.value), files: [] }
        : captureReport(usePiStore.getState().threads[threadId]?.messages ?? [])
      : undefined
  if (report?.text && !result && !d.newChat)
    result = {
      kind: 'text',
      value: Array.from(report.text).slice(0, 2048).join(''),
    }
  await schedules({
    kind: 'progress',
    runId: run.id,
    status,
    error,
    result,
    report,
    folderUnavailable,
  })
  const watching = !!threadId && isPageOnScreen('/agent/' + threadId)
  if (threadId && !watching) useThreadReadStatus.getState().markUnread(threadId)
  if (d.notify === 'all' || (d.notify === 'errors' && status !== 'completed'))
    notifyUnlessWatching(watching, i18n.t('chat:scheduled.' + status), d.title)
}

let draining = false
async function drain() {
  if (draining) return
  draining = true
  try {
    for (;;) {
      const { tasks } = await schedules()
      const queue = tasks
        .flatMap((task) => {
          const run = pending(task)
          return run ? [{ task, run }] : []
        })
        .sort(
          (a, b) =>
            Number(a.run.status === 'queued') -
              Number(b.run.status === 'queued') || a.run.due - b.run.due
        )
      if (!queue.length) return
      const { task, run } = queue[0]
      if (run.status === 'queued') {
        if (occupied()) return
        const media = getServiceHub().diffusion()
        if (media.isSupported()) {
          const s = await media.getStatus()
          if (s.activeJob || s.activeVideoJob || s.model.state === 'loading')
            return
        }
        if (occupied()) return
      }
      await execute(task, run)
    }
  } finally {
    draining = false
  }
}

export function startScheduler() {
  if (getCurrentWindow().label !== 'main') return () => {}
  let stopped = false
  const wake = () => {
    if (!stopped)
      void drain().catch((e) => console.warn('Schedule dispatch failed', e))
  }
  const refresh = () => {
    if (!stopped)
      void schedules()
        .then(wake)
        .catch(() => {})
  }
  const listeners = [
    listen('scheduled-tasks-ready', wake),
    listen('scheduled-tasks-changed', refresh),
  ]
  const unsubscribe = useThreads.subscribe((state, previous) => {
    if (state.threads === previous.threads) return
    const removed = Object.keys(previous.threads).filter(
      (id) => !state.threads[id]
    )
    if (removed.length)
      void schedules()
        .then(async (book) => {
          for (const task of book.tasks) {
            if (
              task.threadId &&
              removed.includes(task.threadId) &&
              !task.paused
            )
              await schedules({
                kind: 'pause',
                ...targetOf(task),
                paused: true,
              })
          }
        })
        .catch(() => {})
  })
  wake()
  return () => {
    stopped = true
    unsubscribe()
    for (const p of listeners) void p.then((off) => off())
  }
}
