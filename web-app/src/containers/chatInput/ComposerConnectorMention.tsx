import { Fragment, useLayoutEffect, useRef, type RefObject } from 'react'
import { ConnectorIcon } from '@/containers/connectors/ConnectorIcon'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { cn } from '@/lib/utils'
import type {
  Mention,
  useComposerConnectorMention,
} from './useComposerConnectorMention'

export function ConnectorMentionMenu({
  picker,
}: {
  picker: ReturnType<typeof useComposerConnectorMention>
}) {
  const { t } = useTranslation()
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = list.current
    const active = menu?.children[picker.activeIndex]
    if (!menu || !(active instanceof HTMLElement)) return
    // Scroll only the suggestions. The textarea and transcript stay put.
    const bounds = menu.getBoundingClientRect()
    const item = active.getBoundingClientRect()
    if (item.top < bounds.top) menu.scrollTop += item.top - bounds.top
    else if (item.bottom > bounds.bottom)
      menu.scrollTop += item.bottom - bounds.bottom
  }, [picker.activeIndex, picker.choices])
  if (!picker.choices.length) return null
  const labelId = `${picker.listId}-label`

  return (
    <div className="composer-connector-menu absolute bottom-full left-3 z-50 mb-2 w-56 max-w-[calc(100%-1.5rem)] overflow-hidden rounded-xl border bg-popover text-popover-foreground p-1 shadow-lg">
      <div
        id={labelId}
        className="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground"
      >
        {t('common:selectConnector')}
      </div>
      <div
        ref={list}
        id={picker.listId}
        role="listbox"
        aria-labelledby={labelId}
        className="max-h-[min(30dvh,14rem)] overflow-y-auto overscroll-contain"
      >
        {picker.choices.map((connector, index) => (
          <button
            key={connector.serverKey}
            id={`${picker.listId}-${index}`}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={index === picker.activeIndex}
            className={cn(
              'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm',
              index === picker.activeIndex && 'bg-accent text-accent-foreground'
            )}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => picker.setIndex(index)}
            onClick={() => picker.select(connector)}
          >
            <div aria-hidden="true">
              <ConnectorIcon
                connector={connector}
                className="size-5 rounded-[5px]"
              />
            </div>
            <span className="min-w-0 truncate">{connector.name}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

export function ConnectorMentionMirror({
  textareaRef,
  value,
  mentions,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>
  value: string
  mentions: Mention[]
}) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    const layer = ref.current
    if (!textarea || !layer) return

    const scroll = () => {
      layer.scrollTop = textarea.scrollTop
    }
    const syncLayout = () => {
      const styles = getComputedStyle(textarea)
      layer.style.font = styles.font
      layer.style.lineHeight = styles.lineHeight
      layer.style.tabSize = styles.tabSize
      layer.style.letterSpacing = styles.letterSpacing
      layer.style.padding = styles.padding
      layer.style.textAlign = styles.textAlign
      layer.style.direction = styles.direction
      layer.style.overflowWrap = styles.overflowWrap
      layer.style.wordBreak = styles.wordBreak
      layer.style.width = `${textarea.clientWidth}px`
      layer.style.height = `${textarea.clientHeight}px`
      layer.style.left = `${textarea.offsetLeft}px`
      layer.style.top = `${textarea.offsetTop}px`
      scroll()
    }
    syncLayout()
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(syncLayout)
    observer?.observe(textarea)
    textarea.addEventListener('scroll', scroll, { passive: true })
    return () => {
      observer?.disconnect()
      textarea.removeEventListener('scroll', scroll)
    }
  }, [textareaRef])

  return (
    <div ref={ref} aria-hidden="true" className="composer-connector-mirror">
      {mentions.map(({ start, end, connector }, index) => (
        <Fragment key={start}>
          {value.slice(mentions[index - 1]?.end ?? 0, start)}
          <span
            className="composer-connector-mention"
            data-connector={connector.serverKey}
          >
            <span className="composer-connector-at">
              <span className="invisible">@</span>
              <span
                className="composer-connector-mark"
                style={{ backgroundColor: connector.icon.bg }}
              >
                {connector.icon.src ? (
                  <img src={connector.icon.src} alt="" />
                ) : (
                  <span>{connector.name[0]}</span>
                )}
              </span>
            </span>
            {value.slice(start + 1, end)}
          </span>
        </Fragment>
      ))}
      {value.slice(mentions[mentions.length - 1]?.end ?? 0)}
      {value.endsWith('\n') && '\u200b'}
    </div>
  )
}
