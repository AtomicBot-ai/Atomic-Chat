import { useNavigate } from '@tanstack/react-router'
import { NewChat, Search } from '@/components/icons/navigation'
import { ShortcutAction } from '@/lib/shortcuts'
import { shortcutKeys } from '@/lib/shortcuts/display'
import { useHeaderOverlay } from '@/stores/header-overlay-store'
import { useSearchDialog } from '@/hooks/useSearchDialog'
import { currentDesktopPlatform } from '@/constants/integrations'
import { startNewChat, useChatMode, type ChatMode } from '@/lib/pi/navigation'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { SidebarTrigger, useSidebar } from '@/components/ui/sidebar'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import type { NavigationSection } from '@/lib/navigation'
import { titleButton } from './WorkspaceToggle'

/** Sidebar controls below the native window title bar. */
export function WindowTitlebar({
  section,
  mode: sectionMode,
  onSearch,
}: {
  section: NavigationSection
  mode?: ChatMode
  onSearch: () => void
}) {
  const { t } = useTranslation()
  const mode = useChatMode((s) => sectionMode ?? s.mode)
  const searchOpen = useSearchDialog((state) => state.open)
  const setWorkspaceToggleHost = useHeaderOverlay(
    (state) => state.setWorkspaceToggleHost
  )
  const navigate = useNavigate()
  const { open, openMobile, isMobile, compact } = useSidebar()
  const macOS = currentDesktopPlatform() === 'macos'
  const collapsed = isMobile ? !openMobile : !open

  return (
    <div
      data-window-titlebar
      data-sidebar-collapsed={collapsed}
      data-sidebar-mobile={isMobile}
      data-docked={(open && !isMobile && !compact) || undefined}
      className="fixed top-0 right-0 left-(--navigation-rail-width) z-40 flex h-(--window-titlebar-height) items-center gap-1.5 pr-3 pl-2.5"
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
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={t('common:navigation.searchChats')}
            aria-haspopup="dialog"
            aria-expanded={searchOpen}
            data-window-search
            onClick={onSearch}
            className={titleButton}
          >
            <Search size={16} />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {t('common:navigation.searchChats')}
          <kbd className="ml-2 opacity-70">
            {shortcutKeys(ShortcutAction.SEARCH).join(' ')}
          </kbd>
        </TooltipContent>
      </Tooltip>
      {section === 'chat' && collapsed && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-label={t(
                mode === 'agent' ? 'chat:pi.new' : 'common:newChat'
              )}
              data-window-new-chat
              onClick={() => navigate({ to: startNewChat(mode) })}
              className={titleButton}
            >
              <NewChat size={16} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {t(mode === 'agent' ? 'chat:pi.new' : 'common:newChat')}
          </TooltipContent>
        </Tooltip>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {IS_WINDOWS && (
          <span className="text-[10px] font-medium text-muted-foreground">
            v{VERSION}
          </span>
        )}
        <div
          ref={setWorkspaceToggleHost}
          className="flex items-center gap-1.5 empty:hidden"
        />
      </div>
    </div>
  )
}
