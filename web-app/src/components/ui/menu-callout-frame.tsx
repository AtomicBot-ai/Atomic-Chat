import { useLayoutEffect, useRef, type ReactNode } from 'react'

type Side = 'top' | 'right' | 'bottom' | 'left'
type Point = (along: number, outward: number) => string

// The AppKit NSPopover sampled at 2× has a 20pt corner and a 28×11pt pointer.
export const MENU_CALLOUT_ARROW_HEIGHT = 11
const POINTER_HALF_WIDTH = 14
const CORNER_RADIUS = 20
export const MENU_CALLOUT_ARROW_WIDTH = 16
// The invisible measuring anchor is narrower than the painted pointer.
export const MENU_CALLOUT_ARROW_PADDING =
  CORNER_RADIUS + POINTER_HALF_WIDTH - MENU_CALLOUT_ARROW_WIDTH / 2

export function calloutPath(
  width: number,
  height: number,
  side: Side,
  anchor: number | null
) {
  const radius = Math.min(CORNER_RADIUS, width / 2, height / 2)
  const length = side === 'top' || side === 'bottom' ? width : height
  const half = Math.min(POINTER_HALF_WIDTH, length / 4)
  // The pointer is a single symmetric shape. Radix shifts the panel first.
  // At a viewport boundary only the adjacent corner yields to the pointer.
  const center =
    anchor === null ? null : Math.max(half, Math.min(anchor, length - half))
  const near = center === null ? radius : Math.min(radius, center - half)
  const far =
    center === null ? radius : Math.min(radius, length - center - half)
  const tl = side === 'bottom' || side === 'right' ? near : radius
  const tr = side === 'bottom' ? far : side === 'left' ? near : radius
  const br = side === 'top' || side === 'left' ? far : radius
  const bl = side === 'top' ? near : side === 'right' ? far : radius

  const edge = (position: Side, end: number, point: Point, reverse = false) => {
    const line = `L${point(end, 0)}`
    if (position !== side || center === null || half <= 0) return line
    const x = reverse ? length - center : center
    const y = MENU_CALLOUT_ARROW_HEIGHT * (half / POINTER_HALF_WIDTH)
    const at = (offset: number, rise: number) =>
      point(x + offset * half, y * rise)
    return [
      `L${at(-1, 0)}`,
      `C${at(-0.74, 0)} ${at(-0.38, 0.74)} ${at(-0.19, 0.92)}`,
      `Q${at(0, 1.08)} ${at(0.19, 0.92)}`,
      `C${at(0.38, 0.74)} ${at(0.74, 0)} ${at(1, 0)}`,
      line,
    ].join(' ')
  }
  return [
    `M${tl} 0`,
    edge('bottom', width - tr, (x, y) => `${x} ${-y}`),
    `A${tr} ${tr} 0 0 1 ${width} ${tr}`,
    edge('left', height - br, (x, y) => `${width + y} ${x}`),
    `A${br} ${br} 0 0 1 ${width - br} ${height}`,
    edge('top', width - bl, (x, y) => `${width - x} ${height + y}`, true),
    `A${bl} ${bl} 0 0 1 0 ${height - bl}`,
    edge('right', height - tl, (x, y) => `${-y} ${height - x}`, true),
    `A${tl} ${tl} 0 0 1 ${tl} 0Z`,
  ].join(' ')
}

export function MenuCalloutFrame({ children }: { children: ReactNode }) {
  const path = useRef<SVGPathElement>(null)

  useLayoutEffect(() => {
    const shape = path.current
    const panel = shape?.ownerSVGElement?.parentElement
    const arrow = panel?.querySelector(
      '.atomic-menu-callout-anchor'
    )?.parentElement
    if (!shape || !panel || !arrow) return

    const draw = () => {
      const side = (panel.dataset.side ?? 'bottom') as Side
      const width = panel.clientWidth
      const height = panel.clientHeight
      if (width <= 0 || height <= 0) return

      const horizontal = side === 'top' || side === 'bottom'
      const offset = parseFloat(horizontal ? arrow.style.left : arrow.style.top)
      const anchor = !Number.isFinite(offset)
        ? null
        : offset + arrow.offsetWidth / 2
      const next = calloutPath(width, height, side, anchor)
      if (shape.getAttribute('d') !== next) shape.setAttribute('d', next)
    }

    // Radix resolves the anchor and flips sides. Only update the outline when
    // it moves or the content resizes, independently of the menu's animation.
    const position = new MutationObserver(draw)
    position.observe(arrow, { attributes: true, attributeFilter: ['style'] })
    position.observe(panel, {
      attributes: true,
      attributeFilter: ['data-side'],
    })
    const size = new ResizeObserver(draw)
    size.observe(panel)
    draw()
    return () => {
      position.disconnect()
      size.disconnect()
    }
  }, [])

  return (
    <>
      <svg
        className="atomic-menu-callout-frame"
        aria-hidden="true"
        focusable="false"
      >
        <path ref={path} />
      </svg>
      {children}
    </>
  )
}
