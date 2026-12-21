import type { ComponentProps } from 'react'

// Radix supplies a 30 × 10 viewBox and rotates the pointer toward its trigger.
export function ComposerMenuPointer(props: ComponentProps<'svg'>) {
  return (
    <svg {...props} className="composer-menu-pointer" aria-hidden>
      <path d="M0 0 C4 0 9 7 12 9 Q15 11 18 9 C21 7 26 0 30 0" />
    </svg>
  )
}
