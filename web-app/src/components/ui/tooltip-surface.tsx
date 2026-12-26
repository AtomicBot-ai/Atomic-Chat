import * as React from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, LazyMotion, domAnimation, m } from 'motion/react'
import { useTooltipMotion } from './tooltip-motion'

type Presentation = {
  children: React.ReactNode
  className?: string
  style?: React.CSSProperties
}
type Frame = Presentation & {
  x: number
  y: number
  width: number
  height: number
  copyWidth: number
  side?: string
  state: string
}
type Snapshot = Frame & {
  revision: number
}

// One surface per window, shared even across nested Radix providers and native
// toolbar anchors. Only target changes render; motion values handle animation frames.
function createSurface() {
  let snapshot: Snapshot | null = null
  let owner: string | null = null
  let revision = 0
  let closeTimer: ReturnType<typeof setTimeout> | undefined
  let removeTimer: ReturnType<typeof setTimeout> | undefined
  let pointerInput = false
  const listeners = new Set<() => void>()
  const emit = () => listeners.forEach((listener) => listener())
  const cancelClose = () => {
    clearTimeout(closeTimer)
    clearTimeout(removeTimer)
  }
  const clear = () => {
    cancelClose()
    owner = null
    snapshot = null
    emit()
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => snapshot,
    isWarm: () => snapshot !== null,
    wasPointerInput: () => pointerInput,
    setPointerInput(value: boolean) { pointerInput = value },
    present(id: string, frame: Frame) {
      cancelClose()
      const previous = snapshot
      const handoff = previous !== null && owner !== id
      owner = id
      snapshot = {
        ...frame,
        revision: handoff ? ++revision : (previous?.revision ?? ++revision),
        state: handoff
          ? 'handoff'
          : previous && previous.state !== 'closed'
            ? previous.state
            : frame.state,
      }
      emit()
    },
    release(id: string) {
      if (owner !== id) return
      cancelClose()
      // Bridge the tiny physical gaps between controls. A new target cancels
      // this close before anything disappears or starts another entrance.
      closeTimer = setTimeout(() => {
        if (!snapshot) return
        snapshot = { ...snapshot, state: 'closed' }
        emit()
        removeTimer = setTimeout(clear, 100)
      }, 80)
    },
    clear,
  }
}
type Surface = ReturnType<typeof createSurface>
const SurfaceContext = React.createContext<Surface | null>(null)

function FloatingSurface({ surface }: { surface: Surface }) {
  const frame = React.useSyncExternalStore(
    surface.subscribe,
    surface.getSnapshot
  )
  const element = React.useRef<HTMLDivElement>(null)
  const reduced = useTooltipMotion(element, frame)
  React.useEffect(() => {
    const dismiss = () => surface.clear()
    const pointerdown = () => {
      surface.setPointerInput(true)
      dismiss()
    }
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss()
      else surface.setPointerInput(false)
    }
    window.addEventListener('keydown', keydown, true)
    window.addEventListener('blur', dismiss)
    window.addEventListener('resize', dismiss)
    window.addEventListener('scroll', dismiss, true)
    document.addEventListener('pointerdown', pointerdown, true)
    return () => {
      window.removeEventListener('keydown', keydown, true)
      window.removeEventListener('blur', dismiss)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('scroll', dismiss, true)
      document.removeEventListener('pointerdown', pointerdown, true)
      surface.clear()
    }
  }, [surface])
  if (!frame) return null
  // Geometry is owned by motion values, never by React's target styles.
  const appearance = { ...frame.style }
  for (const key of ['width', 'height', 'transform', 'opacity', 'left', 'top'] as const) {
    delete appearance[key]
  }
  return createPortal(
    <LazyMotion features={domAnimation}>
      <div
        ref={element}
        aria-hidden="true"
        data-slot="tooltip-surface"
        data-state={frame.state}
        data-side={frame.side}
        className={`atomic-tooltip ${frame.className ?? ''} atomic-tooltip-shared`}
        style={
          {
            ...appearance,
            position: 'fixed',
            left: 0,
            top: 0,
            minWidth: 0,
            maxWidth: 'none',
            pointerEvents: 'none',
          } as React.CSSProperties
        }
      >
        <AnimatePresence initial={false} mode="popLayout">
          <m.div
            key={frame.revision}
            className="atomic-tooltip-copy"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.16, ease: 'easeInOut' }}
            style={{ width: frame.copyWidth }}
          >
            {frame.children}
          </m.div>
        </AnimatePresence>
      </div>
    </LazyMotion>,
    document.body
  )
}

export function TooltipSurfaceProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const parent = React.useContext(SurfaceContext)
  const [surface] = React.useState(createSurface)
  if (parent) return <>{children}</>
  return (
    <SurfaceContext.Provider value={surface}>
      {children}
      <FloatingSurface surface={surface} />
    </SurfaceContext.Provider>
  )
}

// Radix still owns positioning, collision handling, ARIA and dismissal. Its
// invisible source measures natural text size; the shared visible copy moves.
export function useTooltipPresentation(presentation: Presentation) {
  const surface = React.useContext(SurfaceContext)
  const id = React.useId()
  const [node, setNode] = React.useState<HTMLDivElement | null>(null)
  React.useLayoutEffect(() => {
    if (!node || !surface) return
    let pending = 0
    const wrapper = node.parentElement?.hasAttribute(
      'data-radix-popper-content-wrapper'
    )
      ? node.parentElement
      : null
    const report = () => {
      pending = 0
      if (node.dataset.state === 'closed') {
        surface.release(id)
        return
      }
      // Popper starts offscreen until its first collision-aware placement.
      if (wrapper?.style.transform.includes('-200%')) return
      const rect = node.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      const computed = getComputedStyle(node)
      surface.present(id, {
        ...presentation,
        x: Math.max(8, Math.min(window.innerWidth - rect.width - 8, rect.x)),
        y: Math.max(8, Math.min(window.innerHeight - rect.height - 8, rect.y)),
        width: rect.width,
        height: rect.height,
        copyWidth:
          rect.width -
          parseFloat(computed.paddingLeft) -
          parseFloat(computed.paddingRight) -
          parseFloat(computed.borderLeftWidth) -
          parseFloat(computed.borderRightWidth),
        side: node.dataset.side,
        state: node.dataset.state ?? 'instant-open',
      })
    }
    const schedule = () => {
      if (!pending) pending = requestAnimationFrame(report)
    }
    const resize = new ResizeObserver(schedule)
    resize.observe(node)
    const changes = new MutationObserver(schedule)
    changes.observe(node, {
      attributes: true,
      attributeFilter: ['data-state', 'data-side', 'style'],
    })
    if (wrapper)
      changes.observe(wrapper, {
        attributes: true,
        attributeFilter: ['style'],
      })
    report()
    return () => {
      cancelAnimationFrame(pending)
      resize.disconnect()
      changes.disconnect()
      surface.release(id)
    }
  }, [
    node,
    surface,
    id,
    presentation.children,
    presentation.className,
    presentation.style,
  ])
  return setNode
}

export function useTooltipIsWarm() {
  const surface = React.useContext(SurfaceContext)
  return React.useCallback(() => surface?.isWarm() ?? false, [surface])
}

export function useTooltipPointerInput() {
  return React.useContext(SurfaceContext)?.wasPointerInput
}
