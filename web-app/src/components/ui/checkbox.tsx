import './atomic-controls.css'
import { ICON_VIEW_BOX } from '@/components/icons/iconoir'
import { CheckStroke } from '@/components/icons/check-stroke'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

/** A native checkbox keeps label, form and keyboard behavior; only its face animates. */
export function Checkbox({
  className,
  ...props
}: Omit<ComponentProps<'input'>, 'type'>) {
  return (
    <span className={cn('atomic-checkbox', className)}>
      <input {...props} type="checkbox" data-slot="checkbox" />
      <span className="atomic-checkbox-box" aria-hidden="true">
        <svg viewBox={ICON_VIEW_BOX} fill="none">
          <CheckStroke />
        </svg>
      </span>
    </span>
  )
}
