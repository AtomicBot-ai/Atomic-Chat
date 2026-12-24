import './atomic-controls.css'
import * as React from 'react'
import { Popover as PopoverPrimitive } from 'radix-ui'

import { cn } from '@/lib/utils'
import { useMenuMotion } from './use-menu-motion'
import {
  MENU_CALLOUT_ARROW_HEIGHT,
  MENU_CALLOUT_ARROW_PADDING,
  MENU_CALLOUT_ARROW_WIDTH,
  MenuCalloutFrame,
} from './menu-callout-frame'

function Popover({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />
}

function PopoverTrigger({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

function PopoverContent({
  callout = false,
  children,
  className,
  align = 'center',
  sideOffset = callout ? 3 : 4,
  arrowPadding = callout ? MENU_CALLOUT_ARROW_PADDING : undefined,
  collisionPadding = 8,
  ref: forwardedRef,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & { callout?: boolean }) {
  const contentRef = useMenuMotion(forwardedRef)
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        ref={contentRef}
        align={align}
        sideOffset={sideOffset}
        arrowPadding={arrowPadding}
        collisionPadding={collisionPadding}
        className={cn(
          'atomic-menu-surface bg-popover text-popover-foreground atomic-menu-motion z-50 w-72 max-w-(--radix-popover-content-available-width) max-h-(--radix-popover-content-available-height) overflow-y-auto rounded-2xl p-4 shadow-md outline-hidden',
          callout && 'atomic-menu-callout',
          className
        )}
        {...props}
      >
        {callout ? (
          <>
            <div className="atomic-menu-callout-body">{children}</div>
            <MenuCalloutFrame>
              <PopoverPrimitive.Arrow
                className="atomic-menu-callout-anchor"
                width={MENU_CALLOUT_ARROW_WIDTH}
                height={MENU_CALLOUT_ARROW_HEIGHT}
                aria-hidden="true"
              />
            </MenuCalloutFrame>
          </>
        ) : children}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  )
}

function PopoverAnchor({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />
}

function PopoverHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="popover-header"
      className={cn('flex flex-col gap-1 text-sm', className)}
      {...props}
    />
  )
}

function PopoverTitle({ className, ...props }: React.ComponentProps<'h2'>) {
  return (
    <div
      data-slot="popover-title"
      className={cn('font-medium', className)}
      {...props}
    />
  )
}

function PopoverDescription({
  className,
  ...props
}: React.ComponentProps<'p'>) {
  return (
    <p
      data-slot="popover-description"
      className={cn('text-muted-foreground', className)}
      {...props}
    />
  )
}

export {
  Popover,
  PopoverTrigger,
  PopoverContent,
  PopoverAnchor,
  PopoverHeader,
  PopoverTitle,
  PopoverDescription,
}
