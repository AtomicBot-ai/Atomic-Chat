import { memo, useId, type ReactNode } from 'react'
import { IconInfoCircle } from '@/components/icons/tabler'

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/i18n/react-i18next-compat'

type ImageFieldProps = {
  label: ReactNode
  /** `htmlFor` of the label; omit when the control is not a single input. */
  htmlFor?: string
  /** A sentence behind an (i) icon: what the control does, not its name again. */
  hint?: ReactNode
  /** Something on the far right of the label row, e.g. the size readout. */
  trailing?: ReactNode
  className?: string
  labelClassName?: string
  children: ReactNode
}

/**
 * One labelled row of the Images form: a muted small label, an optional hint
 * and the control underneath. Every field on the page goes through this so
 * the labels line up and the spacing is one number.
 */
export const ImageField = memo(function ImageField({
  label,
  htmlFor,
  hint,
  trailing,
  className,
  labelClassName,
  children,
}: ImageFieldProps) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <div className="flex items-center gap-1">
        <label
          htmlFor={htmlFor}
          className={cn(
            'text-xs font-medium text-muted-foreground',
            labelClassName
          )}
        >
          {label}
        </label>
        {hint && <ImageFieldHint>{hint}</ImageFieldHint>}
        {trailing && <div className="ml-auto">{trailing}</div>}
      </div>
      {children}
    </div>
  )
})

/** The (i) beside a label. */
export function ImageFieldHint({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const descriptionId = useId()
  return (
    <Tooltip>
      <span className="sr-only" id={descriptionId}>
        {children}
      </span>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={t('common:navigation.help')}
          aria-describedby={descriptionId}
          className="inline-grid size-6 shrink-0 cursor-help place-items-center text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
        >
          <IconInfoCircle size={13} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-64 text-xs leading-snug">
        {children}
      </TooltipContent>
    </Tooltip>
  )
}

export default ImageField
