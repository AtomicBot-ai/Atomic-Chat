import { useCallback, useEffect, useRef, useState } from 'react'
import { useStickToBottomContext } from 'use-stick-to-bottom'
import { ChevronDown, ChevronUp, Search, X } from '@/components/icons/lucide'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { CHAT_FIND_LIMIT, findChatRanges } from '@/lib/chat-find'

export function ChatFind() {
  const [open, setOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const find = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        (event.key.toLowerCase() !== 'f' && event.code !== 'KeyF') ||
        document.querySelector('[role="dialog"]')
      )
        return
      event.preventDefault()
      event.stopPropagation()
      setOpen(true)
      inputRef.current?.focus()
      inputRef.current?.select()
    }
    document.addEventListener('keydown', find, true)
    return () => document.removeEventListener('keydown', find, true)
  }, [])
  return (
    open && <ChatFindBar inputRef={inputRef} onClose={() => setOpen(false)} />
  )
}

function ChatFindBar({
  inputRef,
  onClose,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>
  onClose: () => void
}) {
  const { t } = useTranslation('chat')
  const { scrollRef, stopScroll } = useStickToBottomContext()
  const [query, setQuery] = useState('')
  const [ranges, setRanges] = useState<Range[]>([])
  const [active, setActive] = useState(0)
  const [rectangles, setRectangles] = useState<
    Array<{
      x: number
      y: number
      width: number
      height: number
      active: boolean
    }>
  >([])
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    inputRef.current?.focus({ preventScroll: true })
    return () => {
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [inputRef])

  // Center the matching line, even in a paragraph taller than the viewport.
  const seek = useCallback(
    (range?: Range) => {
      const viewport = scrollRef.current
      if (!range || !viewport) return
      stopScroll()
      const element = range.startContainer.parentElement
      element?.scrollIntoView({ block: 'center', behavior: 'instant' })
      const rect = range.getBoundingClientRect()
      const bounds = viewport.getBoundingClientRect()
      viewport.scrollTop +=
        rect.top + rect.height / 2 - bounds.top - bounds.height / 2
    },
    [scrollRef, stopScroll]
  )

  useEffect(() => {
    const transcript = scrollRef.current
    if (!transcript) return
    const matches = findChatRanges(transcript, query)
    setRanges(matches)
    setActive(0)
    seek(matches[0])
    if (!query.trim()) return

    // Refresh when streamed content changes, without pulling the reader back.
    let timer: ReturnType<typeof setTimeout>
    const observer = new MutationObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(
        () => setRanges(findChatRanges(transcript, query)),
        100
      )
    })
    observer.observe(transcript, {
      subtree: true,
      childList: true,
      characterData: true,
    })
    return () => {
      observer.disconnect()
      clearTimeout(timer)
    }
  }, [query, scrollRef, seek])
  const current = ranges.length ? Math.min(active, ranges.length - 1) : 0
  useEffect(() => {
    const registry = (
      CSS as typeof CSS & {
        highlights?: {
          set: (name: string, value: unknown) => void
          delete: (name: string) => void
        }
      }
    ).highlights
    const HighlightClass = (
      window as unknown as { Highlight?: new (...ranges: Range[]) => unknown }
    ).Highlight
    let frame = 0
    const drawFallback = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const bounds = scrollRef.current?.getBoundingClientRect()
        if (!bounds) return
        setRectangles(
          ranges.flatMap((range, index) =>
            [...range.getClientRects()]
              .filter(
                (rect) => rect.bottom > bounds.top && rect.top < bounds.bottom
              )
              .map((rect) => ({
                x: rect.x - bounds.left,
                y: rect.y - bounds.top,
                width: rect.width,
                height: rect.height,
                active: index === current,
              }))
          )
        )
      })
    }
    if (registry && HighlightClass) {
      registry.set('atomic-chat-find', new HighlightClass(...ranges))
      registry.set(
        'atomic-chat-find-active',
        new HighlightClass(...(ranges[current] ? [ranges[current]] : []))
      )
    } else {
      drawFallback()
      document.addEventListener('scroll', drawFallback, true)
      window.addEventListener('resize', drawFallback)
    }
    return () => {
      registry?.delete('atomic-chat-find')
      registry?.delete('atomic-chat-find-active')
      cancelAnimationFrame(frame)
      document.removeEventListener('scroll', drawFallback, true)
      window.removeEventListener('resize', drawFallback)
    }
  }, [ranges, current, scrollRef])
  const move = (direction: number) => {
    if (!ranges.length) return
    const next = (current + direction + ranges.length) % ranges.length
    setActive(next)
    seek(ranges[next])
  }
  return (
    <>
      <form
        role="search"
        aria-label={t('find.title')}
        className="chat-find-bar"
        onSubmit={(event) => {
          event.preventDefault()
          move(1)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onClose()
          } else if (event.key === 'Enter' && event.shiftKey) {
            event.preventDefault()
            move(-1)
          }
        }}
      >
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          data-chat-find-input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('find.placeholder')}
          aria-label={t('find.title')}
          maxLength={200}
        />
        <span className="chat-find-count" aria-live="polite">
          {ranges.length ? current + 1 : 0}/
          {ranges.length === CHAT_FIND_LIMIT
            ? `${CHAT_FIND_LIMIT}+`
            : ranges.length}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={!ranges.length}
          aria-label={t('find.previous')}
          onClick={() => move(-1)}
        >
          <ChevronUp className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={!ranges.length}
          aria-label={t('find.next')}
          onClick={() => move(1)}
        >
          <ChevronDown className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t('find.close')}
          onClick={onClose}
        >
          <X className="size-3.5" />
        </Button>
      </form>
      {rectangles.length > 0 && (
        <div aria-hidden="true" className="chat-find-fallback">
          {rectangles.map((rect, index) => (
            <span
              key={index}
              className={rect.active ? 'is-active' : undefined}
              style={{
                left: rect.x,
                top: rect.y,
                width: rect.width,
                height: rect.height,
              }}
            />
          ))}
        </div>
      )}
    </>
  )
}
