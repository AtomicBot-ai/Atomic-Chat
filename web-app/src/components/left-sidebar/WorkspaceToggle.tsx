import type { Ref } from 'react'
import {
  Results,
  SidebarCollapse,
  SidebarExpand,
} from '@/components/icons/navigation'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

export const titleButton =
  'flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-[10px] text-muted-foreground hover:bg-sidebar-foreground/8! hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export function WorkspaceToggle({
  label,
  expanded,
  onClick,
  ref,
  separateResults = false,
}: {
  label: string
  expanded: boolean
  onClick: () => void
  ref?: Ref<HTMLButtonElement>
  separateResults?: boolean
}) {
  const SidebarIcon = expanded ? SidebarCollapse : SidebarExpand
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          ref={ref}
          type="button"
          className={
            separateResults && expanded
              ? `${titleButton} bg-sidebar-foreground/8`
              : titleButton
          }
          aria-label={label}
          aria-expanded={expanded}
          onClick={onClick}
          onKeyDown={(event) => {
            if (expanded && event.key === 'Escape') onClick()
          }}
        >
          {separateResults ? (
            <Results size={16} />
          ) : (
            <SidebarIcon size={16} className="-scale-x-100" />
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}
