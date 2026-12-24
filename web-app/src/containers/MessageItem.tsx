import { readQuotedReply } from '@/lib/quoted-reply'
import { File, FileSpreadsheet, FileText, Image as FileImage } from '@/components/icons/lucide'
import { agentFileLinks, openLinkedFile, type AgentFiles } from '@/lib/pi/file-links'
import { planMetadata } from '@/lib/pi/protocol'
import { messageAttachments } from '@/lib/message-attachments'
import {
  memo,
  lazy,
  Suspense,
  useState,
  useCallback,
  type ComponentPropsWithoutRef,
  type UIEventHandler,
} from 'react'
import type { UIMessage, ChatStatus } from 'ai'
import { useRunSettingsPanel } from '@/stores/run-settings-panel-store'
import { TaskCard } from './TaskDocument'
import { piAttachments } from '@/lib/pi/attachments'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import { PlanCard } from './PlanCard'
import { RenderMarkdown } from './RenderMarkdown'
import { cn } from '@/lib/utils'
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
  ReasoningViewport,
} from '@/components/ai-elements/reasoning'
import { CopyButton } from './CopyButton'
import { useModelProvider } from '@/hooks/useModelProvider'
import { IconAlertCircle, IconPencil, IconRefresh } from '@/components/icons/tabler'
import { AudioPlayer } from '@/containers/AudioPlayer'
import { InlineMessageEditor } from '@/containers/InlineMessageEditor'
import { MessageMoreMenu } from './MessageMoreMenu'
import TokenSpeedIndicator from '@/containers/TokenSpeedIndicator'
import { extractFilesFromPrompt, FileMetadata } from '@/lib/fileMetadata'
import { AttachmentChip } from '@/containers/AttachmentChip'
import {
  AttachmentPreviewDialog,
  type AttachmentPreviewSource,
} from '@/containers/AttachmentPreviewDialog'
import { VIDEO_EXTENSIONS } from '@/containers/chatInput/classifyDroppedPaths'
import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  buildTraceBlocks,
  isAgentTurnActive,
} from '@/lib/tools/message-trace-parts'
import type { AgentRunSummary } from '@/types/agent'
import { ToolActivityGroup } from '@/components/ai-elements/tools/activity-group'
import { TraceBlock } from '@/lib/tools/types'
import {
  FILE_LINK_PREFIX,
  agentFilePathFromHref,
  containsAgentFileLink,
  type AgentFileReference,
  extractAgentToolPaths,
  linkAgentFileReferences,
  resolveWorkspaceFile,
} from '@/lib/agent-file-links'
import { useServiceHub } from '@/hooks/useServiceHub'
import { agentErrorCopy } from '@/lib/agent-error-copy'
import { isPlatformTauri } from '@/lib/platform/utils'
import {
  collectDocCitations,
  docCitationKeyFromHref,
  emptyDocCitationIndex,
  linkDocCitations,
} from '@/lib/doc-citations'
import { DocCitationChip } from '@/containers/DocCitationChip'

function workspaceLinkIcon(path: string) {
  if (/\.(csv|xlsx?|ods)$/i.test(path)) return FileSpreadsheet
  if (/\.(png|jpe?g|gif|webp|svg)$/i.test(path)) return FileImage
  if (/\.(pdf|docx?|txt)$/i.test(path)) return FileText
  return File
}

const CHAT_STATUS = {
  STREAMING: 'streaming',
  SUBMITTED: 'submitted',
} as const

const CONTENT_TYPE = {
  TEXT: 'text',
  FILE: 'file',
} as const

type TextTraceBlock = Extract<TraceBlock, { kind: 'text' }>
type FileTraceBlock = Extract<TraceBlock, { kind: 'file' }>
type AudioTraceBlock = Extract<TraceBlock, { kind: 'audio' }>
type ActivityTraceBlock = Extract<TraceBlock, { kind: 'activity' }>
type ReasoningTraceBlock = Extract<TraceBlock, { kind: 'reasoning' }>

export type MessageItemProps = {
  message: UIMessage
  chatThreadId?: string
  isFirstMessage: boolean
  isLastMessage: boolean
  status: ChatStatus
  requestActive?: boolean
  reasoningContainerRef?: React.RefObject<HTMLDivElement | null>
  onReasoningScroll?: UIEventHandler<HTMLDivElement>
  onRegenerate?: (messageId: string) => void
  onEdit?: (messageId: string, newText: string) => void
  onDelete?: (messageId: string) => void
  assistant?: { avatar?: React.ReactNode; name?: string }
  showAssistant?: boolean
  isAnimating?: boolean
  planPreviewId?: string
  hideActions?: boolean
  agentFiles?: AgentFiles
  agentAttachmentReferences?: readonly AgentFileReference[]
}

export const MessageItem = memo(
  ({
    message,
    chatThreadId,
    isLastMessage,
    status,
    requestActive,
    isAnimating,
    hideActions,
    planPreviewId,
    reasoningContainerRef,
    onReasoningScroll,
    onRegenerate,
    onEdit,
    onDelete,
    agentFiles,
    agentAttachmentReferences = [],
  }: MessageItemProps) => {
    const { t } = useTranslation('chat')
    const serviceHub = useServiceHub()
    const selectedModel = useModelProvider((state) => state.selectedModel)
    const [previewSource, setPreviewSource] =
      useState<AttachmentPreviewSource | null>(null)
    // Keep an in-progress draft with its message across thread renders.
    const [isEditing, setIsEditing] = useState(false)

    const handleRegenerate = useCallback(() => {
      onRegenerate?.(message.id)
    }, [onRegenerate, message.id])

    const handleEditSave = useCallback(
      (newText: string) => {
        setIsEditing(false)
        onEdit?.(message.id, newText)
      },
      [onEdit, message.id]
    )

    const handleEditCancel = useCallback(() => setIsEditing(false), [])

    const handleDelete = useCallback(() => {
      onDelete?.(message.id)
    }, [onDelete, message.id])

    const getThinkingMessage = useCallback(
      (thinking: boolean, duration?: number) => {
        if (thinking) {
          return t('activity.thinkingFor', { count: duration ?? 1 })
        }
        if (duration === undefined) {
          return t('activity.reasoned')
        }
        return t('activity.thoughtFor', { count: duration })
      },
      [t]
    )

    const isStreaming = isLastMessage && status === CHAT_STATUS.STREAMING
    const agentRunStatus = (
      message.metadata as { agent_run?: AgentRunSummary } | undefined
    )?.agent_run?.status
    // Agent metadata owns its lifecycle; Chat's transport flags can lag a
    // terminal agent event or go idle while permission is being requested.
    const isRequestActive =
      isLastMessage &&
      message.role === 'assistant' &&
      (agentRunStatus !== undefined
        ? isAgentTurnActive(agentRunStatus)
        : (requestActive ??
          (status === CHAT_STATUS.STREAMING ||
            status === CHAT_STATUS.SUBMITTED)))
    const isAgentMessage = Boolean(
      (message.metadata as { agent_run?: unknown } | undefined)?.agent_run
    )
    const agentFileReferences = useMemo(
      () =>
        isAgentMessage
          ? [
              ...agentAttachmentReferences,
              ...extractAgentToolPaths(message.parts),
            ]
          : [],
      [agentAttachmentReferences, isAgentMessage, message.parts]
    )
    // Passages the message's retrieve calls returned, for citation chips.
    const docCitations = useMemo(
      () =>
        message.role === 'assistant'
          ? collectDocCitations(message.parts)
          : emptyDocCitationIndex(),
      [message.parts, message.role]
    )
    const fileLinks = useMemo(
      () =>
        agentFiles && message.role === 'assistant'
          ? agentFileLinks(message.parts, agentFiles.workspace)
          : undefined,
      [agentFiles, message.role, message.parts]
    )
    const messageMarkdownComponents = useMemo(
      () => ({
        a: ({
          href,
          children,
          target,
          rel,
          ...props
        }: ComponentPropsWithoutRef<'a'>) => {
          const citationKey = href ? docCitationKeyFromHref(href) : null
          if (citationKey) {
            const citation = docCitations.byKey.get(citationKey)
            return citation ? (
              <DocCitationChip citation={citation} />
            ) : (
              <span>{children}</span>
            )
          }

          const filePath = href ? agentFilePathFromHref(href) : null
          if (agentFiles && (filePath || href?.startsWith(FILE_LINK_PREFIX))) {
            const file =
              filePath && resolveWorkspaceFile(filePath, agentFiles.workspace)
            if (!file) return <span>{children}</span>
            const Icon = workspaceLinkIcon(file.relativePath)
            return (
              <button
                type="button"
                role="link"
                title={filePath}
                className="inline cursor-pointer text-start font-medium text-blue-600 hover:underline focus-visible:underline underline-offset-2 [overflow-wrap:anywhere] dark:text-blue-400"
                onClick={() => void openLinkedFile(agentFiles, file)}
              >
                <Icon
                  aria-hidden
                  className="inline size-[1em] align-[-0.13em] me-[0.3em]"
                />
                {children}
              </button>
            )
          }
          if (!filePath) {
            return (
              <a
                href={href}
                target={target ?? '_blank'}
                rel={rel ?? 'noopener noreferrer'}
                {...props}
              >
                {children}
              </a>
            )
          }

          return (
            <a
              href={href}
              {...props}
              className={cn(
                'font-medium text-blue-600 underline decoration-blue-500/40 underline-offset-2 hover:decoration-blue-600 focus-visible:decoration-blue-600 dark:text-blue-400 dark:hover:decoration-blue-400',
                props.className
              )}
              onClick={(event) => {
                event.preventDefault()
                if (!isPlatformTauri()) return
                void serviceHub
                  .opener()
                  .openPath(filePath)
                  .catch((error) => {
                    console.error('Failed to open Agent file:', error)
                  })
              }}
            >
              {children}
            </a>
          )
        },
      }),
      [serviceHub, docCitations, agentFiles]
    )

    // Extract file metadata from message text (for user messages with attachments)
    const attachedFiles = useMemo(() => {
      if (message.role !== 'user') return []

      const textParts = message.parts.filter(
        (part): part is { type: 'text'; text: string } =>
          part.type === CONTENT_TYPE.TEXT
      )

      if (textParts.length === 0) return []

      const { files } = extractFilesFromPrompt(textParts[0].text)
      return files
    }, [message.parts, message.role])

    const attachedFileSources = useMemo(
      () => messageAttachments(message.metadata),
      [message.metadata]
    )

    const renderAttachedFileChip = (file: FileMetadata, idx: number) => {
      const source = attachedFileSources.find((item) => item.name === file.name)
      const isVideo = VIDEO_EXTENSIONS.has(
        (file.type ?? file.name.split('.').pop() ?? '').toLowerCase()
      )
      return (
        <AttachmentChip
          key={`file-${idx}-${file.id}`}
          name={file.name}
          fileType={file.type}
          size={file.size}
          note={isVideo ? t('attachmentPreview.videoModelNote') : undefined}
          onOpen={source ? () => setPreviewSource(source) : undefined}
        />
      )
    }

    // Get full text content for copy button
    const getFullTextContent = useCallback(() => {
      return message.parts
        .filter(
          (part): part is { type: 'text'; text: string } =>
            part.type === CONTENT_TYPE.TEXT
        )
        .map((part) => part.text)
        .join('\n')
    }, [message.parts])

    const renderEditor = (key: string) => {
      const editor = (
        <InlineMessageEditor
          initialText={getFullTextContent()}
          onSave={handleEditSave}
          onCancel={handleEditCancel}
        />
      )

      if (message.role !== 'user') {
        return (
          <div key={key} className="w-full">
            {editor}
          </div>
        )
      }

      return (
        <div key={key} className="w-full">
          <div className="flex justify-end w-full text-start">
            {/* `w-full` instead of the bubble's `inline-block`, so clearing the
                text does not collapse the box to caret width. */}
            <div className="chat-user-bubble bg-secondary relative text-foreground p-2 rounded-md w-full max-w-[80%]">
              {attachedFiles.length > 0 && (
                <div className="flex flex-wrap gap-2 mb-3">
                  {attachedFiles.map(renderAttachedFileChip)}
                </div>
              )}
              {editor}
            </div>
          </div>
        </div>
      )
    }

    const renderTextBlock = (block: TextTraceBlock, index: number) => {
      const isLastBlock = index === traceBlocks.length - 1
      const userText =
        message.role === 'user'
          ? extractFilesFromPrompt(block.text).cleanPrompt
          : undefined
      const reply =
        userText !== undefined && block.key === firstTextBlockKey
          ? readQuotedReply(userText, message.metadata)
          : undefined
      const displayText = reply?.question ?? userText ?? block.text

      if (
        !reply &&
        !displayText.trim() &&
        message.role === 'user' &&
        attachedFiles.length === 0
      ) {
        return null
      }

      // The editor owns the whole message text, because that is what the save
      // handler writes back: a single text part. So only the first text block
      // turns into an editor, and the rest are folded into it.
      if (isEditing) {
        if (block.key !== firstTextBlockKey) return null
        return renderEditor(block.key)
      }

      if (planPreviewId && block === planBlock) {
        return (
          <PlanCard key={block.key} id={planPreviewId} markdown={block.text} />
        )
      }

      // Citation labels first: an Agent file link would otherwise claim the
      // file name inside `[FINDINGS.md §13]`.
      const assistantText =
        message.role === 'assistant'
          ? linkAgentFileReferences(
              linkDocCitations(
                block.text,
                docCitations,
                t('docCitation.document')
              ),
              isAgentMessage ? agentFileReferences : []
            )
          : block.text

      return (
        <div
          key={block.key}
          className={cn('w-full', planBlock && 'my-3')}
          data-chat-selectable={message.role === 'assistant' || undefined}
        >
          {message.role === 'user' ? (
            <div className="flex justify-end w-full h-full text-start wrap-break-word whitespace-normal">
              <div className="chat-user-bubble bg-secondary relative text-foreground p-2 rounded-md inline-block max-w-[80%]">
                {attachedFiles.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-3">
                    {attachedFiles.map(renderAttachedFileChip)}
                  </div>
                )}
                {reply && (
                  <blockquote
                    data-chat-selectable
                    dir="auto"
                    className="chat-user-quote"
                  >
                    <span aria-hidden="true">“</span>
                    {reply.quote.text}
                  </blockquote>
                )}
                {displayText && (
                  <div
                    data-chat-selectable
                    dir="auto"
                    className="select-text whitespace-pre-wrap"
                  >
                    {displayText}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <RenderMarkdown
              content={assistantText}
              fileLinks={fileLinks}
              taskScope={
                chatThreadId
                  ? { threadId: chatThreadId, part: block.key }
                  : undefined
              }
              components={
                agentFiles ||
                isAgentMessage ||
                docCitations.byKey.size > 0 ||
                containsAgentFileLink(assistantText)
                  ? messageMarkdownComponents
                  : undefined
              }
              // The thread page reports `submitted` for the whole request, so
              // `status === 'streaming'` alone would leave HTML artifacts
              // thinking they are complete and re-render the iframe per token.
              isStreaming={(isStreaming || isRequestActive) && isLastBlock}
              messageId={message.id}
              isAnimating={isAnimating}
              enableHtmlPreview
            />
          )}
        </div>
      )
    }

    const renderFileBlock = (block: FileTraceBlock) => {
      return (
        <div
          key={block.key}
          className={cn(
            'flex w-full mt-2 mb-2',
            message.role === 'user' ? 'justify-end' : 'justify-start'
          )}
        >
          <button
            type="button"
            className="block overflow-hidden rounded-md border border-border max-w-[80%] cursor-pointer"
            onClick={() =>
              setPreviewSource({
                name: block.filename || t('attachmentPreview.image'),
                url: block.url,
                mimeType: block.mediaType,
              })
            }
          >
            <img
              src={block.url}
              alt={block.filename || 'Attached image'}
              className="max-h-80 w-auto object-contain"
            />
          </button>
        </div>
      )
    }

    const renderAudioBlock = (block: AudioTraceBlock) => {
      return (
        <div
          key={block.key}
          className={cn(
            'flex w-full mt-2 mb-2',
            message.role === 'user' ? 'justify-end' : 'justify-start'
          )}
        >
          <AudioPlayer
            src={block.url}
            mediaType={block.mediaType}
            filename={block.filename}
            className="w-80 max-w-[80%]"
          />
        </div>
      )
    }

    const renderReasoningBlock = (block: ReasoningTraceBlock) => {
      // A reasoning part commonly reports `done` while the same turn pauses
      // for tools. The disclosure belongs to the enclosing turn, so it must
      // not finalize and restart as individual reasoning parts come and go.
      const reasoningActive = isRequestActive

      return (
        <Reasoning
          key={block.key}
          className="mb-5"
          isStreaming={reasoningActive}
          defaultOpen={false}
        >
          <ReasoningTrigger getThinkingMessage={getThinkingMessage} />
          <ReasoningViewport
            ref={reasoningActive ? reasoningContainerRef : null}
            onScroll={reasoningActive ? onReasoningScroll : undefined}
          >
            <ReasoningContent data-chat-selectable isStreaming={reasoningActive}>
              {block.items.map((item) => item.text).join('\n\n')}
            </ReasoningContent>
          </ReasoningViewport>
        </Reasoning>
      )
    }

    const renderActivityBlock = (block: ActivityTraceBlock) => {
      const active = isRequestActive
      const error = block.agentSummary?.error
      // Pending agent calls already have input-available parts. Permission
      // waits must still say Working until the run resumes executing them.
      const awaitingPermission =
        agentRunStatus === 'awaiting_approval' ||
        agentRunStatus === 'awaiting_folder_access'

      if (!block.tools.length && !error && !active) {
        return null
      }

      return (
        <div key={block.key} className="not-prose mb-3 empty:hidden">
          {(block.tools.length > 0 || active) && (
            <ToolActivityGroup
              tools={block.tools}
              active={active}
              working={awaitingPermission}
              onRetry={onRegenerate ? handleRegenerate : undefined}
            />
          )}
          {error &&
            (() => {
              const copy = agentErrorCopy(error)
              return (
                <div
                  role="alert"
                  className="mt-3 flex items-start gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-3"
                  data-testid="agent-error-card"
                >
                  <IconAlertCircle
                    size={18}
                    className="mt-0.5 shrink-0 text-destructive"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{t(copy.titleKey)}</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {t(copy.bodyKey)}
                    </p>
                  </div>
                  {onRegenerate && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={handleRegenerate}
                    >
                      {t('chat:agentError.retry')}
                    </Button>
                  )}
                </div>
              )
            })()}
        </div>
      )
    }

    const { traceBlocks, cards } = useMemo(() => {
      const cards = new Map<string, string>()
      const parts = message.parts.filter((part) => {
        if (
          part.type !== 'tool-schedule_task' ||
          part.state !== 'output-available' ||
          typeof part.output !== 'string'
        ) return true
        try {
          const receipt = JSON.parse(part.output)?.scheduledProposal
          if (typeof receipt !== 'string') return true
          cards.set(part.toolCallId, receipt)
          return false
        } catch {
          // List results and validation errors remain ordinary tool activity.
          return true
        }
      })
      const traceBlocks = buildTraceBlocks(cards.size ? { ...message, parts } : message, {
        ensureActivity: isRequestActive,
      })
      return { traceBlocks, cards }
    }, [message, isRequestActive])

    const openInput = (source: { name: string; url?: string; mimeType?: string; inlineContent?: string }, key: string) => {
      const preview = useWorkspacePreviewStore.getState()
      if (!agentFiles || preview.threadId !== agentFiles.threadId) return
      useRunSettingsPanel.getState().close()
      preview.openAttachment({ ...source, kind: 'attachment', id: `attachment:${message.id}:${key}` })
    }
    const inputs = agentFiles && message.role === 'user' ? piAttachments(message.metadata) : undefined
    const plan = planPreviewId && planMetadata(message)
    const planBlock = plan
      ? traceBlocks.filter((block) => block.kind === 'text')[plan.planTextIndex]
      : undefined

    // A message with only attachments has no text block to anchor the editor
    // to — `buildTraceBlocks` drops blank text parts — so it gets a standalone
    // editor appended below the blocks instead.
    const firstTextBlockKey = useMemo(
      () => traceBlocks.find((block) => block.kind === 'text')?.key,
      [traceBlocks]
    )

    return (
      <div
        className="w-full mb-4"
        data-message-id={message.id}
        data-message-role={message.role}
        data-last-message={isLastMessage || undefined}
      >
        {agentFiles && message.role === 'user' && (
          <div className="mb-2 ml-auto flex w-fit max-w-[90%] min-w-0 flex-col gap-2 empty:hidden">
            {inputs?.documents.map(({ name, inlineContent }, index) => (
              <TaskCard
                key={index}
                source="attached"
                name={name}
                size={new TextEncoder().encode(inlineContent).length}
                open={() => openInput({ name, inlineContent }, `document:${index}`)}
              />
            ))}
            {traceBlocks.filter(block => block.kind === 'file').map((block, index) => {
              const name = block.filename || inputs?.images[index] || t('attachmentPreview.image')
              const encoded = block.url.slice(block.url.indexOf(',') + 1)
              const size = block.url.startsWith('data:') ? Math.floor(encoded.replace(/=+$/, '').length * 3 / 4) : undefined
              return (
                <TaskCard
                  key={block.key}
                  source="attached"
                  name={name}
                  size={size}
                  open={() => openInput({ name, url: block.url, mimeType: block.mediaType }, `image:${index}`)}
                />
              )
            })}
          </div>
        )}
        {/* Render message parts */}
        {traceBlocks.map((block, index) => {
          switch (block.kind) {
            case 'text':
              return renderTextBlock(block, index)
            case 'file':
              return agentFiles && message.role === 'user' ? null : renderFileBlock(block)
            case 'audio':
              return renderAudioBlock(block)
            case 'reasoning':
              return renderReasoningBlock(block)
            case 'activity':
              return renderActivityBlock(block)
            default:
              return null
          }
        })}

        {message.role === 'assistant' &&
          Array.from(cards, ([id, receipt]) => (
            <Suspense key={id} fallback={null}>
              <ScheduleCard receipt={receipt} />
            </Suspense>
          ))}

        {isEditing && !firstTextBlockKey && renderEditor('inline-editor')}

        {/* Message actions for user messages */}
        {message.role === 'user' && !hideActions && !isEditing && (
          <div
            data-message-toolbar
            className="flex items-center justify-end gap-1 text-muted-foreground text-xs mt-4"
          >
            <CopyButton
              className="message-copy"
              text={getFullTextContent()}
              ariaLabel={t('common:copy')}
            />

            {onEdit && status !== CHAT_STATUS.STREAMING && (
              <Button
                variant="ghost"
                size="icon-xs"
                role="button"
                tabIndex={0}
                disabled={!selectedModel}
                title={t('common:editMessage')}
                aria-label={t('common:editMessage')}
                onClick={() => setIsEditing(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setIsEditing(true)
                  }
                }}
              >
                <IconPencil size={16} />
              </Button>
            )}

            {onDelete && status !== CHAT_STATUS.STREAMING && (
              <MessageMoreMenu onDelete={handleDelete} />
            )}
          </div>
        )}

        {/* Message actions for assistant messages (non-tool) */}
        {message.role === 'assistant' && (
          <div
            className="mt-3 flex min-h-6 flex-wrap items-center gap-2 text-xs text-muted-foreground"
            data-testid="assistant-message-actions"
          >
            <div
              data-message-toolbar
              className={cn(
                'flex items-center gap-1',
                (isRequestActive || hideActions || isEditing) && 'hidden'
              )}
            >
              <CopyButton
                className="message-copy"
                text={getFullTextContent()}
                ariaLabel={t('common:copy')}
              />

              {selectedModel &&
                onRegenerate &&
                !isStreaming &&
                isLastMessage && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    onClick={handleRegenerate}
                    title={t('common:regenerate')}
                    aria-label={t('common:regenerate')}
                  >
                    <IconRefresh size={16} />
                  </Button>
                )}
              {!isStreaming && (onEdit || onDelete) && (
                <MessageMoreMenu
                  onEdit={onEdit ? () => setIsEditing(true) : undefined}
                  onDelete={onDelete ? handleDelete : undefined}
                />
              )}
            </div>

            {!isRequestActive && (
              <TokenSpeedIndicator
                streaming={false}
                metadata={
                  message.metadata as Record<string, unknown> | undefined
                }
              />
            )}
          </div>
        )}

        <AttachmentPreviewDialog
          source={previewSource}
          onClose={() => setPreviewSource(null)}
        />
      </div>
    )
  },
  (prevProps, nextProps) => {
    // Always re-render if streaming and this is the last message
    if (
      nextProps.isLastMessage &&
      (nextProps.status === CHAT_STATUS.STREAMING ||
        nextProps.status === CHAT_STATUS.SUBMITTED)
    ) {
      return false
    }

    return (
      prevProps.agentFiles === nextProps.agentFiles &&
      prevProps.chatThreadId === nextProps.chatThreadId &&
      prevProps.message === nextProps.message &&
      prevProps.isFirstMessage === nextProps.isFirstMessage &&
      prevProps.isLastMessage === nextProps.isLastMessage &&
      prevProps.status === nextProps.status &&
      prevProps.requestActive === nextProps.requestActive &&
      prevProps.showAssistant === nextProps.showAssistant &&
      prevProps.planPreviewId === nextProps.planPreviewId &&
      prevProps.hideActions === nextProps.hideActions &&
      prevProps.onEdit === nextProps.onEdit &&
      prevProps.onDelete === nextProps.onDelete &&
      prevProps.onRegenerate === nextProps.onRegenerate &&
      prevProps.onReasoningScroll === nextProps.onReasoningScroll &&
      prevProps.agentAttachmentReferences ===
        nextProps.agentAttachmentReferences
    )
  }
)

MessageItem.displayName = 'MessageItem'

const ScheduleCard = lazy(() =>
  import('./scheduled/ScheduleCard').then((m) => ({ default: m.StoredScheduleCard }))
)
