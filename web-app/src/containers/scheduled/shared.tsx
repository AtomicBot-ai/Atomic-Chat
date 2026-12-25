import type { ComponentProps, ReactNode } from 'react'
import { Check, ChevronDown } from '@/components/icons/setup'
import { DialogContent } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu'

import './Scheduled.css'

export function ScheduleDialogContent({
  className,
  ...props
}: ComponentProps<typeof DialogContent>) {
  return (
    <DialogContent
      overlayClassName="bg-black/20 dark:bg-black/40 backdrop-blur-none"
      className={cn(
        'management-page scheduled-ui grid-cols-[minmax(0,1fr)] rounded-[24px] border-0 shadow-xl wrap-anywhere',
        className
      )}
      {...props}
    />
  )
}

export function Row({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-3 min-w-0 px-4 py-1 min-h-11">
      <span className="min-w-0 text-sm wrap-anywhere">{title}</span>
      {children}
    </div>
  )
}

export function Picker({
  title,
  value,
  options,
  change,
}: {
  title: string
  value: string
  options: [string, string][]
  change: (v: string) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          aria-label={title}
          variant="ghost"
          size="sm"
          className="min-w-0 max-w-[65%] shrink text-muted-foreground"
        >
          <span className="truncate">
            {options.find((o) => o[0] === value)?.[1] ?? value}
          </span>
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="composer-menu scheduled-menu max-w-[min(28rem,85vw)]"
      >
        {options.map(([id, text]) => (
          <DropdownMenuItem key={id} title={text} onSelect={() => change(id)}>
            <Check
              className={id === value ? 'shrink-0' : 'invisible shrink-0'}
            />
            <span className="truncate">{text}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
