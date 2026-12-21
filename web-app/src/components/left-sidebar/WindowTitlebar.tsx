import { useNavigate } from '@tanstack/react-router'
import { Search, SquarePen } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ShortcutAction } from '@/lib/shortcuts'
import { shortcutKeys } from '@/lib/shortcuts/display'
import { useSearchDialog } from '@/hooks/useSearchDialog'
import { currentDesktopPlatform } from '@/constants/integrations'
import { startNewChat, useChatMode } from '@/lib/pi/navigation'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { SidebarTrigger, useSidebar } from '@/components/ui/sidebar'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import type { NavigationSection } from '@/lib/navigation'

const titleButton =
  'flex size-8 shrink-0 items-center justify-center rounded-[10px] text-muted-foreground hover:bg-sidebar-foreground/8! hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/**
 * The window controls above the contextual sidebar.
 *
 * On macOS the window uses `titleBarStyle: "Overlay"`, so the native
 * traffic lights are painted into this row (`trafficLightPosition` in
 * `src-tauri/tauri.macos.conf.json` centres them on it) and the row is the
 * window's drag region. Elsewhere the native title bar sits above it and the
 * row only carries the sidebar controls.
 */
export function WindowTitlebar({
  section,
  onSearch,
}: {
  section: NavigationSection
  onSearch: () => void
}) {
  const { t } = useTranslation()
  const mode = useChatMode((s) => s.mode)
  const searchOpen = useSearchDialog((state) => state.open)
  const navigate = useNavigate()
  const { open, openMobile, isMobile } = useSidebar()
  const macOS = currentDesktopPlatform() === 'macos'
  const collapsed = isMobile ? !openMobile : !open

  return (
    <div
      data-window-titlebar
      className={cn(
        'fixed right-0 top-0 z-40 flex h-(--window-titlebar-height) items-center gap-1.5 pr-3',
        // Clear the native traffic lights (x=20, three 12px buttons).
        macOS
          ? 'left-0 pl-[84px]'
          : 'left-(--navigation-rail-width) pl-2.5 pt-1.5'
      )}
      // SidebarTrigger and the new-chat control are <button>s, which Tauri's
      // drag handler leaves clickable.
      {...(macOS ? { 'data-tauri-drag-region': true } : {})}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <SidebarTrigger
            size="icon-lg"
            aria-label={t('common:navigation.toggleSidebar')}
            className={titleButton}
          />
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {t('common:navigation.toggleSidebar')}
        </TooltipContent>
      </Tooltip>
      {section === 'chat' && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={t('common:navigation.searchChats')}
              aria-haspopup="dialog"
              aria-expanded={searchOpen}
              onClick={onSearch}
              className={titleButton}
            >
              <Search size={18} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {t('common:navigation.searchChats')}
            <kbd className="ml-2 opacity-70">
              {shortcutKeys(ShortcutAction.SEARCH).join(' ')}
            </kbd>
          </TooltipContent>
        </Tooltip>
      )}
      {section === 'chat' && collapsed && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={t(
                mode === 'agent' ? 'chat:pi.new' : 'common:newChat'
              )}
              onClick={() => navigate({ to: startNewChat() })}
              className={titleButton}
            >
              <SquarePen size={18} strokeWidth={1.7} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {t(mode === 'agent' ? 'chat:pi.new' : 'common:newChat')}
          </TooltipContent>
        </Tooltip>
      )}
      {IS_WINDOWS && (
        <span className="ml-auto text-[10px] font-medium text-muted-foreground">
          v{VERSION}
        </span>
      )}
    </div>
  )
}
