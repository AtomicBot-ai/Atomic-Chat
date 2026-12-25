import { Toaster } from '@/components/ui/sonner'

/** Space between a toast and the edges it is anchored to. */
const TOAST_EDGE_GAP = 8

export function ToasterProvider() {
  return (
    <Toaster
      richColors
      closeButton
      position="top-right"
      offset={{ top: TOAST_EDGE_GAP, right: TOAST_EDGE_GAP }}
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
