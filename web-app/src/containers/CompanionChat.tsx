import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { X } from '@/components/icons/lucide'
import { Button } from '@/components/ui/button'
import type { UIMessage } from 'ai'
import { getServiceHub } from '@/hooks/useServiceHub'
import { useMessages } from '@/hooks/useMessages'
import { selectDraft, usePrompt } from '@/hooks/usePrompt'
import { useThreads } from '@/hooks/useThreads'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { convertThreadMessagesToUIMessages } from '@/lib/messages'
import { useChatSessions } from '@/stores/chat-session-store'
import { readingPositions } from '@/stores/conversation-layout-store'
import { MessageItem } from './MessageItem'

export function SplitPaneClose({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation()
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      onClick={onClick}
      aria-label={t('chat:tabs.closePane')}
    >
      <X aria-hidden />
    </Button>
  )
}

const EMPTY_MESSAGES: UIMessage[] = []

export function CompanionChat({
  threadId,
  onActivate,
  onClose,
}: {
  threadId: string
  onActivate: () => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const title =
    useThreads((state) => state.threads[threadId]?.title) || t('common:newChat')
  const draft = usePrompt(selectDraft(threadId))
  const chat = useChatSessions((state) => state.sessions[threadId]?.chat)
  const status = useChatSessions(
    (state) => state.sessions[threadId]?.status ?? 'ready'
  )
  const saved = useMessages((state) => state.messages[threadId])
  const subscribe = useCallback(
    (update: () => void) =>
      chat?.['~registerMessagesCallback'](update, 50) ?? (() => {}),
    [chat]
  )
  const live = useSyncExternalStore(
    subscribe,
    () => chat?.messages ?? EMPTY_MESSAGES
  )
  const history = useMemo(
    () => (saved ? convertThreadMessagesToUIMessages(saved) : EMPTY_MESSAGES),
    [saved]
  )
  const messages = live.length ? live : history
  const hasMessages = messages.length > 0
  const scroll = useRef<HTMLDivElement>(null)
  const following = useRef(readingPositions.get(threadId) === undefined)
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    if (saved || live.length) return
    let active = true
    void getServiceHub()
      .messages()
      .fetchMessages(threadId)
      .then((history) => {
        if (
          active &&
          useThreads.getState().threads[threadId] &&
          !useMessages.getState().messages[threadId]
        ) {
          useMessages.getState().setMessages(threadId, history)
        }
      })
      .catch(() => {
        if (active) setUnavailable(true)
      })
    return () => {
      active = false
    }
  }, [threadId, saved, live.length])

  useLayoutEffect(() => {
    if (scroll.current && hasMessages) {
      scroll.current.scrollTop =
        readingPositions.get(threadId) ?? scroll.current.scrollHeight
    }
  }, [threadId, hasMessages])

  useLayoutEffect(() => {
    if (scroll.current && following.current)
      scroll.current.scrollTop = scroll.current.scrollHeight
  }, [messages])

  return (
    <div className="split-companion">
      <header className="split-pane-header">
        <button
          type="button"
          className="split-companion-title truncate"
          onClick={onActivate}
        >
          {title}
        </button>
        <SplitPaneClose onClick={onClose} />
      </header>
      <div
        ref={scroll}
        className="split-companion-scroll"
        role="log"
        aria-label={title}
        onScroll={(event) => {
          const el = event.currentTarget
          following.current =
            el.scrollHeight - el.clientHeight - el.scrollTop <= 2
          if (following.current) readingPositions.delete(threadId)
          else readingPositions.set(threadId, el.scrollTop)
        }}
      >
        {unavailable && !messages.length && (
          <p className="text-muted-foreground">
            {t('chat:tabs.historyUnavailable')}
          </p>
        )}
        {messages.map((message, index) => (
          <MessageItem
            key={message.id}
            message={message}
            chatThreadId={threadId}
            status={status}
            isFirstMessage={index === 0}
            isLastMessage={index === messages.length - 1}
            isAnimating={false}
            hideActions
          />
        ))}
      </div>
      <button
        type="button"
        className="split-companion-input"
        onClick={onActivate}
      >
        <span className="truncate">
          {draft || t('common:placeholder.chatInput')}
        </span>
      </button>
    </div>
  )
}
