import './atomic-controls.css'
import { ICON_VIEW_BOX } from '@/components/icons/iconoir'
import { CheckStroke } from '@/components/icons/check-stroke'
import { useLayoutEffect, useRef, type ComponentProps } from 'react'
import { cn } from '@/lib/utils'

type Status = 'loading' | 'success'
export function SpinnerToCheck({
  status,
  animateOnMount = false,
  className,
  ...props
}: Omit<ComponentProps<'span'>, 'children'> & {
  status: Status
  animateOnMount?: boolean
}) {
  const element = useRef<HTMLSpanElement>(null)
  const previous = useRef(status)
  useLayoutEffect(() => {
    if (element.current)
      element.current.dataset.animate = String(
        animateOnMount || previous.current !== status
      )
    previous.current = status
  }, [status, animateOnMount])
  return (
    <span
      {...props}
      aria-hidden="true"
      ref={element}
      data-status-glyph
      data-state={status}
      className={cn('atomic-status-glyph size-4', className)}
    >
      <span className="atomic-status-track" />
      <span className="atomic-status-spinner" />
      <span className="atomic-status-disc" />
      <svg className="atomic-status-check" viewBox={ICON_VIEW_BOX} fill="none">
        <CheckStroke />
      </svg>
    </span>
  )
}
