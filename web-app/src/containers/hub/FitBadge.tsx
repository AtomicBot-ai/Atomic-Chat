import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  FIT_BADGE_CLASS,
  HARDWARE_FIT,
  type QuantFit,
} from '@/lib/model-card'
import { cn } from '@/lib/utils'

export type FitBadgeProps = {
  fit: QuantFit
  className?: string
}

/** The same memory estimate or streaming mode appears on the row and its downloads. */
export function FitBadge({ fit, className }: FitBadgeProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            'inline-flex items-center justify-center whitespace-nowrap rounded-[6px] px-2.5 py-1 text-xs font-semibold',
            FIT_BADGE_CLASS[fit],
            className
          )}
        >
          {HARDWARE_FIT[fit].label}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <p>{HARDWARE_FIT[fit].tip}</p>
      </TooltipContent>
    </Tooltip>
  )
}
