import { useLayoutEffect, useRef, type RefObject } from 'react'
import { spring } from 'motion'

type Options = {
  open: boolean
  compact: boolean
  dragging: boolean
  width: string
  peek?: 'open' | 'closing'
}

const step = 1000 / 120

/** Sample once so the browser can play the same spring on every layer. */
function sampleSpring(from: number, to: number, velocity: number) {
  const curve = spring({
    keyframes: [from, to],
    velocity,
    mass: 1,
    stiffness: to ? 440 : 210,
    damping: to ? 40 : 29,
    restDelta: 0.1,
    restSpeed: 1,
  })
  const values: number[] = []
  for (let frame = 0; frame < 180; frame++) {
    const { value, done } = curve.next(frame * step)
    values.push(value)
    if (done) break
  }
  return values
}

function animateSidebar(
  panel: HTMLElement,
  root: HTMLElement,
  options: Options,
  from: number,
  velocity: number,
  fromPeek: boolean
) {
  const width = panel.offsetWidth
  const to = options.open ? width : 0
  if (Math.abs(to - from) < 0.1) return null
  const values = sampleSpring(from, to, velocity)
  const edges = values.map((value) => Math.min(width, Math.max(0, value)))
  const animations: Animation[] = []
  const play = (element: HTMLElement, frames: Keyframe[]) => {
    const animation = element.animate(frames, (values.length - 1) * step)
    animations.push(animation)
    return animation
  }
  const motion = play(
    panel,
    edges.map((edge) => {
      if (fromPeek) {
        const offset = 6 * (1 - edge / width)
        return { transform: `translate(${offset}px, ${offset}px)` }
      }
      return {
        transform: `translateX(${edge - to}px)`,
        clipPath: `inset(0 0 0 ${width - edge}px)`,
      }
    })
  )
  if (!fromPeek) {
    // Fade labels before the moving edge leaves only fragments of text.
    const fade = edges.map((edge) => ({
      opacity: Math.max(0, (edge / width - 0.7) / 0.3) ** 1.5,
    }))
    for (const region of panel.querySelectorAll<HTMLElement>(
      '[data-sidebar="sidebar"] > :is([data-sidebar="header"], [data-sidebar="content"], [data-sidebar="footer"])'
    ))
      play(region, fade)
  }

  if (!options.compact) {
    const main = root.querySelector<HTMLElement>(':scope > main')
    // Layout already has its final width. Only the centre moves during playback.
    if (main)
      play(
        main,
        edges.map((edge) => ({ transform: `translateX(${(edge - to) / 2}px)` }))
      )
    const gear = root.querySelector<HTMLElement>('.sidebar-gear')
    if (gear) {
      const target = gear.getBoundingClientRect()
      gear.toggleAttribute('data-docked', !options.open)
      const other = gear.getBoundingClientRect()
      gear.toggleAttribute('data-docked', options.open)
      const dx = other.x + other.width / 2 - target.x - target.width / 2
      const dy = other.y + other.height / 2 - target.y - target.height / 2
      play(
        gear,
        edges.map((edge) => {
          const remaining = Math.abs(to - edge) / width
          return {
            transform: `translate(${dx * remaining}px, ${dy * remaining}px)`,
          }
        })
      )
    }
  }
  root.dataset.sidebarAnimating = options.compact ? 'overlay' : 'docked'
  const stop = () => {
    motion.onfinish = null
    for (const animation of animations) animation.cancel()
    delete root.dataset.sidebarAnimating
    window.removeEventListener('resize', stop)
  }
  window.addEventListener('resize', stop)
  motion.onfinish = stop
  return {
    stop,
    // Preserve position and velocity when the user reverses the toggle.
    read() {
      const frame = Number(motion.currentTime) / step
      const i = Math.floor(frame)
      if (motion.playState === 'idle' || i >= values.length - 1)
        return { edge: to, velocity: 0 }
      const delta = values[i + 1] - values[i]
      return {
        edge: values[i] + delta * (frame - i),
        velocity: (delta * 1000) / step,
      }
    },
  }
}

export function useSidebarMotion(
  panelRef: RefObject<HTMLDivElement | null>,
  options: Options
) {
  const last = useRef<Options | null>(null)
  const running = useRef<ReturnType<typeof animateSidebar> | null>(null)
  const { open, compact, width, dragging, peek } = options
  useLayoutEffect(() => {
    const old = last.current
    last.current = { open, compact, width, dragging, peek }
    const panel = panelRef.current
    const root = panel?.closest<HTMLElement>('.app-shell')
    const previous = running.current?.read()
    running.current?.stop()
    running.current = null
    if (
      !panel?.animate ||
      !panel.classList.contains('context-sidebar-panel') ||
      !root ||
      !old ||
      old.open === open ||
      old.compact !== compact ||
      old.width !== width ||
      dragging ||
      peek ||
      !panel.offsetWidth ||
      document.documentElement.hasAttribute('data-reduce-motion') ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return
    const from = previous?.edge ?? (old.open ? panel.offsetWidth : 0)
    running.current = animateSidebar(
      panel,
      root,
      { open, compact, width, dragging },
      from,
      previous?.velocity ?? 0,
      Boolean(old.peek)
    )
  }, [panelRef, open, compact, dragging, width, peek])
  useLayoutEffect(() => () => running.current?.stop(), [])
}
