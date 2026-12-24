import type { ComponentProps, KeyboardEvent } from 'react'

/** One tab stop per group. Moving the selection never starts a download. */
export function SetupChoices(props: ComponentProps<'div'>) {
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>(
        'button.ob-model:enabled'
      )
    )
    const index = buttons.findIndex((button) => button === event.target)
    if (index < 0) return
    const target = {
      ArrowUp: index - 1,
      ArrowLeft: index - 1,
      ArrowDown: index + 1,
      ArrowRight: index + 1,
      Home: 0,
      End: buttons.length - 1,
    }[event.key]
    if (target === undefined) return
    event.preventDefault()
    const next = buttons[(target + buttons.length) % buttons.length]
    next.focus({ preventScroll: true })
    next.scrollIntoView?.({ block: 'nearest' })
    next.click()
  }
  return <div {...props} className="ob-model-list" onKeyDown={navigate} />
}
