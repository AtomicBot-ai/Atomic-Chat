import { useGitHubStarPrompt } from '@/hooks/useGitHubStarPrompt'
import { usePiScreenView } from '@/hooks/usePiScreenView'
import { CircleHelp, Loader2 } from 'lucide-react'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { createFileRoute, Navigate, redirect } from '@tanstack/react-router'
import { currentDesktopPlatform } from '@/constants/integrations'
import {
  Conversation,
  ConversationAutoScroll,
  ConversationContent,
  ConversationScrollButton,
} from '@/components/ai-elements/conversation'
import { AgentContextSizeControl } from '@/containers/ContextSizeControl'
import ChatInput from '@/containers/ChatInput'
import { MessageItem } from '@/containers/MessageItem'
import { PiQuestionCard, PiAnswerSummary } from '@/containers/PiQuestionCard'
import {
  dialogQuestions,
  readAnswers,
  validQuestions,
} from '@/lib/pi/questions'
import { PiInteractionDialog } from '@/containers/dialogs/PiInteractionDialog'
import { collectChatResources } from '@/lib/chat-results'
import { AgentWorkspaceLayout } from '@/containers/AgentWorkspaceLayout'
import { ConversationTabs } from '@/containers/ConversationTabs'
import ConversationHeader from '@/components/ConversationHeader'
import { useReasoningAutoScroll } from '@/hooks/useReasoningAutoScroll'
import { useTools } from '@/hooks/useTools'
import { useThreads } from '@/hooks/useThreads'
import { getServiceHub } from '@/hooks/useServiceHub'
import { resolveAgentWorkspaceRoot } from '@/services/agent/tauri'
import { useComposerSecureEnvironment } from '@/hooks/useSecureEnvironments'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useInitialMessage } from '@/hooks/useInitialMessage'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  agentAction,
  answerPi,
  dismissWrittenQuestion,
  compactAgent,
  emptyView,
  executeAgentPlan,
  planControlsBusy,
  reconnectAgent,
  recordPiError,
  sendAgent,
  usePiStore,
} from '@/stores/pi-agent-store'

import { usePrompt, selectDraft } from '@/hooks/usePrompt'
import {
  groupPiSteps,
  piMessageTimestamp,
  proposedPlan,
} from '@/lib/pi/protocol'
import { ToolActivityGroup } from '@/components/ai-elements/tools/activity-group'
import type { UIMessage } from 'ai'

export const Route = createFileRoute('/agent/$threadId')({
  beforeLoad: () => {
    if (!currentDesktopPlatform()) throw redirect({ to: '/' })
  },
  component: AgentThreadRoute,
})

function AgentThreadRoute() {
  const { threadId } = Route.useParams()
  const thread = useThreads((s) => s.threads[threadId])
  if (thread && thread.metadata?.kind !== 'agent')
    return <Navigate to="/threads/$threadId" params={{ threadId }} replace />
  return <AgentThread key={threadId} id={threadId} thread={thread} />
}

function planMessageKey(message: UIMessage) {
  const timestamp = piMessageTimestamp(message)
  return Number.isFinite(timestamp) ? String(timestamp) : message.id
}

function AgentThread({ id, thread }: { id: string; thread?: Thread }) {
  useTools()
  const { t } = useTranslation()
  const view = usePiStore((s) => s.threads[id] ?? emptyView)
  const initial = useInitialMessage((state) => state.byThread[id])
  const planning = useAgentMode((s) => Boolean(s.planModes[id]))
  const [connected, setConnected] = useState(false)
  const planLocked = !connected || Boolean(initial) || planControlsBusy(view)
  const lastMessage = view.messages.at(-1)
  const plan = planning && proposedPlan(lastMessage)
  const planKey = plan && lastMessage ? planMessageKey(lastMessage) : undefined
  const [dismissedPlan, setDismissedPlan] = useState<string>()
  const pending = view.pendingPrompt ?? initial
  const messages = useMemo(() => {
    // Pi replaces live IDs with entry IDs on save. Keep both the React rows
    // and MessageItem's nested block keys stable across that handoff.
    const seen = new Map<string, number>()
    const groups = groupPiSteps(
      view.messages.map((message) => {
        const timestamp = piMessageTimestamp(message)
        if (!Number.isFinite(timestamp)) return message
        const key = `${message.role}-${timestamp}`
        const count = seen.get(key) ?? 0
        seen.set(key, count + 1)
        return { ...message, id: `${key}-${count}` }
      })
    )
    if (pending) {
      groups.push({
        id: 'pending-' + id,
        role: 'user',
        parts: [
          { type: 'text', text: pending.text },
          ...(pending.files ?? []).map((file) => ({
            type: 'file' as const,
            mediaType: file.mediaType,
            url: file.url,
            filename: file.name,
          })),
        ],
      } satisfies UIMessage)
    }
    return groups
  }, [view.messages, pending, id])
  useGitHubStarPrompt(view.streaming)

  const reasoningScroll = useReasoningAutoScroll(view.streaming, messages)
  // The optimistic user message is replaced by its persisted copy mid-turn.
  // Use the turn number so that handoff never pulls a reader back to the bottom.
  const activeTurn =
    pending || view.starting || view.streaming
      ? String(messages.filter((message) => message.role === 'user').length)
      : undefined
  const latest = messages.at(-1)
  const emptyReply =
    latest?.role === 'assistant' &&
    latest.parts.every(
      (part) =>
        (part.type === 'text' || part.type === 'reasoning') && !part.text.trim()
    )
  const waiting =
    !view.error &&
    Boolean(pending || view.starting || view.streaming) &&
    (latest?.role !== 'assistant' || emptyReply)
  const workspace = useAgentMode((s) => s.workspaces[id])
  // The display groups are rebuilt on every delta. Keep unchanged messages
  // intact so that their files and completed code blocks stay cached.
  const resources = useMemo(
    () =>
      collectChatResources(
        pending ? [...view.messages, messages.at(-1)!] : view.messages,
        workspace
      ),
    [messages, pending, view.messages, workspace]
  )
  const prompt = usePrompt(selectDraft(id))
  const environment = useComposerSecureEnvironment(
    true,
    thread?.metadata?.project?.id
  )
  const secureFolder =
    environment?.folders.find((folder) => folder.canEdit) ??
    environment?.folders[0]
  const agent = thread?.metadata?.agent
  const exists = Boolean(agent)
  usePiScreenView('thread', exists ? id : undefined)
  const folderPath = environment ? secureFolder?.path : agent?.cwd || undefined
  const folderCanEdit = secureFolder?.canEdit ?? true
  useEffect(() => {
    if (!exists) return
    let active = true
    // The native resolver uses the same per-task directory as pi when cwd is empty.
    void resolveAgentWorkspaceRoot(folderPath, id)
      .then((root) => {
        if (active) {
          useAgentMode.getState().setPrimaryRoot(id, {
            ...root,
            canEdit: folderCanEdit,
          })
        }
      })
      .catch((e) => {
        if (active) recordPiError(id, e)
      })
    return () => {
      active = false
    }
  }, [exists, folderPath, folderCanEdit, id])
  useEffect(() => {
    if (!exists) return
    let active = true
    useThreads.getState().setCurrentThreadId(id)
    void reconnectAgent(id)
      .then(() => {
        if (!active) return
        const initial = useInitialMessage.getState().consume(id)
        setConnected(true)
        if (initial) void sendAgent(id, initial.text, initial.files, t)
      })
      .catch((e) => {
        if (active) {
          recordPiError(id, e)
          setConnected(true)
        }
      })
    return () => {
      active = false
    }
  }, [id, exists, t])
  if (!thread)
    return (
      <div role="status" className="flex flex-1 items-center justify-center">
        <Loader2
          aria-hidden
          className="size-4 animate-spin text-muted-foreground"
        />
        <span className="sr-only">{t('chat:pi.loading')}</span>
      </div>
    )
  // Pi can exit before it flushes a user message. Keep its failure visible
  // before the next user turn even when that interrupted turn is absent on disk.
  let failureIndex = 0
  function failuresBefore(timestamp: number) {
    const start = failureIndex
    while (
      failureIndex < view.failures.length &&
      view.failures[failureIndex].afterUser < timestamp
    )
      failureIndex++
    return view.failures.slice(start, failureIndex).map((failure, index) => (
      <div
        key={start + index}
        role="alert"
        className="min-w-0 rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive wrap-anywhere"
      >
        {failure.interruption
          ? t('chat:pi.' + failure.interruption)
          : failure.text}
        {failure.interruption &&
          timestamp === Number.POSITIVE_INFINITY &&
          start + index === view.failures.length - 1 &&
          !view.streaming &&
          !view.starting && (
            <button
              type="button"
              className="ms-2 underline"
              onClick={() =>
                void sendAgent(id, t('common:continue'), undefined, t)
              }
            >
              {t('common:continue')}
            </button>
          )}
      </div>
    ))
  }
  const dialog = view.dialogs[0]
  const written =
    connected && !pending && !plan ? view.writtenQuestion : undefined
  const followUpQuestion =
    connected && !pending && !plan && !dialog
      ? (view.recoveredQuestion ??
        (written && { id: written.message.id, questions: written.questions }))
      : undefined
  const questions = dialog?.awaitingInput ? dialogQuestions(dialog) : undefined
  async function addFolder() {
    const path = await getServiceHub()
      .dialog()
      .open({ directory: true, multiple: false })
    if (typeof path === 'string')
      useAgentMode.getState().addExternalRoot(id, {
        ...(await resolveAgentWorkspaceRoot(path)),
        canEdit: false,
      })
  }
  return (
    <AgentWorkspaceLayout
      resources={resources}
      threadId={id}
      piAgent
      workspace={workspace ?? { externalRoots: [] }}
      onAddExternal={() => void addFolder().catch((e) => recordPiError(id, e))}
      refreshKey={view.fileRevision}
      isGenerating={view.streaming}
    >
      <div className="chat-thread flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <ConversationHeader mode="agent" threadId={id}>
          <div className="flex min-w-0 items-center gap-2">
            <ConversationTabs mode="agent" threadId={id} title={thread?.title} />
          </div>
        </ConversationHeader>
        <div className="relative min-h-0 flex-1">
          <Conversation className="absolute inset-0 text-start">
            <ConversationContent className="thread-messages mx-auto py-6">
              {messages.map((message, i) => {
                if (waiting && emptyReply && message === latest) return null
                const planPreviewId = proposedPlan(message)
                  ? `plan:${id}:${planMessageKey(message)}`
                  : undefined
                const part = message.parts[0]
                if (
                  part?.type === 'tool-ask_user' &&
                  part.state !== 'output-error'
                ) {
                  const input = (
                    part.input as { questions?: unknown } | undefined
                  )?.questions
                  if (part.state !== 'output-available') return null
                  const rows =
                    validQuestions(input) && readAnswers(part.output, input)
                  if (rows)
                    return <PiAnswerSummary key={message.id} answers={rows} />
                }
                return (
                  <Fragment key={message.id}>
                    {message.role === 'user' &&
                      failuresBefore(piMessageTimestamp(message))}
                    <MessageItem
                      planPreviewId={planPreviewId}
                      message={
                        i === messages.length - 1 && written
                          ? { ...written.message, id: message.id }
                          : message
                      }
                      status={view.streaming ? 'streaming' : 'ready'}
                      isFirstMessage={i === 0}
                      isLastMessage={i === messages.length - 1}
                      reasoningContainerRef={reasoningScroll.containerRef}
                      onReasoningScroll={reasoningScroll.onScroll}
                      hideActions
                    />
                  </Fragment>
                )
              })}
              {failuresBefore(Number.POSITIVE_INFINITY)}
              {waiting && !view.status && !dialog && !followUpQuestion && (
                <div role="status" className="empty:hidden">
                  <ToolActivityGroup active working tools={[]} />
                </div>
              )}
              {view.status && (
                <div
                  role="status"
                  className="flex items-center gap-2 text-sm text-muted-foreground"
                >
                  {['auto_retry_start', 'compaction_start'].includes(
                    view.status
                  )
                    ? t(`chat:pi.${view.status}`)
                    : view.status}
                  {view.status === 'auto_retry_start' && (
                    <button onClick={() => void agentAction(id, 'abort_retry')}>
                      {t('common:stop')}
                    </button>
                  )}
                </div>
              )}
              {(followUpQuestion || questions) && (
                <div
                  role="status"
                  className="flex items-center gap-2 text-sm text-muted-foreground"
                >
                  <CircleHelp className="size-4" aria-hidden="true" />
                  {t('chat:pi.inputRequired')}
                </div>
              )}
              {view.queue.length > 0 && (
                <div
                  aria-live="polite"
                  className="flex min-w-0 flex-col items-end gap-2"
                >
                  {view.queue.map((item) => (
                    <div
                      key={item.id}
                      className="max-w-[85%] rounded-xl bg-muted px-3 py-2"
                    >
                      <div className="whitespace-pre-wrap wrap-anywhere">
                        {item.text}
                      </div>
                      {item.files?.map((file, index) => (
                        <img
                          key={index}
                          src={file.url}
                          alt={file.name}
                          className="max-h-24 max-w-full rounded"
                        />
                      ))}
                      <span className="text-xs text-muted-foreground">
                        {t(`chat:pi.${item.delivery}`)}
                      </span>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="text-xs text-muted-foreground hover:underline"
                    onClick={() => void agentAction(id, 'clear_queue')}
                  >
                    {t('chat:pi.clearQueue')}
                  </button>
                </div>
              )}
            </ConversationContent>
            <ConversationAutoScroll trigger={activeTurn} />
            <ConversationScrollButton />
          </Conversation>
        </div>
        <div className="thread-composer mx-auto min-w-0 shrink-0 pt-4 pb-2">
          {!followUpQuestion &&
            !questions &&
            prompt.startsWith('/') &&
            !prompt.includes(' ') &&
            view.commands.some((c) => c.startsWith(prompt.slice(1))) && (
              <div
                aria-label={t('chat:pi.commands')}
                className="mb-2 flex max-h-[20dvh] flex-wrap gap-1 overflow-y-auto p-0.5"
              >
                {view.commands
                  .filter((c) => c.startsWith(prompt.slice(1)))
                  .slice(0, 12)
                  .map((c) => (
                    <button
                      key={c}
                      type="button"
                      className="max-w-full truncate rounded-full bg-foreground/5 px-2.5 py-1 text-xs hover:bg-foreground/8 focus-visible:outline-2 focus-visible:outline-ring"
                      title={`/${c}`}
                      onClick={() =>
                        usePrompt.getState().setDraft(id, '/' + c + ' ')
                      }
                    >
                      /{c}
                    </button>
                  ))}
              </div>
            )}
          {dialog?.awaitingInput && !questions && (
            <PiInteractionDialog
              key={dialog.id}
              threadId={id}
              request={dialog}
            />
          )}
          {followUpQuestion && (
            <PiQuestionCard
              key={followUpQuestion.id}
              questions={followUpQuestion.questions}
              onDismiss={() => dismissWrittenQuestion(id)}
              submit={(rows) =>
                sendAgent(
                  id,
                  rows
                    .map(
                      (row) =>
                        row.question +
                        ' — ' +
                        (row.answers.join(', ') || t('chat:pi.questionSkipped'))
                    )
                    .concat(t('common:continue'))
                    .join('\n'),
                  undefined,
                  t
                )
              }
            />
          )}
          {questions && dialog && (
            <PiQuestionCard
              key={dialog.id}
              questions={questions}
              onStop={() => void agentAction(id, 'abort')}
              submit={(rows) => answerPi(id, dialog, JSON.stringify(rows))}
            />
          )}
          {!followUpQuestion && !questions && (
            <ChatInput
              standardLayout
              agentContextControl={
                view.context && view.context.contextWindow > 0 && (
                  <AgentContextSizeControl
                    tokens={view.context.tokens}
                    capacity={view.context.contextWindow}
                    busy={
                      view.streaming ||
                      view.starting ||
                      view.status === 'compaction_start'
                    }
                    onCompact={() => void compactAgent(id, t)}
                  />
                )
              }
              mode="agent"
              planModeLocked={planLocked}
              planDecision={
                plan &&
                planKey &&
                planKey !== dismissedPlan &&
                !pending &&
                !dialog
                  ? {
                      onExecute: () => void executeAgentPlan(id, plan, t),
                      onSkip: () => setDismissedPlan(planKey),
                    }
                  : undefined
              }
              threadId={id}
              projectId={thread.metadata?.project?.id}
              chatStatus={
                view.streaming
                  ? 'streaming'
                  : view.starting
                    ? 'submitted'
                    : 'ready'
              }
              onInputError={(message) => recordPiError(id, message)}
              onFollowUp={(text, files) =>
                void sendAgent(id, text, files, t, 'follow_up')
              }
              onStop={() => void agentAction(id, 'abort')}
              onSubmit={(text, files) => void sendAgent(id, text, files, t)}
            />
          )}
        </div>
      </div>
    </AgentWorkspaceLayout>
  )
}
