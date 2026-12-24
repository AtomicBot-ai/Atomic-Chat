import { forwardRef, type ComponentProps, type ReactNode } from 'react'

import { cn } from '@/lib/utils'
import './MediaStudio.css'

/**
 * Images, Videos and Audios share a full-height workspace. The controls
 * stack above the results when the sidebar leaves too little room.
 */
export function MediaStudioFrame({
  children,
  testId,
}: {
  children: ReactNode
  testId: string
}) {
  return (
    <div className="media-studio">
      <div className="media-studio-layout" data-testid={testId}>
        {children}
      </div>
    </div>
  )
}

/** The card that holds a studio's model picker, prompt and Generate. */
export function MediaPromptCard({
  children,
  testId,
}: {
  children: ReactNode
  testId: string
}) {
  return (
    <div
      className="min-w-0 space-y-2.5"
      data-media-prompt-card
      data-testid={testId}
    >
      {children}
    </div>
  )
}

/** The pill at the top of `MediaPromptCard` that opens the model list. */
export const MediaModelPickerButton = forwardRef<
  HTMLButtonElement,
  ComponentProps<'button'>
>(function MediaModelPickerButton({ className, ...props }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      data-media-field-control
      className={cn(
        'inline-flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl px-2.5 text-sm transition-colors duration-150 ease-out active:scale-[0.99]',
        className
      )}
      {...props}
    />
  )
})
