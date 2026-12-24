import './atomic-controls.css'
import * as React from 'react'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import {
  TooltipSurfaceProvider,
  useTooltipPointerInput,
  useTooltipPresentation,
} from './tooltip-surface'
import { cn } from '@/lib/utils'
import { shortcutKeys } from '@/lib/shortcuts/display'
import type { ShortcutAction } from '@/lib/shortcuts'

const TooltipScope = React.createContext(false)
function TooltipProvider({
  delayDuration = 300,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipSurfaceProvider>
      <TooltipScope.Provider value={true}>
        <TooltipPrimitive.Provider
          data-slot="tooltip-provider"
          delayDuration={delayDuration}
          skipDelayDuration={300}
          disableHoverableContent
          {...props}
        />
      </TooltipScope.Provider>
    </TooltipSurfaceProvider>
  )
}
function Tooltip(props: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  const hasProvider = React.useContext(TooltipScope)
  const root = <TooltipPrimitive.Root data-slot="tooltip" {...props} />
  return hasProvider ? root : <TooltipProvider>{root}</TooltipProvider>
}
function TooltipTrigger({
  keyboardFocusOnly,
  onFocus,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger> & {
  keyboardFocusOnly?: boolean
}) {
  const wasPointerInput = useTooltipPointerInput()
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      {...props}
      onFocus={(event) => {
        onFocus?.(event)
        if (keyboardFocusOnly && wasPointerInput?.()) event.preventDefault()
      }}
    />
  )
}
export function TooltipShortcut({ keys }: { keys: string[] }) {
  return (
    <span className="atomic-tooltip-shortcut" aria-label={keys.join(' ')}>
      {keys.map((key, index) => (
        <kbd key={`${key}-${index}`}>{key}</kbd>
      ))}
    </span>
  )
}
function TooltipContent({
  className,
  sideOffset = 8,
  children,
  showArrow = false,
  shortcut,
  style,
  ref,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content> & {
  showArrow?: boolean
  shortcut?: ShortcutAction
}) {
  const content = shortcut ? (
    <div className="atomic-tooltip-label">
      <span>{children}</span>
      <TooltipShortcut keys={shortcutKeys(shortcut)} />
    </div>
  ) : (
    children
  )
  const appearance = cn(
    'atomic-tooltip z-50 w-fit max-w-80 origin-(--radix-tooltip-content-transform-origin)',
    className
  )
  const measure = useTooltipPresentation({
    children: content,
    className: appearance,
    style,
  })
  const composedRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      measure(node)
      if (typeof ref === 'function') {
        const cleanup = ref(node)
        if (typeof cleanup === 'function')
          return () => {
            measure(null)
            cleanup()
          }
      } else if (ref) ref.current = node
    },
    [measure, ref]
  )
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        data-tooltip-source=""
        ref={composedRef}
        sideOffset={sideOffset}
        collisionPadding={8}
        style={style}
        className={appearance}
        {...props}
      >
        {content}
        {showArrow && (
          <TooltipPrimitive.Arrow
            className="atomic-tooltip-arrow"
            width={10}
            height={5}
          />
        )}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}
export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
