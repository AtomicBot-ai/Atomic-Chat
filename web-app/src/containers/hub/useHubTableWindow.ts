import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'
import {
  defaultRangeExtractor,
  useVirtualizer,
  type Range,
} from '@tanstack/react-virtual'

type TableWindowOptions = {
  entries: readonly { key: string; heading: boolean }[]
  bodyRef: RefObject<HTMLTableSectionElement | null>
  scrollElementRef?: RefObject<HTMLDivElement | null>
  initialScrollOffset: number
  selected: string | null
  revealSelected?: boolean
}

type Spacer = { key: string; height: number }

export function useHubTableWindow({
  entries,
  bodyRef,
  scrollElementRef,
  initialScrollOffset,
  selected,
  revealSelected,
}: TableWindowOptions) {
  // No geometry exists in SSR/jsdom. Standalone tables retain their normal
  // complete rendering; the Hub supplies a real, already-existing scroll area.
  const virtual =
    !!scrollElementRef &&
    typeof document !== 'undefined' &&
    document.documentElement.clientHeight > 0
  const [scrollMargin, setScrollMargin] = useState(0)
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(
    null
  )

  // The outer scroll area's ref attaches after child layout effects on the
  // first commit. Give the virtualizer a new render when it can subscribe.
  useEffect(() => {
    setScrollElement(scrollElementRef?.current ?? null)
  }, [scrollElementRef])
  const revealedModel = useRef<string | null>(null)
  const getEntryKey = useCallback(
    (index: number) => entries[index].key,
    [entries]
  )
  const selectedIndex = useMemo(
    () =>
      selected
        ? entries.findIndex((entry) => !entry.heading && entry.key === selected)
        : -1,
    [entries, selected]
  )
  // The open card owns its engine and quant choices. Keep that one row mounted
  // even when the user scrolls past it, without mounting the intervening rows.
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range)
      if (selectedIndex >= 0) {
        if (selectedIndex < indexes[0]) indexes.unshift(selectedIndex)
        else if (selectedIndex > indexes[indexes.length - 1])
          indexes.push(selectedIndex)
      }
      return indexes
    },
    [selectedIndex]
  )
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLTableRowElement>({
    count: virtual ? entries.length : 0,
    enabled: virtual,
    getScrollElement: () => scrollElement,
    getItemKey: getEntryKey,
    rangeExtractor,
    estimateSize: (index) =>
      entries[index].heading ? 48 : selectedIndex === index ? 400 : 60,
    overscan: 3,
    initialRect: {
      width: typeof window === 'undefined' ? 0 : window.innerWidth,
      height: typeof window === 'undefined' ? 0 : window.innerHeight,
    },
    initialOffset: initialScrollOffset,
    scrollMargin,
    useAnimationFrameWithResizeObserver: true,
  })
  useLayoutEffect(() => {
    if (virtual && !scrollElement) return
    if (!revealSelected || !selected) {
      revealedModel.current = null
      return
    }
    if (revealedModel.current === selected) return
    if (selectedIndex < 0) return
    revealedModel.current = selected
    if (virtual) {
      virtualizer.scrollToIndex(selectedIndex, { align: 'start' })
    } else {
      const row = Array.from(bodyRef.current?.rows ?? []).find(
        (entry) => entry.dataset.modelRow === selected
      )
      row?.scrollIntoView({ block: 'start', inline: 'nearest' })
    }
  }, [
    bodyRef,
    revealSelected,
    scrollElement,
    selected,
    selectedIndex,
    virtual,
    virtualizer,
  ])

  useLayoutEffect(() => {
    if (!virtual || !bodyRef.current || !scrollElement) return
    const body = bodyRef.current
    const scroll = scrollElement
    const measure = () =>
      setScrollMargin(
        body.getBoundingClientRect().top -
          scroll.getBoundingClientRect().top +
          scroll.scrollTop
      )
    const observer = new ResizeObserver(measure)
    // Headings above the body can wrap when the window or type scale changes.
    const head = body.closest('table')?.tHead
    if (head) observer.observe(head)
    measure()
    return () => observer.disconnect()
  }, [bodyRef, virtual, scrollElement])

  if (!virtual) return { windowRows: entries.map((_, index) => index) }

  // Spacer rows preserve native table flow and the single Hub scrollbar.
  // The pinned card can split the hidden region above or below the viewport.
  const windowRows: (number | Spacer)[] = []
  let cursor = scrollMargin
  for (const item of virtualizer.getVirtualItems()) {
    if (item.start > cursor) {
      windowRows.push({ key: `gap:${item.index}`, height: item.start - cursor })
    }
    windowRows.push(item.index)
    cursor = item.end
  }
  const remaining = virtualizer.getTotalSize() + scrollMargin - cursor
  if (remaining > 0) windowRows.push({ key: 'gap:end', height: remaining })
  return { windowRows, measureRef: virtualizer.measureElement }
}
