import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { motion, useIsPresent } from 'motion/react'
import { sidebarDuration, sidebarEase } from '@/lib/workspace-sidebar-motion'

export function WorkspaceSidebar({
  children,
  reduced,
}: {
  children: ReactNode
  reduced: boolean
}) {
  const present = useIsPresent()
  const stage = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const element = stage.current
    const panel = element?.parentElement
    if (!element || !panel || typeof ResizeObserver === 'undefined') return
    // Keep the last nonzero width while the collapsed column releases its space.
    const rememberWidth = (width: number) => {
      if (width > 0) element.style.setProperty('--exit-width', `${width}px`)
    }
    rememberWidth(panel.getBoundingClientRect().width)
    const observer = new ResizeObserver(([entry]) =>
      rememberWidth(entry.contentRect.width)
    )
    observer.observe(panel)
    return () => observer.disconnect()
  }, [])

  const hidden = { transform: 'translateX(100%)' }
  const visible = { transform: 'translateX(0%)' }
  return (
    <motion.div
      ref={stage}
      inert={!present}
      className="absolute inset-y-0 right-0 bg-(--home-canvas)"
      style={{ width: present ? '100%' : 'var(--exit-width, 0px)' }}
      initial={reduced ? false : hidden}
      animate={visible}
      exit={reduced ? visible : hidden}
      transition={{
        duration: reduced ? 0 : sidebarDuration / 1000,
        ease: sidebarEase,
      }}
    >
      {children}
    </motion.div>
  )
}
