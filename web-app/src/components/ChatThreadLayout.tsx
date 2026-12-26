import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useStickToBottomContext } from 'use-stick-to-bottom'
import { ChatFind } from '@/containers/ChatFindBar'
import { ChatSelectionQuote } from '@/containers/ChatSelectionQuote'
import type { QuotedReply } from '@/lib/quoted-reply'
import { ConversationTabs } from '@/containers/ConversationTabs'
import { AgentWorkspaceLayout } from '@/containers/AgentWorkspaceLayout'
import { CompanionChat, SplitPaneClose } from '@/containers/CompanionChat'
import { useThreads } from '@/hooks/useThreads'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import {
  otherChatSide,
  readingPositions,
  splitChatMediaQuery,
  useConversationLayout,
} from '@/stores/conversation-layout-store'
import { useTranslation } from '@/i18n/react-i18next-compat'
import ConversationHeader from '@/components/ConversationHeader'
import {
  Conversation,
  ConversationAutoScroll,
  ConversationContent,
  ConversationScrollButton,
} from '@/components/ai-elements/conversation'

// Only the routed pane owns the composer. Restore the reading position when
// the same chat returns from the adjacent pane or another tab.
function ReadingPosition({ threadId }: { threadId: string }) {
  const { scrollRef, stopScroll } = useStickToBottomContext()
  useLayoutEffect(() => {
    const viewport = scrollRef.current
    if (!viewport) return
    const saved = readingPositions.get(threadId)
    if (saved !== undefined) {
      stopScroll()
      viewport.scrollTop = saved
    }
    const save = () => {
      if (
        viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <=
        2
      )
        readingPositions.delete(threadId)
      else readingPositions.set(threadId, Math.max(0, viewport.scrollTop))
    }
    viewport.addEventListener('scroll', save)
    return () => viewport.removeEventListener('scroll', save)
  }, [threadId, scrollRef, stopScroll])
  return null
}

export function ChatThreadLayout({
  threadId,
  title,
  scrollTrigger,
  onQuote,
  children,
  composer,
  workspaceProps = { workspace: { externalRoots: [] } },
}: {
  threadId: string
  title?: string
  scrollTrigger?: string
  onQuote?: (quote: QuotedReply) => void
  children: ReactNode
  composer: ReactNode
  workspaceProps?: Pick<
    ComponentProps<typeof AgentWorkspaceLayout>,
    'resources' | 'projectId' | 'workspace' | 'onAddExternal' | 'isGenerating'
  >
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const split = useConversationLayout((state) => state.split)
  const wide = useMediaQuery(splitChatMediaQuery, undefined, {
    getInitialValueInEffect: false,
  })
  const side =
    split?.left === threadId
      ? 'left'
      : split?.right === threadId
        ? 'right'
        : undefined
  const root = useRef<HTMLDivElement>(null)
  const [fits, setFits] = useState(false)
  useLayoutEffect(() => {
    const pane = root.current
    if (!pane) return
    const update = () => setFits(pane.clientWidth >= 700)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(pane)
    return () => observer.disconnect()
  }, [])
  const otherId =
    wide && fits && side ? split?.[otherChatSide(side)] : undefined
  const companion = useThreads((state) =>
    otherId ? state.threads[otherId] : undefined
  )
  const closeSplit = useConversationLayout((state) => state.closeSplit)
  const activate = async () => {
    if (otherId)
      await navigate({
        to: '/threads/$threadId',
        params: { threadId: otherId },
      })
  }
  const name = title || t('common:newChat')

  return (
    <div
      ref={root}
      className="chat-thread conversation-split h-full overflow-hidden"
      data-split={companion ? true : undefined}
    >
      <ConversationHeader mode="chat" threadId={threadId}>
        <div className="flex min-w-0 items-center gap-2">
          <ConversationTabs fits={fits} threadId={threadId} title={title} />
        </div>
      </ConversationHeader>
      <div className="split-panes">
        <section
          className="split-active-pane"
          data-chat-side={side}
          aria-label={name}
        >
          {companion && (
            <header className="split-pane-header">
              <h1 className="mr-auto truncate font-medium" title={name}>
                {name}
              </h1>
              <SplitPaneClose
                onClick={() => void activate().then(closeSplit)}
              />
            </header>
          )}
          <AgentWorkspaceLayout
            threadView
            threadId={threadId}
            refreshKey={0}
            {...workspaceProps}
          >
            <div className="relative min-h-0 flex-1">
              <Conversation
                key={threadId}
                className="absolute inset-0 text-start"
                initial={readingPositions.has(threadId) ? false : 'instant'}
              >
                <ConversationContent className="thread-messages mx-auto py-6">
                  {children}
                </ConversationContent>
                <ChatFind />
                {onQuote && <ChatSelectionQuote onQuote={onQuote} />}
                <ReadingPosition threadId={threadId} />
                <ConversationAutoScroll trigger={scrollTrigger} />
                <ConversationScrollButton />
              </Conversation>
            </div>
            <div className="thread-composer mx-auto shrink-0 pt-4 pb-2">
              {composer}
            </div>
          </AgentWorkspaceLayout>
        </section>
        {companion && otherId && side && (
          <section
            className="split-companion-pane"
            data-chat-side={otherChatSide(side)}
            aria-label={companion.title}
          >
            <CompanionChat
              key={otherId}
              threadId={otherId}
              onActivate={() => void activate()}
              onClose={closeSplit}
            />
          </section>
        )}
      </div>
    </div>
  )
}
