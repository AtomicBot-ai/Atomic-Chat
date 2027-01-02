import { piAttachments, promptWithFiles } from '@/lib/pi/attachments'
import { useToolAvailable } from '@/hooks/useToolAvailable'
import {
  loadInstalled,
  selectedPackageIds,
  usePackageSelection,
  recordPackageCommands,
  type PackageCommand,
} from '@/stores/pi-packages'
import {
  capturePiMessage,
  capturePiStreamInterruption,
  capturePiFailure,
  finishPiRun,
  observePiEvent,
} from '@/lib/pi/telemetry'
import { queuedCapture } from '@/lib/telemetry-queue'
import i18n from '@/i18n/setup'
import { isPageOnScreen } from '@/lib/navigation'
import {
  savedAgentInput,
  setAgentInputStatus,
  type SavedQuestions,
} from './agent-input-status'
import { dialogQuestions } from '@/lib/pi/questions'
import { writtenQuestions } from '@/lib/pi/written-questions'
import { notifyUnlessWatching } from '@/lib/notifications'
import {
  reconcileQueue,
  type Delivery,
  type QueuedPrompt,
} from '@/lib/pi/queue'
import {
  directSchedule,
  scheduleTurn,
  withScheduleTurns,
} from '@/lib/scheduled/direct'
import type { Draft as ScheduledDraft } from '@/lib/scheduled/store'
import { scheduleDialog } from '../../../src-tauri/src/core/pi_agent/extension/schedule'
import {
  holdModel,
  pendingModelStart,
  shareModelStart,
  type ModelHold,
} from '@/lib/model-lifecycle'
import { MODEL_LOAD_WATCHDOG_MS, withTimeout } from '@/lib/utils'
import { servedDeepSeek } from '@/lib/atomic-engine-check'
import { findAtomicModel, hasR2, isAtomicDeepSeek, isDeepSeek1214 } from '@/lib/atomic-engine-model-id'
import { withDraftWatchdog } from '@/lib/model-load-watchdog'
import { pendingModelSwitch } from '@/utils/switchModel'
import { piEffort } from '@/lib/pi/effort'
import { toast } from 'sonner'
import { create } from 'zustand'
import type { UIMessage } from 'ai'
import { MessageStatus, type ThreadMessage } from '@janhq/core'
import {
  getSamplingParamsForThread,
  resolveAssistantForThread,
} from '@/lib/samplingParams'
import { modelSamplingParams } from '@/lib/model-sampling'
import { RUN_SETTINGS_SAMPLING_KEYS } from '@/lib/sampling-defaults'
import { renderInstructions } from '@/lib/instructionTemplate'
import { usePrompt } from '@/hooks/usePrompt'
import { useThreads } from '@/hooks/useThreads'
import { getServiceHub } from '@/hooks/useServiceHub'
import { useAgentMode } from '@/hooks/useAgentMode'
import { resolveAgentWorkspaceRoot } from '@/services/agent/tauri'
import { comparablePath } from '@/lib/agent-file-links'
import { isAbsoluteAgentPath, workspacePathKey } from '@/lib/agent-path'
import { useLocalApiServer } from '@/hooks/useLocalApiServer'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useAppState } from '@/hooks/useAppState'
import type { InitialMessageFile } from '@/hooks/useInitialMessage'
import {
  extractContentPartsFromUIMessage,
  convertThreadMessagesToUIMessages,
} from '@/lib/messages'
import {
  servedModel,
  ensureServedModelRunning,
  loadServedModel,
} from '@/utils/servedModel'
import { isLocalProvider } from '@/utils/registerRemoteProvider'
import { startLocalApiServer } from '@/utils/localApiServerControl'
import { getModelContextLength } from '@/utils/apiServerCapacity'
import { requireAgentContextWindow } from '@/lib/agent-context-window'
import { contextResizeMode } from '@/lib/context-support'
import { resolveMcpAutoApprove } from '@/lib/mcp-approval'
import {
  connectorEnabled,
  piConnectors,
  piModelAvailable,
} from '@/lib/pi/integrations'
import { INTEGRATION_AGENTS } from '@/constants/integrations'
import {
  callPi,
  startPi,
  replyPi,
  attachPi,
  splashAgentCapabilities,
  servedSessionWindow,
  cloneSnapshot,
  persistAgentClone,
} from '@/services/pi-agent/tauri'
import {
  groupPiSteps,
  historyFromEntries,
  keepPiPartial,
  messageToUi,
  piInterruption,
  type PiInterruption,
  piMessageTimestamp,
  planDocumentId,
  planMetadata,
  proposedPlan,
  reducePiEvent,
  type PiEvent,
  type Dialog,
  type Entry,
} from '@/lib/pi/protocol'

type Translate = (key: string, options?: Record<string, unknown>) => string
type View = {
  writtenQuestion?: ReturnType<typeof writtenQuestions>
  recoveredQuestion?: SavedQuestions
  dismissedQuestionAt?: number
  historyLoaded: boolean
  messages: UIMessage[]
  streaming: boolean
  // Only a user submission can start this sequence. A restored transcript,
  // a background schedule or a tool step must not trigger onboarding.
  interactiveReply?: 'waiting' | 'answered' | 'settled'
  fileRevision: number
  saving?: boolean
  interrupted?: boolean
  scheduledNotify?: ScheduledDraft['notify']
  cloning?: boolean
  executingPlan?: boolean
  pendingPrompt?: { text: string; files?: InitialMessageFile[] }
  starting: boolean
  error?: string
  dialogs: (Dialog & { awaitingInput?: boolean })[]
  failures: NonNullable<NonNullable<Thread['metadata']>['piFailures']>
  queue: QueuedPrompt[]
  sessionModel?: ThreadModel
  commands: string[]
  status?: string
  context?: {
    tokens: number | null
    contextWindow: number
    percent?: number | null
  }
}
export const emptyView: View = {
  historyLoaded: false,
  messages: [],
  streaming: false,
  fileRevision: 0,
  starting: false,
  dialogs: [],
  queue: [],
  failures: [],
  commands: [],
}
export const usePiStore = create<{ threads: Record<string, View> }>(() => ({
  threads: {},
}))
const current = (id: string) => usePiStore.getState().threads[id] ?? emptyView
// A menu can be open in a different window from the task's composer.
export const agentTaskActivity =
  typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function'
    ? new window.BroadcastChannel('atomic-agent-task-activity')
    : undefined

function canShowWrittenQuestion(view: View) {
  return (
    !view.pendingPrompt &&
    !view.streaming &&
    !view.starting &&
    !view.error &&
    !view.executingPlan &&
    !view.dialogs.length
  )
}

function pendingDialog(view: View) {
  return view.dialogs.find((dialog) => dialog.awaitingInput)
}

function writtenQuestionTime(view: View) {
  const last = view.messages.at(-1)
  return (
    view.recoveredQuestion?.writtenAt ??
    (view.writtenQuestion && last ? piMessageTimestamp(last) : undefined)
  )
}

function saveInput(id: string, view: View) {
  const dialog = pendingDialog(view)
  if (dialog) {
    const questions = dialogQuestions(dialog)
    setAgentInputStatus(
      id,
      questions
        ? { kind: 'questions', id: dialog.id, questions }
        : { kind: 'waiting', requestId: dialog.id }
    )
  } else if (view.recoveredQuestion) {
    setAgentInputStatus(id, view.recoveredQuestion)
  } else if (view.writtenQuestion) {
    const { message, questions } = view.writtenQuestion
    setAgentInputStatus(id, {
      kind: 'questions',
      id: message.id,
      writtenAt: writtenQuestionTime(view),
      questions,
    })
  } else if (view.dismissedQuestionAt !== undefined) {
    setAgentInputStatus(id, { kind: 'dismissed', at: view.dismissedQuestionAt })
  } else {
    setAgentInputStatus(id)
  }
}

export function dismissWrittenQuestion(id: string) {
  const view = current(id)
  update(id, {
    recoveredQuestion: undefined,
    dismissedQuestionAt: writtenQuestionTime(view),
  })
}

function update(id: string, change: Partial<View>, persistInput = true) {
  const previous = current(id)
  const next = { ...previous, ...change }
  if (next.recoveredQuestion || !canShowWrittenQuestion(next))
    next.writtenQuestion = undefined
  else if (
    next.messages !== previous.messages ||
    !canShowWrittenQuestion(previous) ||
    next.dismissedQuestionAt !== previous.dismissedQuestionAt
  ) {
    const last = next.messages.at(-1)
    next.writtenQuestion =
      last?.role === 'assistant' &&
      piMessageTimestamp(last) !== next.dismissedQuestionAt &&
      !proposedPlan(last)
        ? writtenQuestions(groupPiSteps(next.messages).at(-1))
        : undefined
  }
  if (
    persistInput &&
    (pendingDialog(previous)?.id !== pendingDialog(next)?.id ||
      previous.writtenQuestion?.message.id !==
        next.writtenQuestion?.message.id ||
      previous.recoveredQuestion !== next.recoveredQuestion ||
      previous.dismissedQuestionAt !== next.dismissedQuestionAt)
  )
    saveInput(id, next)
  usePiStore.setState((state) => ({
    threads: { ...state.threads, [id]: next },
  }))
  const busy = cloneBusy(next)
  if (busy !== cloneBusy(previous)) agentTaskActivity?.postMessage({ id, busy })
}
const saves = new Map<string, Promise<void>>()
const persisted = new Map<string, Map<string, string>>()
const generation = new Map<string, number>()
const modelHolds = new Map<string, ModelHold>()
function releaseModel(id: string) {
  modelHolds.get(id)?.release()
  modelHolds.delete(id)
}
function holdSessionModel(id: string, model: ThreadModel) {
  releaseModel(id)
  // Pi explicitly signals settlement, including after a long tool or approval wait.
  const hold = holdModel(model.provider, model.id, Infinity)
  modelHolds.set(id, hold)
}
const preparations = new Map<string, AbortController>()
export function recordPiError(
  id: string,
  reason: unknown,
  interruption?: PiInterruption
) {
  const view = current(id)
  const user = view.messages.findLast((message) => message.role === 'user')
  const timestamp = user ? piMessageTimestamp(user) : 0
  const afterUser = Number.isFinite(timestamp) ? timestamp : Date.now()
  const text = String(reason)
  const previous = view.historyLoaded
    ? view.failures
    : (useThreads.getState().threads[id]?.metadata?.piFailures ?? view.failures)
  const last = previous.at(-1)
  const failures =
    last?.afterUser === afterUser && last.text === text
      ? previous
      : [
          ...previous,
          { afterUser, text, ...(interruption && { interruption }) },
        ]
  update(id, { error: text, failures, starting: false })
  if (failures !== view.failures)
    useThreads
      .getState()
      .updateThread(id, { metadata: { piFailures: failures } })
}

function changedContext(id: string) {
  const { context, sessionModel } = current(id)
  if (!context || !sessionModel) return
  const { tokens, contextWindow } = context
  const store = useThreads.getState()
  const saved = store.threads[id]?.metadata?.piContext
  if (
    saved?.model.id === sessionModel.id &&
    saved.model.provider === sessionModel.provider &&
    saved.contextWindow === contextWindow &&
    saved.tokens === tokens
  )
    return
  return { model: sessionModel, tokens, contextWindow }
}

function persistContext(id: string) {
  const piContext = changedContext(id)
  if (piContext) useThreads.getState().updateThread(id, { metadata: { piContext } })
}

// A closed session's models.json may still have the old fallback (#500).
// A running Pi process reports its actual window and takes precedence.
function savedRemoteWindow(model?: ThreadModel) {
  if (model && !isLocalProvider(model.provider))
    return getModelContextLength(model.id, model.provider)
}

export async function openAgentHistory(id: string) {
  if (current(id).historyLoaded) return
  const rows = await getServiceHub().messages().fetchMessages(id)
  if (!current(id).historyLoaded) {
    const metadata = useThreads.getState().threads[id]?.metadata
    const saved = savedAgentInput(id)
    update(
      id,
      {
        dismissedQuestionAt: saved?.kind === 'dismissed' ? saved.at : undefined,
        historyLoaded: true,
        messages: convertThreadMessagesToUIMessages(rows),
        failures: (metadata?.piFailures ?? current(id).failures).map(
          (failure) =>
            !failure.interruption &&
            failure.text.includes('Stream ended without finish_reason')
              ? { ...failure, interruption: 'streamInterrupted' }
              : failure
        ),
        context: metadata?.piContext,
        sessionModel: metadata?.piContext?.model,
      },
      false
    )
  }
  if (!persisted.has(id)) {
    const imported = useThreads.getState().threads[id]?.metadata?.importedFrom
    // Both stores were seeded with identical text. Rewriting the whole JSONL
    // file once per unchanged row makes the first follow-up quadratic.
    const signatures = new Map<string, string>()
    for (const row of rows) {
      const part = imported && row.content?.length === 1 ? row.content[0] : undefined
      const message =
        part?.type === 'text' && part.text
          ? messageToUi(
              {
                role: row.role,
                timestamp: row.created_at,
                content: part.text.value,
              },
              row.id
            )
          : undefined
      signatures.set(row.id, message ? JSON.stringify(message) : '')
    }
    persisted.set(id, signatures)
  }
}

/** A numeric step is a local transcript turn, like a schedule card. Never
 * hand a pure calculation to a session with filesystem or shell access. */
export async function recordCounterStep(
  id: string,
  runId: string,
  expression: string,
  value: number
) {
  await openAgentHistory(id)
  const view = current(id)
  if (view.starting || view.streaming || view.dialogs.length || preparations.has(id))
    throw new Error('Agent thread is busy')
  const start = Date.now()
  const key = 'schedule-run-' + runId
  const turn: UIMessage[] = [
    { id: key + '-user', role: 'user', metadata: { createdAt: start }, parts: [{ type: 'text', text: expression }] },
    { id: key, role: 'assistant', metadata: { createdAt: start + 1 }, parts: [{ type: 'text', text: String(value) }] },
  ]
  update(id, { starting: true })
  try {
    const service = getServiceHub().messages()
    for (const message of turn)
      await service.createMessage(historyRow(id, message))
    update(id, { messages: [...current(id).messages, ...turn], error: undefined })
  } finally {
    update(id, { starting: false })
  }
}

export async function reconnectAgent(id: string) {
  await openAgentHistory(id)
  if (preparations.has(id)) return
  const serial = (generation.get(id) ?? 0) + 1
  generation.set(id, serial)
  const sessionFile =
    useThreads.getState().threads[id]?.metadata?.agent?.sessionFile
  const attached = await attachPi(
    id,
    (event) => receive(id, serial, event),
    current(id).context?.tokens == null ? sessionFile : undefined
  )
  if (!attached) {
    if (generation.get(id) === serial) {
      releaseModel(id)
      finishPiRun(id, 'unobserved')
      const saved = savedAgentInput(id)
      const view = current(id)
      const contextWindow = savedRemoteWindow(view.sessionModel)
      if (contextWindow && contextWindow !== view.context?.contextWindow) {
        update(id, {
          context: { contextWindow, tokens: view.context?.tokens ?? null },
        })
        persistContext(id)
      }
      const last = view.messages.at(-1)
      const useSavedQuestions =
        saved?.kind === 'questions' &&
        (saved.writtenAt === undefined ||
          !last ||
          piMessageTimestamp(last) < saved.writtenAt)
      update(
        id,
        {
          recoveredQuestion: useSavedQuestions ? saved : undefined,
          streaming: false,
          starting: false,
          queue: [],
          dialogs: [],
          status: undefined,
        },
        false
      )
      saveInput(id, current(id))
    }
    return
  }
  const [state, commands] = await Promise.all([
    callPi<{ isStreaming: boolean; thinkingLevel: string }>(id, 'get_state'),
    callPi<{ commands: PackageCommand[] }>(id, 'get_commands'),
  ])
  if (generation.get(id) !== serial) return
  recordPackageCommands(id, commands.commands)
  const sessionModel = current(id).sessionModel
  if (state.isStreaming && sessionModel) {
    holdSessionModel(id, sessionModel)
  } else if (!state.isStreaming) {
    releaseModel(id)
    finishPiRun(id, 'unobserved')
  }
  update(id, {
    streaming: state.isStreaming,
    recoveredQuestion: undefined,
    commands: [
      ...new Set(['name', 'compact', ...commands.commands.map((c) => c.name)]),
    ],
  })
  await Promise.all([scheduleSave(id, serial), refreshAgentContext(id, serial)])
  if (generation.get(id) === serial) saveInput(id, current(id))
}

function historyRow(id: string, message: UIMessage): ThreadMessage {
  const createdAt = (message.metadata as { createdAt: number }).createdAt
  return {
    id: message.id,
    object: 'thread.message',
    thread_id: id,
    role: message.role as ThreadMessage['role'],
    created_at: createdAt,
    completed_at: createdAt,
    status: MessageStatus.Ready,
    content: extractContentPartsFromUIMessage(message),
    metadata: piAttachments(message.metadata)
      ? { piAttachments: piAttachments(message.metadata) }
      : planMetadata(message),
  }
}

async function saveHistory(id: string, serial: number) {
  if (generation.get(id) !== serial) return
  const { entries } = await callPi<{ entries: Entry[] }>(id, 'get_entries')
  if (generation.get(id) !== serial) return
  const partials = new Set(
    entries
      .filter((entry) => entry.message && piInterruption(entry.message))
      .map((entry) => entry.id)
  )
  const liveByTime = new Map(
    current(id)
      .messages.filter((message) => message.role === 'assistant')
      .map((message) => [piMessageTimestamp(message), message])
  )
  const messages = historyFromEntries(entries).map((message) =>
    partials.has(message.id)
      ? keepPiPartial(message, liveByTime.get(piMessageTimestamp(message)))
      : message
  )
  const saved = persisted.get(id) ?? new Map<string, string>()
  persisted.set(id, saved)
  const svc = getServiceHub().messages()
  for (const message of messages) {
    const signature = JSON.stringify(message)
    if (saved.get(message.id) === signature) continue
    const row = historyRow(id, message)
    if (saved.has(message.id)) await svc.modifyMessage(row)
    else await svc.createMessage(row)
    saved.set(message.id, signature)
  }
  if (generation.get(id) === serial) {
    const live = current(id)
    const transcript = withScheduleTurns(messages, live.messages)
    if (!live.streaming) update(id, { messages: transcript })
    else {
      const recorded = new Set(
        messages.map(
          (m) =>
            'pi-live-' +
            m.role +
            '-' +
            (m.metadata as { createdAt: number }).createdAt
        )
      )
      update(id, {
        messages: [
          ...transcript,
          ...live.messages.filter(
            (m) => m.id.startsWith('pi-live-') && !recorded.has(m.id)
          ),
        ],
      })
    }
  }
}
function scheduleSave(id: string, serial: number) {
  const next = (saves.get(id) ?? Promise.resolve())
    .then(() => saveHistory(id, serial))
    .catch((reason) => {
      if (generation.get(id) === serial) recordPiError(id, reason)
    })
  saves.set(id, next)
  update(id, { saving: true })
  void next.then(() => {
    if (saves.get(id) === next) {
      saves.delete(id)
      update(id, { saving: false })
    }
  })
  return next
}

function permission(dialog: Dialog):
  | {
      tool: string
      overwrite?: boolean
      scope?: { kind: 'script' | 'site'; target: string; key: string }
      input: unknown
      connector?: { server: string; name: string }
    }
  | undefined {
  try {
    const value = JSON.parse(dialog.title ?? '')
    if (value.type === 'atomic-approval' && typeof value.tool === 'string')
      return value
  } catch {
    /* An ordinary extension dialog has a plain title. */
  }
}
export { permission }

async function permissionKey(
  id: string,
  rule: NonNullable<ReturnType<typeof permission>>,
  useScope = false
) {
  const project = useThreads.getState().threads[id]?.metadata?.project?.id
  const scope = project ? ['project', project] : []
  const bytes = new TextEncoder().encode(
    JSON.stringify(
      useScope && rule.scope
        ? [
            ...scope,
            'pi-task-scope-v1',
            id,
            rule.tool,
            rule.scope.kind,
            rule.scope.key,
          ]
        : rule.connector
          ? [
              ...scope,
              'mcp',
              rule.connector.server,
              rule.connector.name,
              rule.input,
            ]
          : [...scope, rule.tool, rule.input]
    )
  )
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('')
}

async function handleDialog(id: string, serial: number, dialog: Dialog) {
  if (dialog.method === 'input' && dialog.title === scheduleDialog) {
    let value: string
    try {
      const { scheduleRequest } = await import('@/lib/scheduled/proposal')
      value = await scheduleRequest(id, JSON.parse(dialog.placeholder ?? '{}'))
    } catch (error) {
      value = String(error)
    }
    if (generation.get(id) !== serial) return
    await replyPi(id, dialog.id, { value })
    update(id, { dialogs: current(id).dialogs.filter(d => d.id !== dialog.id) })
    return
  }
  const rule = permission(dialog)
  if (
    rule?.connector &&
    !connectorEnabled(id, rule.connector.server, rule.connector.name)
  ) {
    await answerPi(id, dialog, 'Deny')
    return
  }
  const remembered =
    useThreads.getState().threads[id]?.metadata?.piAllowed ?? []
  const scoped =
    rule?.scope && remembered.includes(await permissionKey(id, rule, true))
  const approved =
    rule &&
    (useAgentMode.getState().getApprovalMode(id) === 'skip' ||
      (rule.connector && resolveMcpAutoApprove(id)) ||
      scoped ||
      remembered.includes(await permissionKey(id, rule)))
  if (generation.get(id) !== serial || !current(id).dialogs.includes(dialog))
    return
  if (approved) {
    await answerPi(id, dialog, scoped ? 'Allow scope' : 'Allow')
    return
  }
  requestUserInput(id, dialog)
}

function requestUserInput(id: string, dialog: Dialog) {
  const dialogs = current(id).dialogs
  if (!dialogs.includes(dialog)) return
  const saved = savedAgentInput(id)
  const replay =
    saved?.kind === 'questions'
      ? saved.id === dialog.id
      : saved?.kind === 'waiting' && saved.requestId === dialog.id
  update(id, {
    recoveredQuestion: undefined,
    dialogs: dialogs.map((item) =>
      item === dialog ? { ...item, awaitingInput: true } : item
    ),
  })
  if (replay || current(id).scheduledNotify === 'off') return
  notifyUnlessWatching(
    isPageOnScreen('/agent/' + id),
    i18n.t(
      permission(dialog) ? 'chat:agentApproval.title' : 'chat:pi.inputRequired'
    ),
    useThreads.getState().threads[id]?.title ?? ''
  )
}

export async function answerPi(
  id: string,
  dialog: Dialog,
  value?: string,
  remember = false
) {
  const rule = permission(dialog)
  if (
    value === 'Allow' &&
    rule?.connector &&
    !connectorEnabled(id, rule.connector.server, rule.connector.name)
  ) {
    value = 'Deny'
    remember = false
  }
  const automatic = !current(id).dialogs.find((item) => item.id === dialog.id)
    ?.awaitingInput
  try {
    await replyPi(
      id,
      dialog.id,
      value === undefined
        ? { cancelled: true }
        : dialog.method === 'confirm'
          ? { confirmed: value === 'Allow' }
          : { value }
    )
    if (rule)
      queuedCapture('atomic_agent_approval_resolved', {
        thread_id: id,
        is_agent_mode: true,
        is_connector: Boolean(rule.connector),
        decision:
          value === 'Allow' || value === 'Allow scope'
            ? 'allow'
            : value === 'Deny'
              ? 'deny'
              : 'cancel',
        remembered: remember,
        automatic,
      })
  } catch (reason) {
    if (!String(reason).includes('Unknown pi UI request')) throw reason
    remember = false
  }
  update(id, {
    dialogs: current(id).dialogs.filter((item) => item.id !== dialog.id),
  })
  if (rule && remember && (value === 'Allow' || value === 'Allow scope')) {
    const signature = await permissionKey(id, rule, value === 'Allow scope')
    const store = useThreads.getState()
    const thread = store.threads[id]
    if (!thread) return
    store.updateThread(id, {
      metadata: {
        piAllowed: [
          ...new Set([...(thread.metadata?.piAllowed ?? []), signature]),
        ],
      },
    })
  }
}

async function refreshAgentContext(id: string, serial: number) {
  const previous = current(id).context
  const stats = await callPi<{ contextUsage?: View['context'] }>(
    id,
    'get_session_stats'
  )
  if (
    generation.get(id) === serial &&
    current(id).context === previous &&
    stats?.contextUsage
  ) {
    const usage = stats.contextUsage
    update(id, {
      context:
        usage.tokens === 0 &&
        !current(id).messages.some((m) => m.role === 'assistant')
          ? { ...usage, tokens: null, percent: null }
          : usage,
    })
    persistContext(id)
  }
}

async function compactAgent(id: string, serial: number, t: Translate) {
  update(id, { status: 'compaction_start', error: undefined })
  try {
    queuedCapture('atomic_agent_action_requested', {
      thread_id: id,
      is_agent_mode: true,
      agent_action: 'compact',
    })
    await callPi(id, 'compact')
    if (generation.get(id) !== serial) return
    toast.success(t('chat:contextCompaction.dividerTitle'))
    // The summary is committed even if the follow-up usage read fails.
    await refreshAgentContext(id, serial).catch(() => {})
  } catch (reason) {
    if (generation.get(id) !== serial) return
    if (/nothing to compact|already compacted/i.test(String(reason)))
      toast.info(t('chat:contextCompaction.nothing'))
    else recordPiError(id, reason)
  } finally {
    if (generation.get(id) === serial) update(id, { status: undefined })
  }
}

function folderAlreadyVisible(id: string, folder: string) {
  const { primaryRoot, externalRoots } = useAgentMode.getState().getWorkspace(id)
  const key = (path: string) =>
    workspacePathKey(path, comparablePath(path).replace(/\/$/, '') + '/')
  const target = key(folder)
  return [primaryRoot, ...externalRoots].some(
    (root) => root && target.startsWith(key(root.path))
  )
}

async function showExternalFolder(id: string, serial: number, folder: string) {
  if (!isAbsoluteAgentPath(folder) || folderAlreadyVisible(id, folder)) return
  const root = await resolveAgentWorkspaceRoot(folder)
  if (
    generation.get(id) !== serial ||
    !useThreads.getState().threads[id]?.metadata?.agent ||
    folderAlreadyVisible(id, root.path)
  ) return
  useAgentMode.getState().addExternalRoot(id, { ...root, canEdit: false })
}

function receive(id: string, serial: number, event: PiEvent) {
  if (generation.get(id) !== serial) return
  const view = current(id)
  observePiEvent(
    id,
    event,
    view.sessionModel ?? useThreads.getState().threads[id]?.model,
    view.pendingPrompt
  )
  switch (event.type) {
    case 'atomic_context_window': {
      if (!event.contextWindow || !event.modelId) break
      const model =
        view.sessionModel ?? useThreads.getState().threads[id]?.model
      const sameModel =
        model?.id === event.modelId &&
        (!event.provider || event.provider === model.provider)
      // Only a saved profile omits the provider. Its event may arrive
      // after attachPi has already returned.
      const remoteWindow = sameModel && !event.provider
        ? savedRemoteWindow(model)
        : undefined
      const contextWindow = remoteWindow ?? event.contextWindow
      if (
        event.tokens !== undefined ||
        !sameModel ||
        view.context?.contextWindow !== contextWindow
      ) {
        update(id, {
          context: {
            contextWindow,
            tokens: event.tokens ?? (remoteWindow ? view.context?.tokens ?? null : null),
          },
          sessionModel: event.provider
            ? { id: event.modelId, provider: event.provider }
            : sameModel
              ? model
              : undefined,
        })
        if (event.tokens !== undefined || remoteWindow) persistContext(id)
      }
      break
    }
    case 'agent_start':
      update(id, {
        recoveredQuestion: undefined,
        streaming: true,
        starting: false,
        error: undefined,
      })
      break
    case 'agent_settled':
      releaseModel(id)
      update(id, {
        streaming: false,
        interactiveReply:
          view.streaming &&
          view.interactiveReply === 'answered' &&
          !view.error &&
          !view.interrupted
            ? 'settled'
            : undefined,
        ...(preparations.has(id)
          ? {}
          : { starting: false, pendingPrompt: undefined }),
        dialogs: [],
        status: undefined,
      })
      if (view.streaming && current(id).writtenQuestion && view.scheduledNotify !== 'off')
        notifyUnlessWatching(
          isPageOnScreen('/agent/' + id),
          i18n.t('chat:pi.inputRequired'),
          useThreads.getState().threads[id]?.title ?? ''
        )
      scheduleSave(id, serial)
      persistContext(id)
      void refreshAgentContext(id, serial).catch(() => {})
      break
    case 'exit': {
      const saved = savedAgentInput(id)
      releaseModel(id)
      generation.set(id, serial + 1)
      persistContext(id)
      if (view.streaming || view.starting)
        recordPiError(id, i18n.t('chat:pi.exited'))
      update(id, {
        recoveredQuestion:
          saved?.kind === 'questions' && pendingDialog(view)
            ? saved
            : view.recoveredQuestion,
        pendingPrompt: undefined,
        queue: [],
        starting: false,
        streaming: false,
        dialogs: [],
        status: undefined,
      })
      break
    }
    case 'session_info_changed':
      if (event.name?.trim()) useThreads.getState().renameThread(id, event.name)
      break
    case 'extension_ui_request': {
      if (
        ['select', 'confirm', 'input', 'editor'].includes(event.method ?? '') &&
        event.id
      ) {
        const dialog = event as Dialog
        // Attaching to a running session replays its pending requests.
        const existing = view.dialogs.find((item) => item.id === dialog.id)
        if (existing?.awaitingInput) break
        update(id, {
          dialogs: existing
            ? view.dialogs.map((item) => (item === existing ? dialog : item))
            : [...view.dialogs, dialog],
        })
        void handleDialog(id, serial, dialog).catch((reason) => {
          if (generation.get(id) !== serial) return
          recordPiError(id, reason)
          requestUserInput(id, dialog)
        })
      } else if (event.method === 'notify')
        update(id, { status: String(event.message ?? '') })
      break
    }
    case 'queue_update':
      update(id, {
        queue: reconcileQueue(
          view.queue,
          event.steering ?? [],
          event.followUp ?? []
        ),
      })
      break
    case 'compaction_start':
    case 'auto_retry_start':
      update(id, { status: event.type })
      break
    case 'compaction_end':
      if (event.result && view.context) {
        update(id, {
          context: { ...view.context, tokens: null, percent: null },
        })
        persistContext(id)
      }
      update(id, { status: undefined })
      break
    case 'auto_retry_end':
      update(id, { status: undefined })
      break
    default: {
      const folder = event.result?.details?.atomicExternalFolder
      if (
        event.type === 'tool_execution_end' &&
        !event.isError &&
        typeof folder === 'string' &&
        ['read', 'write', 'edit', 'ls'].includes(event.toolName ?? '')
      ) {
        // A directory can disappear after success. Keep the tool result intact.
        void showExternalFolder(id, serial, folder).catch(() => {})
      }
      if (
        event.type === 'tool_execution_end' &&
        !event.isError &&
        ['write', 'edit', 'bash', 'powershell'].includes(event.toolName ?? '')
      ) {
        update(id, { fileRevision: view.fileRevision + 1 })
      }
      const used =
        event.type === 'message_update'
          ? event.usage?.totalTokens
          : event.type === 'message_end' &&
              typeof event.message === 'object' &&
              event.message.role === 'assistant' &&
              event.message.stopReason !== 'error' &&
              event.message.stopReason !== 'aborted'
            ? event.message.usage?.totalTokens
            : undefined
      if (view.context && used && used > 0 && used !== view.context.tokens)
        update(id, {
          context: { contextWindow: view.context.contextWindow, tokens: used },
        })
      if (event.type === 'message_end' || (used && !view.context?.tokens))
        persistContext(id)
      const messages = reducePiEvent(view.messages, event)
      if (messages !== view.messages) {
        const msg = typeof event.message === 'object' ? event.message : undefined
        const answered =
          event.type === 'message_end' &&
          msg?.role === 'assistant' &&
          msg.stopReason === 'stop' &&
          !msg.errorMessage &&
          messages.at(-1)?.parts.some(
            (part) => part.type === 'text' && part.text.trim()
          )
        update(id, {
          messages,
          ...(view.interactiveReply && {
            interactiveReply: answered ? 'answered' : 'waiting',
          }),
          ...(msg?.role === 'user' && { pendingPrompt: undefined }),
        })
      }
      if (event.type === 'message_end' && typeof event.message === 'object') {
        const msg = event.message
        if (msg.stopReason === 'aborted') update(id, { interrupted: true })
        const interruption = piInterruption(msg)
        if (interruption) {
          if (!msg.atomicContinue)
            recordPiError(id, i18n.t('chat:pi.' + interruption), interruption)
          if (interruption === 'streamInterrupted') {
            capturePiStreamInterruption(msg, view.sessionModel)
          }
        } else if (msg.stopReason !== 'aborted' && msg.errorMessage) {
          recordPiError(id, msg.errorMessage)
        }
      }
    }
  }
}

const deliveries = new Map<string, Promise<void>>()
function inSubmissionOrder(id: string, send: () => Promise<void>) {
  const next = (deliveries.get(id) ?? Promise.resolve())
    .catch(() => {})
    .then(send)
  deliveries.set(id, next)
  return next.finally(() => {
    if (deliveries.get(id) === next) deliveries.delete(id)
  })
}

export function planControlsBusy(view: View) {
  return Boolean(
    view.starting ||
      view.streaming ||
      view.pendingPrompt ||
      view.executingPlan ||
      view.queue.length ||
      view.dialogs.length ||
      view.status === 'compaction_start' ||
      view.status === 'auto_retry_start'
  )
}

export function cloneBusy(view: View) {
  return Boolean(view.cloning || view.saving || planControlsBusy(view))
}

export async function cloneAgentTask(id: string): Promise<string | undefined> {
  const source = useThreads.getState().threads[id]
  if (current(id).cloning) return
  if (!source?.metadata?.agent || cloneBusy(current(id))) {
    toast.info(i18n.t('chat:pi.cloneWait'))
    return
  }
  update(id, { cloning: true })
  try {
    const { entries, revision } = await cloneSnapshot(id)
    if (planControlsBusy(current(id)) || current(id).saving) {
      toast.info(i18n.t('chat:pi.cloneWait'))
      return
    }
    const messages = historyFromEntries(entries).map((message) =>
      historyRow(id, message)
    )
    const title = i18n.t('chat:pi.cloneTitle', {
      title: source.title || i18n.t('chat:pi.new'),
    })
    const approvalMode = useAgentMode.getState().getDraftApprovalMode()
    const copy = await persistAgentClone(id, revision, title, messages)
    useThreads.getState().addPersistedThread({
      ...copy,
      model: source.model,
      assistants: source.assistants,
    })
    useAgentMode.getState().setApprovalMode(copy.id, approvalMode)
    return copy.id
  } catch (reason) {
    if (String(reason) === 'pi_clone_wait')
      toast.info(i18n.t('chat:pi.cloneWait'))
    else toast.error(String(reason))
  } finally {
    update(id, { cloning: false })
  }
}

export async function executeAgentPlan(
  id: string,
  displayedPlan: string,
  t: Translate
) {
  const view = current(id)
  const message = view.messages.at(-1)
  if (!message) return
  const mode = useAgentMode.getState()
  const review = mode.planReviews[id]?.[planDocumentId(id, message)]
  const approvedPlan = review?.markdown ?? proposedPlan(message)
  if (
    planControlsBusy(view) ||
    !mode.planModes[id] ||
    !proposedPlan(message) ||
    review?.skipped ||
    !approvedPlan?.trim() ||
    approvedPlan !== displayedPlan
  )
    return
  update(id, { executingPlan: true })
  try {
    await sendAgent(
      id,
      t('chat:pi.executePlan') + '\n\n' + approvedPlan,
      undefined,
      t,
      'steer',
      true
    )
  } finally {
    update(id, { executingPlan: false })
  }
}

export async function sendAgent(
  id: string,
  text: string,
  files: InitialMessageFile[] | undefined,
  t: Translate,
  delivery: Delivery = 'steer',
  executingPlan = false,
  scheduled?: ScheduledDraft
) {
  const thread = useThreads.getState().threads[id]
  const agent = thread?.metadata?.agent
  const manualCompaction = !files?.length && text.trim() === '/compact'
  if (
    !agent ||
    (manualCompaction && (planControlsBusy(current(id)) || current(id).cloning)) ||
    current(id).starting ||
    preparations.has(id) ||
    (current(id).executingPlan && !executingPlan)
  ) {
    if (scheduled) throw new Error('Agent thread is unavailable or busy')
    return
  }
  if (scheduled && (current(id).streaming || current(id).dialogs.length))
    throw new Error('Agent thread is busy')
  const planMode =
    !scheduled && !executingPlan && Boolean(useAgentMode.getState().planModes[id])
  const preparation = new AbortController()
  const signal = preparation.signal
  const submittedAt = Date.now()
  const answeredQuestionAt = writtenQuestionTime(current(id))
  let preparationHold: ModelHold | undefined
  let stage: 'preparation' | 'submission' = 'preparation'
  try {
    const wireText = promptWithFiles(text, files)
    const images = (files ?? []).filter(file => file.inlineContent === undefined).map((file) => {
      const match = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(file.url)
      if (!match) throw new Error(t('chat:pi.imageOnly'))
      return { type: 'image', mimeType: match[1], data: match[2] }
    })
    const switchingAtSubmit = pendingModelSwitch()
    if (current(id).streaming && !switchingAtSubmit) {
      stage = 'submission'
      const item = {
        id: crypto.randomUUID(),
        text,
        delivery,
        files,
        acknowledged: false,
      }
      update(id, { queue: [...current(id).queue, item] })
      try {
        await inSubmissionOrder(id, async () => {
          if (!current(id).queue.some((q) => q.id === item.id)) return
          const sessionModel = current(id).sessionModel ?? thread.model
          const served =
            sessionModel &&
            useModelProvider
              .getState()
              .getProviderByName(sessionModel.provider)
              ?.models.find((m) => m.id === sessionModel.id)
          if (sessionModel && served)
            await callPi(id, 'set_thinking_level', {
              level: piEffort(sessionModel.provider, served).level,
            })
          if (!current(id).queue.some((q) => q.id === item.id)) return
          const streaming = current(id).streaming
          const result = await callPi<{ disposition: string }>(
            id,
            streaming ? delivery : 'prompt',
            {
              message: wireText,
              images,
              ...(!streaming && {
                streamingBehavior: delivery === 'steer' ? 'steer' : 'followUp',
              }),
            }
          )
          capturePiMessage(
            id,
            streaming ? delivery : 'prompt',
            text,
            images.length
          )
          if (
            result?.disposition === 'handled' ||
            result?.disposition === 'started'
          )
            update(id, {
              queue: current(id).queue.filter((q) => q.id !== item.id),
            })
        })
      } catch (reason) {
        update(id, { queue: current(id).queue.filter((q) => q.id !== item.id) })
        throw reason
      }
      return
    }
    preparations.set(id, preparation)
    update(id, {
      starting: true,
      pendingPrompt: manualCompaction ? undefined : { text, files },
      scheduledNotify: scheduled?.notify,
      interactiveReply: undefined,
      interrupted: false,
      error: undefined,
    })
    await openAgentHistory(id)
    signal.throwIfAborted()
    await useThreads.getState().awaitThreadPersistence(id)
    signal.throwIfAborted()
    if (switchingAtSubmit && current(id).streaming) {
      // Keep this explicit submission out of the old session's steer queue.
      await new Promise<void>((resolve) => {
        const finish = () => {
          unsubscribe()
          signal.removeEventListener('abort', finish)
          resolve()
        }
        const unsubscribe = usePiStore.subscribe(() => {
          if (!current(id).streaming) finish()
        })
        signal.addEventListener('abort', finish, { once: true })
      })
      signal.throwIfAborted()
    }
    if (!manualCompaction && !scheduled && !planMode && !executingPlan && !files?.length) {
      const card = await directSchedule(id, text)
      signal.throwIfAborted()
      if (card) {
        const turn = scheduleTurn(text, card, submittedAt)
        const service = getServiceHub().messages()
        for (const message of turn)
          await service.createMessage(historyRow(id, message))
        update(id, {
          messages: [...current(id).messages, ...turn],
          starting: false,
          pendingPrompt: undefined,
          recoveredQuestion: undefined,
        })
        return
      }
    }
    let switching = switchingAtSubmit ?? pendingModelSwitch()
    while (switching) {
      try {
        await switching
      } catch (error) {
        if (!pendingModelSwitch() || pendingModelSwitch() === switching)
          throw error
      }
      signal.throwIfAborted()
      switching = pendingModelSwitch()
    }
    const { selectedModel, selectedProvider } = useModelProvider.getState()
    let target = scheduled
      ? { model: scheduled.model, provider: scheduled.provider }
      : servedModel() ??
        (selectedModel && selectedProvider
          ? { model: selectedModel.id, provider: selectedProvider }
          : null)
    if (!target) throw new Error(t('chat:pi.modelRequired'))
    if (target.provider === 'atomic-engine' && isDeepSeek1214(target.model)) {
      const models = useModelProvider.getState().getProviderByName(target.provider)?.models
      const installed = findAtomicModel(models ?? [], target.model)
      if (installed) target = { ...target, model: installed.id }
    }
    preparationHold = holdModel(target.provider, target.model, Infinity)
    signal.addEventListener('abort', preparationHold.release, { once: true })
    if (useAppState.getState().serverStatus !== 'running') {
      try {
        await startLocalApiServer()
      } catch (e) {
        if (!String(e).includes('already running')) throw e
      }
      useAppState.getState().setServerStatus('running')
    }
    signal.throwIfAborted()
    const serving = servedModel()
    if (
      scheduled &&
      serving?.model === target.model &&
      serving.provider !== target.provider
    ) throw new Error(t('chat:scheduled.conflict'))
    if (isLocalProvider(target.provider)) {
      if (scheduled) {
        const owner = useModelProvider.getState().getProviderByName(target.provider)
        const models = getServiceHub().models()
        if (
          !owner ||
          owner.active === false ||
          !piModelAvailable(owner, owner.models.find((m) => m.id === target.model))
        ) throw new Error(t('chat:pi.modelRequired'))
        // The interactive modelOverride path stops every other model. Share
        // a load with Chat and leave both its selection and the image GPU alone.
        const { model, provider } = target
        if (!(await models.getActiveModels(provider)).includes(model)) {
          const media = getServiceHub().diffusion()
          if (media.isSupported() && (await media.getStatus()).model.loaded)
            throw new Error(t('chat:scheduled.gpu'))
          signal.throwIfAborted()
          const load = pendingModelStart(provider, model) ??
            shareModelStart(provider, model, models.startModel(owner, model, true))
          const message = t('chat:pi.modelNotReady', { model })
          if (provider === 'atomic-engine') {
            await withDraftWatchdog((watch) => {
              watch(getServiceHub(), model)
              return load
            }, message)
          } else await withTimeout(load, MODEL_LOAD_WATCHDOG_MS, message)
        }
      } else if (
        serving?.model === target.model &&
        serving.provider === target.provider
      )
        await ensureServedModelRunning()
      else await loadServedModel(getServiceHub().models(), target)
      const active = await getServiceHub()
        .models()
        .getActiveModels(target.provider)
      if (!active.includes(target.model))
        throw new Error(t('chat:pi.modelNotReady', { model: target.model }))
    }
    signal.throwIfAborted()
    const provider = useModelProvider
      .getState()
      .getProviderByName(target.provider)
    const listed = provider?.models.find((m) => m.id === target.model)
    const splash = listed && target.provider === 'splash'
      ? await splashAgentCapabilities(target.model)
      : undefined
    signal.throwIfAborted()
    const model = listed && splash
      ? {
          ...listed,
          capabilities: [
            ...(splash.tools ? ['tools'] : []),
            ...(splash.reasoning ? ['reasoning'] : []),
            ...(splash.vision ? ['vision'] : []),
          ],
          reasoning: { ...listed.reasoning, supportsThinking: splash.reasoning },
        }
      : listed
    if (!model || !piModelAvailable(provider, model))
      throw new Error(t('chat:pi.modelRequired'))
    const pi = INTEGRATION_AGENTS.find((a) => a.id === 'pi')
    if (!pi) throw new Error(t('chat:pi.unavailable'))
    const server = useLocalApiServer.getState()
    const baseUrl = `http://127.0.0.1:${server.serverPort}/${server.apiPrefix.replace(/^\/+|\/+$/g, '')}`
    const fixedContextMessage = {
      'atomic-engine': 'chat:pi.atomicEngineContext',
      strata: 'chat:pi.strataContext',
      splash: 'chat:pi.splashContext',
      fastflowlm: 'chat:pi.fastFlowLmContext',
    } as Record<string, string | undefined>
    const contextMessage = fixedContextMessage[target.provider]
    const resizeMode = contextResizeMode(target.provider)
    const readsPublicWindow =
      resizeMode === 'restart' || resizeMode === 'fixed' || target.provider === 'mlx'
    const measuredContext = splash
      ? splash.contextPlan?.maxCtx
      : readsPublicWindow
        ? await servedSessionWindow(baseUrl, server.apiKey, target.model, target.provider)
            .catch((error) => {
              if (contextMessage) throw error
              return undefined
            })
        : undefined
    const contextWindow = measuredContext ?? (contextMessage
      ? undefined
      : ((scheduled ? undefined : await requireAgentContextWindow(pi, t, target)) ??
          getModelContextLength(target.model, target.provider) ??
          pi.minContextLength!))
    const minimum = isAtomicDeepSeek(target.provider, target.model) ? 1 : pi.minContextLength!
    if (contextWindow === undefined || contextWindow < minimum)
      throw new Error(t(contextMessage ?? 'chat:pi.sessionContextTooShort', {
        current: contextWindow,
        minimum,
      }))
    signal.throwIfAborted()
    const projectId = thread.metadata?.project?.id
    const project = projectId
      ? await getServiceHub().projects().getProjectById(projectId)
      : undefined
    const assistant = resolveAssistantForThread(id, project?.assistantId)
    const localModel = isLocalProvider(target.provider)
    const assistantSampling = getSamplingParamsForThread(
      id,
      project?.assistantId
    )
    const requestedOutput =
      (target.provider === 'atomic-engine'
        ? assistantSampling.atomicEngineMaxOutputTokens
        : undefined) ?? assistantSampling.params?.max_output_tokens
    const engineOutput =
      model.settings?.max_output_tokens?.controller_props.value ??
      provider?.settings?.find((setting) => setting.key === 'max_output_tokens')
        ?.controller_props.value
    const positiveLimit = (value: unknown) =>
      typeof value === 'number' && Number.isSafeInteger(value) && value > 0
        ? Math.min(value, contextWindow)
        : undefined
    const engineLimit = positiveLimit(engineOutput)
    const requestedLimit = positiveLimit(requestedOutput)
    const maxOutputTokens =
      engineLimit && requestedLimit
        ? Math.min(engineLimit, requestedLimit)
        : (engineLimit ?? requestedLimit)
    const deepSeek = await servedDeepSeek(target.provider, target.model)
    const params = localModel
      ? modelSamplingParams(
          target.provider,
          target.model,
          provider?.settings,
          assistantSampling,
          deepSeek
        )
      : {}
    const sampling = Object.fromEntries(
      Object.entries(params).filter(
        ([key, value]) =>
          RUN_SETTINGS_SAMPLING_KEYS.includes(key) &&
          typeof value === 'number' &&
          Number.isFinite(value)
      )
    ) as Record<string, number>
    const effort = piEffort(target.provider, model)
    if (scheduled?.effort && (scheduled.effort === 'off' || effort.map[scheduled.effort] != null))
      effort.level = scheduled.effort as typeof effort.level
    const [availableConnectors] = await Promise.all([
      planMode || (scheduled && !scheduled.tools) ? [] : piConnectors(id),
      loadInstalled(),
    ])
    signal.throwIfAborted()
    const connectors = scheduled
      ? availableConnectors.filter(({ server, name }) =>
          !scheduled.mutedServers?.includes(server) &&
          !scheduled.disabledTools?.includes(server + '::' + name)
        )
      : availableConnectors
    const serial = (generation.get(id) ?? 0) + 1
    generation.set(id, serial)
    const previous = current(id)
    const sameModel =
      previous.sessionModel?.id === target.model &&
      previous.sessionModel.provider === target.provider
    update(id, {
      sessionModel: { id: target.model, provider: target.provider },
      context: {
        contextWindow,
        tokens:
          sameModel && previous.context?.contextWindow === contextWindow
            ? previous.context.tokens
            : null,
      },
    })
    const info = await startPi(
      {
        threadId: id,
        packageIds: scheduled ? [] : selectedPackageIds(usePackageSelection.getState(), id),
        mutedSkills: scheduled
          ? scheduled.mutedSkills ?? []
          : useToolAvailable.getState().mutedSkills[id] ?? [],
        ...(scheduled && { scheduled: true, disableSkills: !scheduled.skills }),
        cwd: agent.cwd,
        planMode,
        manualCompaction,
        sessionFile: agent.sessionFile,
        baseUrl,
        apiKey: server.apiKey,
        model: target.model,
        contextWindow,
        maxOutputTokens,
        reasoning: effort.supportsThinking,
        thinkingLevel: effort.level,
        thinkingLevelMap: effort.map,
        reasoningFields: effort.fields,
        vision: hasR2(deepSeek)
          ? false
          : deepSeek?.capabilities?.vision ?? Boolean(model.capabilities?.includes('vision')),
        provider: target.provider,
        connectors,
        assistantInstructions: renderInstructions(assistant?.instructions),
        sampling,
        localModel,
      },
      (event) => receive(id, serial, event)
    )
    signal.throwIfAborted()
    if (generation.get(id) !== serial) return
    // Save the remote window with the session path, even before usage arrives.
    const piContext = localModel ? undefined : changedContext(id)
    if (agent.sessionFile !== info.sessionFile || piContext)
      useThreads.getState().updateThread(id, {
        metadata: {
          agent: { ...agent, sessionFile: info.sessionFile },
          ...(piContext && { piContext }),
        },
      })
    const [commands, state] = await Promise.all([
      callPi<{ commands: PackageCommand[] }>(id, 'get_commands'),
      callPi<{ thinkingLevel: string }>(id, 'get_state'),
    ])
    signal.throwIfAborted()
    if (generation.get(id) !== serial) return
    recordPackageCommands(id, commands.commands)
    if (!manualCompaction) void refreshAgentContext(id, serial).catch(() => {})
    // A resumed session can carry the level of its previous turn.
    if (state.thinkingLevel !== effort.level)
      await callPi(id, 'set_thinking_level', { level: effort.level })
    signal.throwIfAborted()
    update(id, {
      sessionModel: { id: target.model, provider: target.provider },
      commands: [
        ...new Set([
          'name',
          'compact',
          ...commands.commands.map((c) => c.name),
        ]),
      ],
    })
    preparations.delete(id)
    const rename = !files?.length && /^\/name\s+(.+)$/s.exec(text.trim())
    if (rename || manualCompaction) {
      if (rename)
        await callPi(id, 'set_session_name', { name: rename[1].trim() })
      else await compactAgent(id, serial, t)
      update(id, { starting: false, pendingPrompt: undefined })
      return
    }
    queuedCapture('atomic_agent_session_ready', {
      thread_id: id,
      is_agent_mode: true,
      resumed_session: Boolean(agent.sessionFile),
      preparation_ms: Math.max(0, Date.now() - submittedAt),
      context_window: contextWindow,
      thinking_level: effort.level,
      connector_tool_count: connectors.length,
      approval_mode: useAgentMode.getState().getApprovalMode(id),
      has_project: Boolean(projectId),
    })
    holdSessionModel(id, { id: target.model, provider: target.provider })
    stage = 'submission'
    if (!scheduled) update(id, { interactiveReply: 'waiting' })
    const response = await callPi<{ disposition: string }>(id, 'prompt', {
      message: wireText,
      images,
    })
    if (executingPlan) useAgentMode.getState().setPlanMode(id, false)
    capturePiMessage(id, 'prompt', text, images.length)
    update(id, {
      starting: false,
      ...(answeredQuestionAt !== undefined && {
        dismissedQuestionAt: answeredQuestionAt,
      }),
      ...(response.disposition === 'handled' && { pendingPrompt: undefined }),
    })
    if (response.disposition === 'handled') {
      releaseModel(id)
      scheduleSave(id, serial)
    }
  } catch (reason) {
    if (signal.aborted) return
    if (!current(id).streaming) releaseModel(id)
    capturePiFailure(stage, reason, id)
    if (!manualCompaction && !scheduled && !executingPlan && !usePrompt.getState().getDraft(id))
      usePrompt.getState().setDraft(id, text)
    update(id, { pendingPrompt: undefined })
    recordPiError(id, reason)
  } finally {
    preparationHold?.release()
    if (preparations.get(id) === preparation) preparations.delete(id)
  }
}
export async function agentAction(
  id: string,
  command: string,
  fields: Record<string, unknown> = {}
) {
  const preparation = preparations.get(id)
  if (['abort', 'clear_queue', 'abort_retry'].includes(command))
    queuedCapture('atomic_agent_action_requested', {
      thread_id: id,
      is_agent_mode: true,
      agent_action: command,
    })
  if (command === 'abort') update(id, { interrupted: true })
  if (command === 'abort' && preparation) {
    preparation.abort()
    preparations.delete(id)
    const pending = current(id).pendingPrompt
    if (
      pending &&
      !current(id).scheduledNotify &&
      !current(id).executingPlan &&
      !usePrompt.getState().getDraft(id)
    )
      usePrompt.getState().setDraft(id, pending.text)
    update(id, { starting: false, pendingPrompt: undefined })
    if (!current(id).streaming) return
  }
  try {
    if (command === 'clear_queue') {
      await inSubmissionOrder(id, async () => {
        await callPi(id, command, fields)
      })
    } else await callPi(id, command, fields)
  } catch (reason) {
    recordPiError(id, reason)
  }
}
