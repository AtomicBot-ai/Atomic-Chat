import './atomic-controls.css'
import * as React from 'react'
import * as SwitchPrimitive from '@radix-ui/react-switch'

import { cn } from '@/lib/utils'
import { SpinnerToCheck } from './spinner-to-check'

type SwitchProps = React.ComponentProps<typeof SwitchPrimitive.Root> & {
  loading?: boolean
}
type SwitchDrag = {
  id: number
  startX: number
  startY: number
  direction: number
  travel: number
  initialOffset: number
  active: boolean
}

function clearDragStyle(button: HTMLButtonElement) {
  button.removeAttribute('data-switch-dragging')
  button.style.removeProperty('--switch-drag-translate')
}

function Switch({
  loading,
  disabled,
  className,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture,
  onClick,
  ...props
}: SwitchProps) {
  const drag = React.useRef<SwitchDrag | null>(null)
  const suppressClick = React.useRef(false)
  const unavailable = Boolean(loading || disabled)

  const cancelDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.id !== event.pointerId) return
    clearDragStyle(event.currentTarget)
    drag.current = null
  }

  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      aria-busy={loading || undefined}
      disabled={unavailable}
      className={cn(
        'atomic-switch relative peer inline-flex shrink-0 touch-pan-y cursor-pointer items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
        loading && 'pointer-events-none',
        className
      )}
      {...props}
      onPointerDown={(event) => {
        suppressClick.current = false
        onPointerDown?.(event)
        if (event.defaultPrevented || unavailable || !event.isPrimary || event.button !== 0) return

        const button = event.currentTarget
        const thumb = button.querySelector<HTMLElement>('[data-slot="switch-thumb"]')
        if (!thumb) return

        const style = getComputedStyle(button)
        const travel = button.clientWidth - thumb.offsetWidth -
          parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
        if (travel <= 0) return

        drag.current = {
          id: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          direction: style.direction === 'rtl' ? -1 : 1,
          travel,
          initialOffset: button.dataset.state === 'checked' ? travel : 0,
          active: false,
        }
      }}
      onPointerMove={(event) => {
        onPointerMove?.(event)
        const gesture = drag.current
        if (!gesture || gesture.id !== event.pointerId || event.defaultPrevented || unavailable || !event.buttons) return

        const delta = event.clientX - gesture.startX
        if (!gesture.active) {
          if (Math.abs(delta) < 5 || Math.abs(delta) < Math.abs(event.clientY - gesture.startY)) return
          gesture.active = true
          event.currentTarget.setPointerCapture(event.pointerId)
          event.currentTarget.setAttribute('data-switch-dragging', '')
        }
        const offset = Math.min(gesture.travel, Math.max(0, gesture.initialOffset + delta * gesture.direction))
        event.currentTarget.style.setProperty('--switch-drag-translate', `${offset * gesture.direction}px`)
      }}
      onPointerUp={(event) => {
        onPointerUp?.(event)
        const gesture = drag.current
        if (!gesture || gesture.id !== event.pointerId) return
        const button = event.currentTarget
        cancelDrag(event)
        if (!gesture.active) return

        // Reuse Radix activation for controlled, uncontrolled and form switches.
        // Consume the browser's subsequent pointer click after a drag only.
        suppressClick.current = true
        const offset = gesture.initialOffset + (event.clientX - gesture.startX) * gesture.direction
        const next = offset >= gesture.travel / 2
        if (!event.defaultPrevented && !unavailable && next !== (button.dataset.state === 'checked')) {
          button.click()
        }
      }}
      onPointerCancel={(event) => {
        onPointerCancel?.(event)
        cancelDrag(event)
      }}
      onLostPointerCapture={(event) => {
        onLostPointerCapture?.(event)
        cancelDrag(event)
      }}
      onClick={(event) => {
        if (suppressClick.current && event.detail > 0) {
          suppressClick.current = false
          event.preventDefault()
          event.stopPropagation()
          return
        }
        onClick?.(event)
      }}
    >
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center z-10 size-3.5 top-1/2 -translate-y-1/2 left-1/2 -translate-x-1/2">
          <SpinnerToCheck status="loading" className="size-3.5" />
        </div>
      )}
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          'atomic-switch-thumb pointer-events-none block rounded-full ring-0'
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
