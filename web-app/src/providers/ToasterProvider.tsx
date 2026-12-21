import { Toaster } from '@/components/ui/sonner'
import { WINDOW_TITLEBAR_HEIGHT } from '@/lib/navigation'


/** Space between a toast and the edges it is anchored to. */
const TOAST_EDGE_GAP = 8

export function ToasterProvider() {
  // Web and mobile builds keep the toaster at the top edge.
  const isDesktop = IS_MACOS || IS_WINDOWS || IS_LINUX
  return (
    <Toaster
      richColors
      closeButton
      position="top-right"
      offset={{
        top: isDesktop
          ? WINDOW_TITLEBAR_HEIGHT + TOAST_EDGE_GAP
          : TOAST_EDGE_GAP,
        right: TOAST_EDGE_GAP,
      }}
      toastOptions={{
        style: {
          background: 'var(--background)',
          padding: '1rem 0.8rem',
          alignItems: 'center',
          borderColor: 'var(--border)',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          MozUserSelect: 'none',
          msUserSelect: 'none',
        },
        classNames: {
          toast: 'toast select-none',
          title: 'text-foreground! select-none',
          description: 'text-muted-foreground! select-none',
          closeButton:
            '!border-border !bg-background text-foreground hover:!bg-muted',
        },
      }}
    />
  )
}
