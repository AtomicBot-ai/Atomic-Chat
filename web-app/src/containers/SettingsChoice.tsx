import { type KeyboardEvent, type ReactNode, useId } from 'react'
import { Button } from '@/components/ui/button'
import { ChevronDown } from '@/components/icons/lucide'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

// Radix defers arrow-key focus to a timer. In these flat choice lists an
// immediate Enter would otherwise commit the previous row.
function moveChoice(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const row = event.currentTarget
  const next =
    event.key === 'ArrowDown'
      ? row.nextElementSibling
      : event.key === 'ArrowUp'
        ? row.previousElementSibling
        : null
  if (!(next instanceof HTMLElement)) return
  event.preventDefault()
  next.focus({ preventScroll: true })
  next.scrollIntoView?.({ block: 'nearest' })
}

/** Preference menus share keyboard navigation, selection marks and focus return. */
export function SettingsChoice<T extends string>({
  label,
  value,
  options,
  onChange,
  icon,
  title,
  disabled,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
  icon?: ReactNode
  title?: string
  disabled?: boolean
}) {
  const valueId = useId()
  const current = options.find((option) => option.value === value) ?? options[0]
  if (!current) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          variant="secondary"
          aria-label={label}
          aria-describedby={valueId}
          title={title}
          disabled={disabled}
          className="max-w-full justify-between"
        >
          {icon}
          <span id={valueId} className="min-w-0 truncate">
            {current.label}
          </span>
          <ChevronDown
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto"
        aria-label={label}
      >
        <DropdownMenuRadioGroup
          value={current.value}
          onValueChange={(next) => {
            const option = options.find((item) => item.value === next)
            if (option) onChange(option.value)
          }}
        >
          {options.map((item) => (
            <DropdownMenuRadioItem
              key={item.value}
              value={item.value}
              onKeyDown={moveChoice}
            >
              {item.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
