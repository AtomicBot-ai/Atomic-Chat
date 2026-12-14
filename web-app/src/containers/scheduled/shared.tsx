import { type ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu'

export function Row({
  title,
  children,
}: {
  title: string
  children: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-3 min-w-0 px-4 py-2.5 min-h-11">
      <span className="min-w-0 text-sm">{title}</span>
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
        className="max-w-[min(28rem,85vw)] max-h-72 overflow-y-auto"
      >
        {options.map(([id, text]) => (
          <DropdownMenuItem key={id} onSelect={() => change(id)}>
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
