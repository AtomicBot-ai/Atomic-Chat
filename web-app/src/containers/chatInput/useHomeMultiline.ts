import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

/** Measure against the single-line insets even after the actions move down.
 * Using the expanded textarea's scrollHeight here would toggle the layout
 * back and forth for a draft that fits only at the wider width. */
export function useHomeMultiline(
  ref: RefObject<HTMLTextAreaElement | null>,
  enabled: boolean,
  value: string
) {
  const [metrics, setMetrics] = useState({ width: 0, font: '' })
  const canvas = useRef<CanvasRenderingContext2D | null>(null)

  useLayoutEffect(() => {
    const input = ref.current
    const field = input?.closest<HTMLElement>('.home-field')
    if (!enabled || !input || !field || typeof ResizeObserver === 'undefined')
      return

    canvas.current = document.createElement('canvas').getContext('2d')
    const measure = () => {
      const width = field.clientWidth
      const font = getComputedStyle(input).font
      setMetrics((old) =>
        old.width === width && old.font === font ? old : { width, font }
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(field)
    observer.observe(input)
    return () => observer.disconnect()
  }, [enabled, ref])

  if (!enabled || !value) return false
  if (value.includes('\n')) return true
  const context = canvas.current
  if (!context || !metrics.width) return false
  context.font = metrics.font
  // Each edge reserves 50px. Send adds a 32px button and an 8px gap.
  const clearance = value.trim() ? 140 : 100
  return context.measureText(value).width > metrics.width - clearance
}
