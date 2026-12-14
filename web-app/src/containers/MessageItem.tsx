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
import { IconAlertCircle, IconPencil, IconRefresh } from '@tabler/icons-react'
import { AudioPlayer } from '@/containers/AudioPlayer'
import { InlineMessageEditor } from '@/containers/InlineMessageEditor'
import { DeleteMessageDialog } from '@/containers/dialogs/DeleteMessageDialog'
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
  agentFilePathFromHref,
  containsAgentFileLink,
  type AgentFileReference,
  extractAgentToolPaths,
  linkAgentFileReferences,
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
  agentAttachmentReferences?: readonly AgentFileReference[]
}

export const MessageItem = memo(
  ({
    message,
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
      [serviceHub, docCitations]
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

    // Where each attached file lives on disk, and any text already pulled
    // out of it, from the metadata the send path recorded. The
    // `[ATTACHED_FILES]` block in the text carries names only.
    const attachedFileSources = useMemo(() => {
      const sources = new Map<string, AttachmentPreviewSource>()
      if (attachedFiles.length === 0) return sources
      const metadata = (message.metadata ?? {}) as {
        file_attachments?: unknown
        inline_file_contents?: unknown
      }
      const inlineContents = new Map<string, string>()
      if (Array.isArray(metadata.inline_file_contents)) {
        for (const entry of metadata.inline_file_contents) {
          if (
            typeof entry?.name === 'string' &&
            typeof entry?.content === 'string'
          ) {
            inlineContents.set(entry.name, entry.content)
          }
        }
      }
      if (Array.isArray(metadata.file_attachments)) {
        for (const entry of metadata.file_attachments) {
          if (
            typeof entry?.name !== 'string' ||
            typeof entry?.path !== 'string' ||
            sources.has(entry.name)
          ) {
            continue
          }
          const isVideo = entry.kind === 'video'
          sources.set(entry.name, {
            name: entry.name,
            path: entry.path,
            fileType:
              typeof entry.fileType === 'string' ? entry.fileType : undefined,
            size: typeof entry.size === 'number' ? entry.size : undefined,
            // A video's inline entry is the note the model got, not its text.
            inlineContent: isVideo ? undefined : inlineContents.get(entry.name),
          })
        }
      }
      return sources
    }, [attachedFiles.length, message.metadata])

    const renderAttachedFileChip = (file: FileMetadata, idx: number) => {
      const source = attachedFileSources.get(file.name)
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
            <div className="bg-secondary relative text-foreground p-2 rounded-md w-full max-w-[80%]">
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
      const displayText =
        message.role === 'user'
          ? extractFilesFromPrompt(block.text).cleanPrompt
          : block.text

      if (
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

      if (planPreviewId) {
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
        <div key={block.key} className="w-full">
          {message.role === 'user' ? (
            <div className="flex justify-end w-full h-full text-start wrap-break-word whitespace-normal">
              <div className="bg-secondary relative text-foreground p-2 rounded-md inline-block max-w-[80%]">
                {attachedFiles.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-3">
                    {attachedFiles.map(renderAttachedFileChip)}
                  </div>
                )}
                {displayText && (
                  <div dir="auto" className="select-text whitespace-pre-wrap">
                    {displayText}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <RenderMarkdown
              content={assistantText}
              components={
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
            <ReasoningContent isStreaming={reasoningActive}>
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

    // A message with only attachments has no text block to anchor the editor
    // to — `buildTraceBlocks` drops blank text parts — so it gets a standalone
    // editor appended below the blocks instead.
    const firstTextBlockKey = useMemo(
      () => traceBlocks.find((block) => block.kind === 'text')?.key,
      [traceBlocks]
    )

    return (
      <div className="w-full mb-4">
        {/* Render message parts */}
        {traceBlocks.map((block, index) => {
          switch (block.kind) {
            case 'text':
              return renderTextBlock(block, index)
            case 'file':
              return renderFileBlock(block)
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
          <div className="flex items-center justify-end gap-1 text-muted-foreground text-xs mt-4">
            <CopyButton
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
              <DeleteMessageDialog onDelete={handleDelete} />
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
              className={cn(
                'flex items-center gap-1',
                (isRequestActive || hideActions || isEditing) && 'hidden'
              )}
            >
              <CopyButton
                text={getFullTextContent()}
                ariaLabel={t('common:copy')}
              />

              {onEdit && !isStreaming && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  role="button"
                  tabIndex={0}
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

              {onDelete && !isStreaming && (
                <DeleteMessageDialog onDelete={handleDelete} />
              )}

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
