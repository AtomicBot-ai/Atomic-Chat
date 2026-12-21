import { cn } from '@/lib/utils'
import { ReactNode, Children, isValidElement, useContext } from 'react'
import { SettingsCategoryContext } from '@/lib/settings-context'

type CardProps = {
  /** DOM id, so a link can scroll to the card (`/launch#<agent-id>`). */
  id?: string
  title?: string
  children?: ReactNode
  header?: ReactNode
  /** In settings, wrap custom content in the same group as preference rows. */
  grouped?: boolean
  className?: string
}

type CardItemProps = {
  title?: string | ReactNode
  description?: string | ReactNode
  descriptionOutside?: string | ReactNode
  align?: 'start' | 'center' | 'end'
  actions?: ReactNode
  column?: boolean
  className?: string
  classNameWrapperAction?: string
}

export function CardItem({
  title,
  description,
  descriptionOutside,
  className,
  classNameWrapperAction,
  align = 'center',
  column,
  actions,
}: CardItemProps) {
  const settings = useContext(SettingsCategoryContext) !== null
  const Heading = settings ? 'h4' : 'h1'
  return (
    <>
      <div
        data-card-row
        role={settings ? 'group' : undefined}
        aria-label={settings && typeof title === 'string' ? title : undefined}
        data-setting-label={
          settings && typeof title === 'string' ? title : undefined
        }
        tabIndex={settings ? -1 : undefined}
        className={cn(
          'flex justify-between mt-3 first:mt-0 border-b border-border/40 pb-3 last:border-none last:pb-0 gap-5',
          descriptionOutside && 'border-0',
          align === 'start' && 'items-start',
          align === 'center' && 'items-center',
          align === 'end' && 'items-end',
          column && 'flex-col gap-y-0 items-start',
          className
        )}
      >
        <div data-card-copy className="min-w-0 space-y-1.5">
          <Heading className="font-medium text-foreground">{title}</Heading>
          {description && (
            <span className="text-muted-foreground leading-normal">
              {description}
            </span>
          )}
        </div>
        {actions && (
          <div
            data-card-actions
            className={cn(
              'shrink-0',
              classNameWrapperAction,
              column && 'w-full'
            )}
          >
            {actions}
          </div>
        )}
      </div>
      {descriptionOutside && (
        <span className="text-muted-foreground leading-normal">
          {descriptionOutside}
        </span>
      )}
    </>
  )
}

export function Card({
  id,
  title,
  children,
  header,
  grouped = false,
  className,
}: CardProps) {
  const category = useContext(SettingsCategoryContext)
  const settings = category !== null
  const Heading = settings ? 'h3' : 'h1'
  const customContent =
    settings &&
    !grouped &&
    !Children.toArray(children).some(
      (child) => isValidElement(child) && child.type === CardItem
    )
  if (settings && !header && Children.count(children) === 0) return null
  return (
    <div
      id={id}
      data-custom-settings-card={customContent ? 'true' : undefined}
      className={cn(
        'content-card px-4 py-3.5 text-muted-foreground w-full min-w-0 border border-border bg-card rounded-xl',
        className
      )}
    >
      {title && title !== category && (
        <Heading
          data-card-title
          className="text-foreground font-studio font-medium text-base mb-3"
        >
          {title}
        </Heading>
      )}
      {settings && !customContent ? (
        <div data-card-body>
          {header}
          {children}
        </div>
      ) : (
        <>
          {header}
          {children}
        </>
      )}
    </div>
  )
}
