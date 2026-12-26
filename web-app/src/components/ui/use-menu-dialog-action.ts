import { useRef } from 'react'

export function useMenuDialogAction() {
  const trigger = useRef<HTMLButtonElement>(null)
  const pending = useRef<(() => void) | null>(null)

  function openAfterMenu(open: () => void) {
    pending.current = open
  }

  function onCloseAutoFocus(event: Event) {
    const open = pending.current
    if (!open) return

    // Let the dialog capture the menu trigger as its return focus target.
    pending.current = null
    event.preventDefault()
    trigger.current?.focus({ preventScroll: true })
    open()
  }

  return { trigger, openAfterMenu, onCloseAutoFocus }
}
