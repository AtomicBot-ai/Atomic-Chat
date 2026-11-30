import { useEffect, useMemo, useState } from 'react'
import { createFileRoute, Navigate, redirect } from '@tanstack/react-router'
import { currentDesktopPlatform } from '@/constants/integrations'
import {
  Conversation,
  ConversationAutoScroll,
  ConversationContent,
  ConversationScrollButton,
} from '@/components/ai-elements/conversation'
import { AgentContextSizeControl } from '@/containers/ContextSizeControl'
import { HeaderContextSlot } from '@/containers/HeaderContextSize'
import ChatInput from '@/containers/ChatInput'
import { MessageItem } from '@/containers/MessageItem'
import { PiInteractionDialog } from '@/containers/dialogs/PiInteractionDialog'
import { AgentWorkspaceLayout } from '@/containers/AgentWorkspaceLayout'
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
  compactAgent,
  emptyView,
  reconnectAgent,
  sendAgent,
  usePiStore,
} from '@/stores/pi-agent-store'

import { usePrompt, selectDraft } from '@/hooks/usePrompt'
import { groupPiSteps } from '@/lib/pi/protocol'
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

function AgentThread({ id, thread }: { id: string; thread?: Thread }) {
  useTools()
  const { t } = useTranslation()
  const view = usePiStore((s) => s.threads[id] ?? emptyView)
  const [localError, setError] = useState('')
  const initial = useInitialMessage((state) => state.byThread[id])
  const pending = view.pendingPrompt ?? initial
  const messages = useMemo(() => {
    const groups = groupPiSteps(view.messages)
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
  const reasoningScroll = useReasoningAutoScroll(view.streaming, messages)
  // The optimistic user message is replaced by its persisted copy mid-turn.
  // Use the turn number so that handoff never pulls a reader back to the bottom.
  const activeTurn =
    pending || view.starting || view.streaming
      ? String(messages.filter((message) => message.role === 'user').length)
      : undefined
  const waiting =
    !localError &&
    !view.error &&
    Boolean(pending || view.starting || view.streaming) &&
    messages.at(-1)?.role !== 'assistant'
  const workspace = useAgentMode((s) => s.workspaces[id])
  const prompt = usePrompt(selectDraft(id))
  const environment = useComposerSecureEnvironment(
    true,
    thread?.metadata?.project?.id
  )
  const secureFolder =
    environment?.folders.find((folder) => folder.canEdit) ?? environment?.folders[0]
  const agent = thread?.metadata?.agent
  const exists = Boolean(agent)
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
        if (active) setError(String(e))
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
        if (initial) void sendAgent(id, initial.text, initial.files, t)
      })
      .catch((e) => {
        if (active) setError(String(e))
      })
    return () => {
      active = false
    }
  }, [id, exists, t])
  if (!thread) return <div className="p-4">{t('chat:pi.loading')}</div>
  const dialog = view.dialogs[0]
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
      threadId={id}
      piAgent
      workspace={workspace ?? { externalRoots: [] }}
      onAddExternal={() => void addFolder().catch((e) => setError(String(e)))}
      refreshKey={view.fileRevision}
      isGenerating={view.streaming}
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <ConversationHeader mode="agent">
          <div className="flex w-full min-w-0 items-center justify-end">
            {view.context &&
              view.context.tokens != null &&
              view.context.contextWindow > 0 && (
                <HeaderContextSlot>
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
                </HeaderContextSlot>
              )}
          </div>
        </ConversationHeader>
        <div className="relative min-h-0 flex-1">
          <Conversation className="absolute inset-0 text-start">
            <ConversationContent className="mx-auto w-full max-w-3xl md:w-4/5 xl:w-4/6">
              {messages.map((message, i) => (
                <MessageItem
                  key={message.id}
                  message={message}
                  status={view.streaming ? 'streaming' : 'ready'}
                  isFirstMessage={i === 0}
                  isLastMessage={i === messages.length - 1}
                  reasoningContainerRef={reasoningScroll.containerRef}
                  onReasoningScroll={reasoningScroll.onScroll}
                  hideActions
                />
              ))}
              {waiting && (
                <div role="status">
                  <ToolActivityGroup active tools={[]} />
                </div>
              )}
            </ConversationContent>
            <ConversationAutoScroll trigger={activeTurn} />
            <ConversationScrollButton />
          </Conversation>
        </div>
        <div className="mx-auto w-full min-w-0 py-4 md:w-4/5 xl:w-4/6">
          {(localError || view.error) && (
            <p
              role="alert"
              className="break-words px-2 text-sm text-destructive"
            >
              {localError || view.error}
            </p>
          )}
          {view.status && (
            <p role="status" className="text-sm">
              {['auto_retry_start', 'compaction_start'].includes(view.status)
                ? t(`chat:pi.${view.status}`)
                : view.status}
            </p>
          )}
          {(view.status === 'auto_retry_start' || view.queue.length > 0) && (
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              {view.status === 'auto_retry_start' && (
                <button onClick={() => void agentAction(id, 'abort_retry')}>
                  {t('common:stop')}
                </button>
              )}
              {view.queue.map((text, i) => (
                <span
                  key={i}
                  className="max-w-40 truncate rounded bg-muted px-2"
                >
                  {text}
                </span>
              ))}
              {!!view.queue.length && (
                <button
                  type="button"
                  onClick={() => void agentAction(id, 'clear_queue')}
                >
                  {t('chat:pi.clearQueue')}
                </button>
              )}
            </div>
          )}
          {prompt.startsWith('/') &&
            !prompt.includes(' ') &&
            view.commands.some((c) => c.startsWith(prompt.slice(1))) && (
              <div
                aria-label={t('chat:pi.commands')}
                className="flex flex-wrap gap-2"
              >
                {view.commands
                  .filter((c) => c.startsWith(prompt.slice(1)))
                  .slice(0, 12)
                  .map((c) => (
                    <button
                      key={c}
                      onClick={() =>
                        usePrompt.getState().setDraft(id, '/' + c + ' ')
                      }
                    >
                      /{c}
                    </button>
                  ))}
              </div>
            )}
          {dialog?.awaitingInput && (
            <PiInteractionDialog
              key={dialog.id}
              threadId={id}
              request={dialog}
            />
          )}
          <ChatInput
            mode="agent"
            threadId={id}
            projectId={thread.metadata?.project?.id}
            chatStatus={
              view.streaming
                ? 'streaming'
                : view.starting
                  ? 'submitted'
                  : 'ready'
            }
            onStop={() => void agentAction(id, 'abort')}
            onSubmit={(text, files) => void sendAgent(id, text, files, t)}
          />
        </div>
      </div>
    </AgentWorkspaceLayout>
  )
}
