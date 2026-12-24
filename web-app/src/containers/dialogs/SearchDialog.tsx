import { useEffect, useState, useMemo, useRef, useId } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { startNewChat, threadRoute } from '@/lib/pi/navigation'
import { TEMPORARY_CHAT_ID } from '@/constants/chat'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { IconSearch, IconMessage, IconCirclePlus } from '@/components/icons/tabler'
import { XIcon } from '@/components/icons/lucide'
import { useThreads } from '@/hooks/useThreads'
import { localStorageKey } from '@/constants/localStorage'
import { shortcutKeys } from '@/lib/shortcuts/display'
import { ShortcutAction } from '@/lib/shortcuts/types'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { VisuallyHidden } from '@radix-ui/react-visually-hidden'
import './SearchDialog.css'

const MAX_RECENT_SEARCHES = 6

function readRecentIds(): string[] {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(localStorageKey.recentSearches) ?? '[]'
    )
    if (!Array.isArray(value)) return []
    const ids = value.filter(
      (id): id is string => typeof id === 'string' && id !== TEMPORARY_CHAT_ID
    )
    return [...new Set(ids)].slice(0, MAX_RECENT_SEARCHES)
  } catch {
    return []
  }
}

interface SearchDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function SearchDialog({ open, onOpenChange }: SearchDialogProps) {
  const returnFocus = useRef<HTMLElement | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onEscapeKeyDown={(event) => {
          if (event.isComposing) event.preventDefault()
        }}
        className="atomic-quick-open"
        overlayClassName="atomic-quick-open-overlay"
        showCloseButton={false}
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          returnFocus.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null
          inputRef.current?.focus({ preventScroll: true })
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          const target = returnFocus.current
          returnFocus.current = null
          if (target?.isConnected && document.activeElement === document.body) {
            target.focus({ preventScroll: true })
          }
        }}
      >
        <SearchContent
          open={open}
          inputRef={inputRef}
          close={() => onOpenChange(false)}
          onNavigate={() => {
            returnFocus.current = null
            onOpenChange(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

// Radix keeps the results mounted through the exit animation. A new search
// starts fresh on mount and the closed dialog never sorts the thread store.
function SearchContent({
  open,
  inputRef,
  close,
  onNavigate,
}: {
  open: boolean
  inputRef: React.RefObject<HTMLInputElement | null>
  close: () => void
  onNavigate: () => void
}) {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const threads = useThreads((state) => state.threads)
  const getFilteredThreads = useThreads((state) => state.getFilteredThreads)
  const query = searchQuery.trim()

  const [recentIds] = useState(readRecentIds)
  const results = useMemo(() => {
    if (query) return getFilteredThreads(query)
    const recent = recentIds
      .filter((id) => Object.hasOwn(threads, id))
      .map((id) => threads[id])
    if (recent.length === MAX_RECENT_SEARCHES) return recent
    const rest = Object.values(threads)
      .filter(
        (thread) =>
          thread.id !== TEMPORARY_CHAT_ID && !recentIds.includes(thread.id)
      )
      .sort((a, b) => b.updated - a.updated)
    return [...recent, ...rest].slice(0, MAX_RECENT_SEARCHES)
  }, [recentIds, query, threads, getFilteredThreads])
  const hasNewChat = !query
  const count = results.length + Number(hasNewChat)
  const listHeight =
    query && !results.length
      ? 160
      : Math.min(
          360,
          8 +
            results.length * 54 +
            (hasNewChat ? 46 : 0) +
            (hasNewChat && results.length ? 28 : 0)
        )
  const activeIndex = Math.max(0, Math.min(selectedIndex, count - 1))
  const optionId = (index: number) => `${listId}-option-${index}`

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, query])

  const newChat = () => {
    onNavigate()
    navigate({ to: startNewChat() })
  }
  const selectThread = (threadId: string) => {
    try {
      localStorage.setItem(
        localStorageKey.recentSearches,
        JSON.stringify(
          [threadId, ...recentIds.filter((id) => id !== threadId)].slice(
            0,
            MAX_RECENT_SEARCHES
          )
        )
      )
    } catch {
      // Navigation still works if storage is unavailable.
    }
    onNavigate()
    navigate({ to: threadRoute(threads[threadId]), params: { threadId } })
  }
  const activate = () => {
    if (!count) return
    if (hasNewChat && activeIndex === 0) newChat()
    else {
      const thread = results[activeIndex - Number(hasNewChat)]
      if (thread) selectThread(thread.id)
    }
  }

  return (
    <>
      <VisuallyHidden asChild>
        <DialogTitle>{t('common:searchChats')}</DialogTitle>
      </VisuallyHidden>
      <div className="atomic-quick-open-field">
        <IconSearch
          aria-hidden="true"
          className="atomic-quick-open-search-icon"
        />
        <input
          ref={inputRef}
          role="combobox"
          aria-label={t('common:searchChats')}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={count ? optionId(activeIndex) : undefined}
          placeholder={t('common:searchChats')}
          autoComplete="off"
          spellCheck={false}
          value={searchQuery}
          onChange={(event) => {
            setSearchQuery(event.target.value)
            setSelectedIndex(0)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              const step = event.key === 'ArrowDown' ? 1 : -1
              setSelectedIndex(
                Math.max(0, Math.min(activeIndex + step, count - 1))
              )
            } else if (event.key === 'Enter') {
              event.preventDefault()
              activate()
            }
          }}
        />
        <button
          type="button"
          className="atomic-quick-open-close"
          aria-label={t('common:close')}
          onClick={close}
        >
          <XIcon aria-hidden="true" />
        </button>
      </div>
      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={t('common:searchChats')}
        className="atomic-quick-open-list"
        style={{ height: listHeight }}
      >
        {hasNewChat && (
          <div
            role="option"
            id={optionId(0)}
            aria-selected={activeIndex === 0}
            data-index={0}
            className="atomic-quick-open-row atomic-quick-open-new"
            onMouseMove={() => setSelectedIndex(0)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={newChat}
          >
            <IconCirclePlus
              aria-hidden="true"
              className="atomic-quick-open-row-icon"
            />
            <span className="atomic-quick-open-title">
              {t('common:newChat')}
            </span>
            <kbd>{shortcutKeys(ShortcutAction.NEW_CHAT).join(' ')}</kbd>
          </div>
        )}
        {!query && results.length > 0 && (
          <div role="presentation" className="atomic-quick-open-label">
            {t('common:recents')}
          </div>
        )}
        {results.map((thread, index) => {
          const itemIndex = index + Number(hasNewChat)
          return (
            <div
              role="option"
              key={thread.id}
              id={optionId(itemIndex)}
              aria-selected={activeIndex === itemIndex}
              data-index={itemIndex}
              className="atomic-quick-open-row"
              onMouseMove={() => setSelectedIndex(itemIndex)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => selectThread(thread.id)}
            >
              <span aria-hidden="true" className="atomic-quick-open-document">
                <IconMessage />
              </span>
              <span className="atomic-quick-open-copy">
                <span className="atomic-quick-open-title">
                  {thread.title || t('common:newChat')}
                </span>
                <span className="atomic-quick-open-subtitle">
                  {thread.metadata?.project?.name ||
                    t('common:navigation.workspace')}
                </span>
              </span>
            </div>
          )
        })}
        {query && results.length === 0 && (
          <div role="status" className="atomic-quick-open-empty">
            <span>{t('common:noResultsFound')}</span>
            <p>{t('common:noResultsFoundDesc')}</p>
          </div>
        )}
      </div>
    </>
  )
}
