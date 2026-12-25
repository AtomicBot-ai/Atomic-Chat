import { useEffect, useState } from 'react'
import { useStickToBottomContext } from 'use-stick-to-bottom'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { type QuotedReply } from '@/lib/quoted-reply'

type SelectionQuote = QuotedReply & { x: number; y: number }
export function ChatSelectionQuote({
  onQuote,
}: {
  onQuote: (quote: QuotedReply) => void
}) {
  const { scrollRef: scopeRef } = useStickToBottomContext()
  const { t } = useTranslation('chat')
  const [selection, setSelection] = useState<SelectionQuote | null>(null)
  useEffect(() => {
    let dragging = false
    let frame = 0
    const read = () => {
      const selected = window.getSelection()
      if (!selected || selected.isCollapsed || !selected.rangeCount) {
        setSelection(null)
        return
      }
      const range = selected.getRangeAt(0)
      const start =
        range.startContainer instanceof Element
          ? range.startContainer
          : range.startContainer.parentElement
      const end =
        range.endContainer instanceof Element
          ? range.endContainer
          : range.endContainer.parentElement
      const turn = start?.closest<HTMLElement>('[data-message-id]')
      const text = selected.toString().trim()
      if (
        !text ||
        !turn ||
        !scopeRef.current?.contains(turn) ||
        turn !== end?.closest('[data-message-id]') ||
        !start?.closest('[data-chat-selectable]') ||
        !end?.closest('[data-chat-selectable]') ||
        start.closest('textarea,input,[contenteditable=true]') ||
        end?.closest('textarea,input,[contenteditable=true]')
      ) {
        setSelection(null)
        return
      }
      const rect = range.getBoundingClientRect()
      if (!rect.width || !rect.height) {
        setSelection(null)
        return
      }
      const headerBottom = scopeRef.current.getBoundingClientRect().top
      setSelection({
        text,
        messageId: turn.dataset.messageId!,
        x: Math.min(
          window.innerWidth - 112,
          Math.max(112, rect.left + rect.width / 2)
        ),
        y:
          rect.top >= headerBottom + 44
            ? rect.top - 42
            : Math.min(window.innerHeight - 44, rect.bottom + 8),
      })
    }
    const schedule = () => {
      if (dragging) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(read)
    }
    const down = (event: PointerEvent) => {
      if (!(event.target as Element)?.closest('[data-selection-quote]')) {
        dragging = true
        setSelection(null)
      }
    }
    const up = () => {
      dragging = false
      schedule()
    }
    const hide = () => {
      cancelAnimationFrame(frame)
      setSelection(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide()
    }
    document.addEventListener('selectionchange', schedule)
    document.addEventListener('pointerdown', down)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', up)
    document.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    document.addEventListener('keydown', escape)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('selectionchange', schedule)
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', up)
      document.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
      document.removeEventListener('keydown', escape)
    }
  }, [scopeRef])
  if (!selection) return null
  return createPortal(
    <div
      data-selection-quote
      className="chat-selection-quote"
      style={{ left: selection.x, top: selection.y }}
      onPointerDown={(event) => event.preventDefault()}
    >
      <Button
        size="sm"
        onClick={() => {
          onQuote({ text: selection.text, messageId: selection.messageId })
          window.getSelection()?.removeAllRanges()
          scopeRef.current
            ?.closest('.split-active-pane')
            ?.querySelector<HTMLTextAreaElement>('[data-testid="chat-input"]')
            ?.focus({ preventScroll: true })
          setSelection(null)
        }}
      >
        {t('quote.ask')}
      </Button>
    </div>,
    document.body
  )
}
