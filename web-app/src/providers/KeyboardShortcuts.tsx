import { startNewChat } from '@/lib/pi/navigation'
import { useKeyboardShortcut } from '@/hooks/useHotkeys'
import { useSidebar } from '@/components/ui/sidebar'
import { useSearchDialog } from '@/hooks/useSearchDialog'
import { useProjectDialog } from '@/hooks/useProjectDialog'
import { useLocation, useRouter } from '@tanstack/react-router'
import { normalizePath } from '@/lib/navigation'
import { route } from '@/constants/routes'
import { PlatformShortcuts, ShortcutAction } from '@/lib/shortcuts'

export function KeyboardShortcutsProvider() {
  // Through the sidebar, so in a window too narrow to dock it the shortcut
  // opens and closes the overlay without touching the saved preference.
  const { toggleSidebar, setOpen, setOpenMobile, isMobile } = useSidebar()
  const { setOpen: setSearchOpen } = useSearchDialog()
  const { setOpen: setProjectDialogOpen } = useProjectDialog()
  const router = useRouter()
  const { pathname } = useLocation()
  const onHome = pathname === route.home || normalizePath(pathname) === '/agent'

  // Get shortcut specs from centralized configuration
  const sidebarShortcut = PlatformShortcuts[ShortcutAction.TOGGLE_SIDEBAR]
  const newChatShortcut = PlatformShortcuts[ShortcutAction.NEW_CHAT]
  const newProjectShortcut = PlatformShortcuts[ShortcutAction.NEW_PROJECT]
  const settingsShortcut = PlatformShortcuts[ShortcutAction.GO_TO_SETTINGS]
  const searchShortcut = PlatformShortcuts[ShortcutAction.SEARCH]

  // Toggle Sidebar
  useKeyboardShortcut({
    ...sidebarShortcut,
    callback: toggleSidebar,
  })

  // New Chat
  useKeyboardShortcut({
    ...newChatShortcut,
    callback: () => {
      setSearchOpen(false)
      router.navigate({ to: startNewChat() })
    },
  })

  // New Project
  useKeyboardShortcut({
    ...newProjectShortcut,
    callback: () => {
      setProjectDialogOpen(true)
    },
  })

  // Go to Settings
  useKeyboardShortcut({
    ...settingsShortcut,
    callback: () => {
      if (isMobile) setOpenMobile(true)
      else setOpen(true)
      router.navigate({ to: route.settings.general })
    },
  })

  const openSearch = () => {
    if (isMobile) setOpenMobile(false)
    setSearchOpen(true)
  }
  useKeyboardShortcut({ ...searchShortcut, callback: openSearch })

  // Only the two home screens delegate contextual Find to chat search.
  useKeyboardShortcut({
    ...searchShortcut,
    shiftKey: false,
    excludeRoutes: onHome ? [] : [pathname],
    callback: openSearch,
  })

  // This component doesn't render anything
  return null
}
