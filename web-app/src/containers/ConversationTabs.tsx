import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Plus, X } from '@/components/icons/lucide'
import { ContextMenu } from 'radix-ui'
import { ContextMenuContent } from '@/components/ui/context-menu-content'
import { cn } from '@/lib/utils'
import { TEMPORARY_CHAT_ID } from '@/constants/chat'
import {
  homeFor,
  startNewChat,
  threadRoute,
  type ChatMode,
} from '@/lib/pi/navigation'
import { useHeaderOverlay } from '@/stores/header-overlay-store'
import { useThreads } from '@/hooks/useThreads'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  splitChatMediaQuery,
  useConversationLayout,
  type ChatSide,
} from '@/stores/conversation-layout-store'

type Drop =
  | { anchor: string; after: boolean }
  | { side: ChatSide; pane: Element }

function destination(
  strip: HTMLElement,
  event: PointerEvent,
  pane?: Element | null
): Drop | undefined {
  const { clientX: x, clientY: y } = event
  const area = strip.getBoundingClientRect()
  if (
    y >= area.top - 6 &&
    y <= area.bottom + 6 &&
    x >= area.left - 4 &&
    x <= area.right + 4
  ) {
    const rtl = getComputedStyle(strip).direction === 'rtl'
    const tabs = strip.querySelectorAll<HTMLElement>('[data-chat-tab-id]')
    for (const tab of tabs) {
      const box = tab.getBoundingClientRect()
      const mid = box.left + box.width / 2
      if (rtl ? x > mid : x < mid)
        return { anchor: tab.dataset.chatTabId!, after: false }
    }
    const last = tabs[tabs.length - 1]
    if (last) return { anchor: last.dataset.chatTabId!, after: true }
  }
  if (!pane) return
  const box = pane.getBoundingClientRect()
  if (y > area.bottom && y < box.bottom && x >= box.left && x <= box.right)
    return { side: x < box.left + box.width / 2 ? 'left' : 'right', pane }
}

export function ConversationTabs({
  threadId,
  title,
  mode = 'chat',
  fits = true,
}: {
  threadId?: string
  title?: string
  mode?: ChatMode
  fits?: boolean
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const threads = useThreads((state) => state.threads)
  const openIds = useConversationLayout((state) => state.ids)
  const split = useConversationLayout((state) => state.split)
  const wide = useMediaQuery(splitChatMediaQuery, undefined, {
    getInitialValueInEffect: false,
  })
  const overlay = useHeaderOverlay((state) => state.rightOverlayButtons)
  const strip = useRef<HTMLDivElement>(null)
  const origin = useRef<{ x: number; y: number; dragging: boolean } | null>(
    null
  )
  const [drop, setDrop] = useState<Drop>()
  const activeId =
    threadId && threadId !== TEMPORARY_CHAT_ID && threads[threadId]
      ? threadId
      : undefined
  const tabs = openIds.filter(
    (id) =>
      threads[id] &&
      (threads[id].metadata?.kind === 'agent') === (mode === 'agent')
  )
  const canSplit = wide && fits && mode === 'chat' && tabs.length > 1
  const splitTarget = () =>
    canSplit ? strip.current?.closest('.conversation-split') : null
  const draftTitle = t(mode === 'agent' ? 'chat:pi.new' : 'common:newChat')

  useLayoutEffect(() => {
    if (activeId)
      useConversationLayout.getState().open(activeId, mode === 'agent')
  }, [activeId, mode])
  useLayoutEffect(() => {
    const row = strip.current
    if (!row) return
    const reveal = () => {
      const current = row.querySelector<HTMLElement>('.chat-tab[data-active]')
      current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(row)
    return () => observer.disconnect()
  }, [activeId, openIds, mode])

  const goTo = (id: string, replace = false) =>
    navigate({
      to: threadRoute(threads[id]),
      params: { threadId: id },
      replace,
    })
  const closeTab = async (id: string) => {
    if (id === activeId) {
      const index = tabs.indexOf(id)
      const other =
        split?.left === id
          ? split.right
          : split?.right === id
            ? split.left
            : undefined
      const next =
        other && tabs.includes(other)
          ? other
          : (tabs[index + 1] ?? tabs[index - 1])
      if (next) await goTo(next, true)
      else await navigate({ to: homeFor(mode), replace: true })
    }
    useConversationLayout.getState().close(id)
  }
  const openInSplit = (id: string, side: ChatSide) => {
    const companion =
      activeId && activeId !== id
        ? activeId
        : [...tabs].reverse().find((tab) => tab !== id)
    if (!companion) return
    useConversationLayout.getState().move(id, side, companion)
    if (activeId !== id) void goTo(id)
  }
  // Tauri reserves native drops for file attachments. Capture pointer movement
  // inside the strip instead, keeping the context menu usable on every platform.
  const dragStart = (event: PointerEvent<HTMLButtonElement>) => {
    origin.current = null
    if (tabs.length < 2 || event.button !== 0 || event.pointerType === 'touch')
      return
    origin.current = { x: event.clientX, y: event.clientY, dragging: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const dragMove = (event: PointerEvent<HTMLButtonElement>) => {
    const start = origin.current
    if (
      !start ||
      !strip.current ||
      !event.currentTarget.hasPointerCapture(event.pointerId)
    )
      return
    if (
      !start.dragging &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5
    )
      return
    start.dragging = true
    setDrop(destination(strip.current, event, splitTarget()))
  }
  const finish = (id: string, event: PointerEvent<HTMLButtonElement>) => {
    setDrop(undefined)
    if (!origin.current?.dragging || !strip.current) return
    const target = destination(strip.current, event, splitTarget())
    if (!target) return
    if ('side' in target) openInSplit(id, target.side)
    else
      useConversationLayout.getState().reorder(id, target.anchor, target.after)
  }

  const overlaySpace =
    overlay === 1
      ? 'pr-10'
      : overlay === 2
        ? 'pr-20'
        : overlay >= 3
          ? 'pr-30'
          : ''
  if (threadId && !activeId)
    return (
      <h1 className={cn('truncate font-medium', overlaySpace)}>
        {title || t('common:newChat')}
      </h1>
    )
  if (!tabs.length) return null

  return (
    <>
      {threadId && (
        <h1 className={cn('truncate font-medium md:hidden', overlaySpace)}>
          {title || t('common:newChat')}
        </h1>
      )}
      <nav
        className={cn(
          'chat-tabs hidden min-w-0 flex-1 items-center md:flex',
          overlaySpace
        )}
        aria-label={t('chat:tabs.label')}
      >
        <div className="chat-tabs-controls">
          <div
            ref={strip}
            className="chat-tabs-scroll"
            data-dragging={Boolean(drop) || undefined}
          >
            {tabs.map((id, index) => {
              const active = id === activeId
              const label = threads[id].title || t('common:newChat')
              const previous = tabs[index - 1]
              const next = tabs[index + 1]
              return (
                <ContextMenu.Root key={id}>
                  <ContextMenu.Trigger asChild>
                    <div
                      className="chat-tab"
                      data-chat-tab-id={id}
                      data-active={active || undefined}
                      data-drop-side={
                        drop && 'anchor' in drop && drop.anchor === id
                          ? drop.after
                            ? 'after'
                            : 'before'
                          : undefined
                      }
                    >
                      <div className="chat-tab-surface">
                        <button
                          type="button"
                          title={label}
                          aria-current={active ? 'page' : undefined}
                          className="chat-tab-link"
                          onPointerDown={dragStart}
                          onPointerMove={dragMove}
                          onPointerUp={(event) => finish(id, event)}
                          onPointerCancel={() => {
                            origin.current = null
                            setDrop(undefined)
                          }}
                          aria-keyshortcuts="Shift+F10"
                          onKeyDown={(event) => {
                            if (event.key === 'Escape') {
                              setDrop(undefined)
                              origin.current = null
                              return
                            }
                            if (
                              event.key !== 'ContextMenu' &&
                              !(event.shiftKey && event.key === 'F10')
                            )
                              return
                            event.preventDefault()
                            const rect =
                              event.currentTarget.getBoundingClientRect()
                            event.currentTarget.dispatchEvent(
                              new MouseEvent('contextmenu', {
                                bubbles: true,
                                cancelable: true,
                                button: 2,
                                clientX: rect.left + rect.width / 2,
                                clientY: rect.bottom,
                              })
                            )
                          }}
                          onClick={(event) => {
                            if (
                              !active &&
                              (!event.detail || !origin.current?.dragging)
                            )
                              void goTo(id)
                            origin.current = null
                          }}
                        >
                          <span className="chat-tab-label truncate">
                            {label}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="chat-tab-close"
                          aria-label={t('chat:tabs.close', { title: label })}
                          onClick={() => void closeTab(id)}
                        >
                          <X size={12} aria-hidden />
                        </button>
                      </div>
                    </div>
                  </ContextMenu.Trigger>
                  <ContextMenu.Portal>
                    <ContextMenuContent className="chat-action-menu chat-tab-menu z-50 bg-popover text-popover-foreground">
                      {previous && (
                        <ContextMenu.Item
                          onSelect={() =>
                            useConversationLayout
                              .getState()
                              .reorder(id, previous, false)
                          }
                        >
                          {t('chat:tabs.moveEarlier')}
                        </ContextMenu.Item>
                      )}
                      {next && (
                        <ContextMenu.Item
                          onSelect={() =>
                            useConversationLayout
                              .getState()
                              .reorder(id, next, true)
                          }
                        >
                          {t('chat:tabs.moveLater')}
                        </ContextMenu.Item>
                      )}
                      {canSplit && (
                        <>
                          <ContextMenu.Item
                            onSelect={() => openInSplit(id, 'left')}
                          >
                            {t('chat:tabs.dropLeft')}
                          </ContextMenu.Item>
                          <ContextMenu.Item
                            onSelect={() => openInSplit(id, 'right')}
                          >
                            {t('chat:tabs.dropRight')}
                          </ContextMenu.Item>
                        </>
                      )}
                      <ContextMenu.Item onSelect={() => void closeTab(id)}>
                        {t('chat:tabs.closeSingle')}
                      </ContextMenu.Item>
                    </ContextMenuContent>
                  </ContextMenu.Portal>
                </ContextMenu.Root>
              )
            })}
            {!threadId && (
              <span className="chat-tab chat-tab-draft" data-active aria-current="page">
                <span className="chat-tab-surface">
                  <span className="chat-tab-link chat-tab-label truncate">{draftTitle}</span>
                </span>
              </span>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="chat-tabs-new"
            aria-label={t(mode === 'agent' ? 'chat:pi.new' : 'common:newChat')}
            onClick={() => void navigate({ to: startNewChat(mode) })}
          >
            <Plus size={14} aria-hidden />
          </Button>
        </div>
      </nav>
      {drop &&
        'side' in drop &&
        createPortal(
          <div className="split-drop-target" data-side={drop.side} aria-hidden>
            {t(
              drop.side === 'left'
                ? 'chat:tabs.dropLeft'
                : 'chat:tabs.dropRight'
            )}
          </div>,
          drop.pane
        )}
    </>
  )
}
