import { PlatformShortcuts } from './const'
import { ShortcutAction } from './types'

/** Use the same bindings as the keyboard handler, including platform modifiers. */
export function shortcutKeys(action: ShortcutAction): string[] {
  const spec = PlatformShortcuts[action]
  const mac =
    typeof navigator !== 'undefined' && /Mac/i.test(navigator.userAgent)
  return [
    ...(spec.ctrlKey || (spec.usePlatformMetaKey && !mac) ? ['Ctrl'] : []),
    ...(spec.altKey ? [mac ? '⌥' : 'Alt'] : []),
    ...(spec.shiftKey ? [mac ? '⇧' : 'Shift'] : []),
    ...(spec.metaKey || (spec.usePlatformMetaKey && mac)
      ? [mac ? '⌘' : 'Meta']
      : []),
    spec.key.toUpperCase(),
  ]
}
