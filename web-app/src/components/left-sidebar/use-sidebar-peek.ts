import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
export type PeekSection = 'chat' | 'agent' | 'server' | 'models'

const ENTER_DELAY = 140
const LEAVE_DELAY = 180
const PEEK_REGION =
  '.context-sidebar-panel, [data-sidebar-section-switcher], [data-sidebar="trigger"]'
const PANEL_PORTAL =
  '[data-radix-popper-content-wrapper], [role="dialog"], [role="alertdialog"]'

function inPeek(target: EventTarget | null) {
  return (
    target instanceof Element &&
    target.closest(PEEK_REGION + ', ' + PANEL_PORTAL)
  )
}

type Peek = { section: PeekSection; open: boolean }

export function useSidebarPeek(enabled: boolean) {
  const shell = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [peek, setPeek] = useState<Peek | null>(null)
  const visible = enabled ? peek : null
  const state: 'open' | 'closing' | undefined = visible
    ? visible.open
      ? 'open'
      : 'closing'
    : undefined

  const clearTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }, [])

  const close = useCallback(() => {
    clearTimer()
    setPeek((current) =>
      current?.open ? { ...current, open: false } : current
    )
  }, [clearTimer])

  const enter = (section: PeekSection) => {
    if (!enabled) return
    clearTimer()
    if (visible) {
      setPeek({ section, open: true })
    } else {
      timer.current = setTimeout(() => {
        timer.current = null
        setPeek({ section, open: true })
      }, ENTER_DELAY)
    }
  }

  const leave = useCallback(
    (relatedTarget: EventTarget | null = null) => {
      if (inPeek(relatedTarget)) return
      if (state !== 'open') {
        clearTimer()
        return
      }
      if (timer.current === null) timer.current = setTimeout(close, LEAVE_DELAY)
    },
    [clearTimer, close, state]
  )

  useEffect(() => {
    if (!enabled) {
      clearTimer()
      setPeek(null)
      return
    }
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('blur', close)
      clearTimer()
    }
  }, [enabled, clearTimer, close])

  useEffect(() => {
    if (!enabled) return
    const pointerOver = (event: PointerEvent) => {
      if (state !== 'open' || event.pointerType !== 'mouse') return
      if (inPeek(event.target)) clearTimer()
      else leave()
    }
    const pointerDown = (event: PointerEvent) => {
      if (!inPeek(event.target)) close()
    }
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) close()
    }
    document.addEventListener('pointerover', pointerOver, true)
    document.addEventListener('pointerdown', pointerDown, true)
    document.addEventListener('keydown', keyDown)
    return () => {
      document.removeEventListener('pointerover', pointerOver, true)
      document.removeEventListener('pointerdown', pointerDown, true)
      document.removeEventListener('keydown', keyDown)
    }
  }, [enabled, state, clearTimer, close, leave])

  useLayoutEffect(() => {
    const panel = shell.current?.querySelector<HTMLElement>(
      '.context-sidebar-panel'
    )
    if (!panel) return
    if (state === 'open') {
      // Resolve the hidden position before starting or reversing the transition.
      void getComputedStyle(panel).opacity
      const frame = requestAnimationFrame(() => {
        panel.dataset.peekPresent = 'true'
        panel.dataset.peekVisible = 'true'
      })
      return () => cancelAnimationFrame(frame)
    }
    delete panel.dataset.peekVisible
    if (state !== 'closing') {
      delete panel.dataset.peekPresent
      return
    }

    let interrupted = false
    const animations = panel.getAnimations?.() ?? []
    void Promise.allSettled(
      animations.map((animation) => animation.finished)
    ).then(() => {
      if (!interrupted) setPeek((current) => (current?.open ? current : null))
    })
    return () => {
      interrupted = true
    }
  }, [state])

  return { shell, section: visible?.section, state, enter, leave, close }
}
