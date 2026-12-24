import { useId, type ComponentProps, type ReactNode } from 'react'
import { CircleAlert, TriangleAlert, X } from '@/components/icons/lucide'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type Props = Omit<ComponentProps<'div'>, 'title'> & {
  tone: 'error' | 'warning'
  title: ReactNode
  description: ReactNode
  actions?: ReactNode
  inlineActions?: boolean
  dismiss?: { label: string; onClick: () => void }
}

export function MediaNotice({
  title,
  description,
  tone,
  actions,
  inlineActions,
  dismiss,
  children,
  className,
  ...props
}: Props) {
  const titleId = useId()
  const Icon = tone === 'error' ? CircleAlert : TriangleAlert
  return (
    <div
      {...props}
      role="alert"
      aria-labelledby={titleId}
      className={cn(
        'flex min-w-0 items-start gap-2.5 rounded-2xl px-3.5 py-3 text-sm',
        tone === 'error' ? 'bg-foreground/5' : 'bg-amber-500/10',
        className
      )}
    >
      <Icon
        size={16}
        aria-hidden
        className={cn(
          'h-lh shrink-0',
          tone === 'error'
            ? 'text-destructive'
            : 'text-amber-800 dark:text-amber-300'
        )}
      />
      <div
        className={cn(
          'min-w-0 flex-1',
          inlineActions && 'flex flex-wrap items-center gap-x-4 gap-y-2'
        )}
      >
        <div
          className={cn(
            'min-w-0 space-y-0.5 wrap-anywhere',
            inlineActions && 'flex-[1_1_12rem]'
          )}
        >
          <p id={titleId} className="font-medium">
            {title}
          </p>
          <p className="text-muted-foreground">{description}</p>
          {children}
        </div>
        {actions && (
          <div
            className={cn(
              'media-notice-actions flex max-w-full flex-wrap gap-x-2 gap-y-1',
              !inlineActions && 'mt-2.5'
            )}
          >
            {actions}
          </div>
        )}
      </div>
      {dismiss && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="-mt-0.5 -mr-1 text-muted-foreground"
          aria-label={dismiss.label}
          onClick={dismiss.onClick}
        >
          <X aria-hidden />
        </Button>
      )}
    </div>
  )
}
