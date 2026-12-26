import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarGroupAction,
} from '@/components/ui/sidebar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ChevronRight, MoreHorizontal, Plus } from '@/components/icons/lucide'
import { useId, useMemo, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useThreads } from '@/hooks/useThreads'
import { useSidebarLists } from '@/hooks/useSidebarLists'
import ThreadList from '@/containers/ThreadList'
import { DeleteAllThreadsDialog } from '@/containers/dialogs/DeleteAllThreadsDialog'
import { startNewChat, useChatMode, type ChatMode } from '@/lib/pi/navigation'
import { cn } from '@/lib/utils'
import {
  filterDeletableSidebarHistoryThreads,
  filterSidebarHistoryThreads,
} from '@/lib/sidebar-thread-mode'

/** "Recents": chats outside any project, minus the pinned ones shown above. */
export function NavChats({ mode: sectionMode }: { mode?: ChatMode } = {}) {
  const { t } = useTranslation()
  const mode = useChatMode((s) => sectionMode ?? s.mode)
  const navigate = useNavigate()
  const getFilteredThreads = useThreads((state) => state.getFilteredThreads)
  const threads = useThreads((state) => state.threads)
  const deleteThread = useThreads((state) => state.deleteThread)
  const collapsed = useSidebarLists((state) => state.collapsed.recents)
  const listId = useId()
  const toggleGroup = useSidebarLists((state) => state.toggleGroup)
  const [dropdownOpen, setDropdownOpen] = useState(false)

  const recentThreads = useMemo(() => {
    return filterSidebarHistoryThreads(getFilteredThreads(''), mode).filter(
      (thread) => !thread.isFavorite
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [getFilteredThreads, threads, mode])

  const deleteModeThreads = () => {
    filterDeletableSidebarHistoryThreads(recentThreads, mode).forEach(
      (thread) => deleteThread(thread.id)
    )
  }

  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden">
      {/* Nothing to fold until there is a chat in it. */}
      <SidebarGroupLabel asChild>
        {recentThreads.length > 0 ? (
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-controls={listId}
            onClick={() => toggleGroup('recents')}
          >
            <ChevronRight
              size={12}
              className={cn(
                'mr-1 motion-safe:transition-transform',
                !collapsed && 'rotate-90'
              )}
            />
            {t('common:recents')}
          </button>
        ) : (
          <span>{t('common:recents')}</span>
        )}
      </SidebarGroupLabel>
      <SidebarGroupAction
        className={cn(
          'hover:bg-sidebar-foreground/8',
          recentThreads.length > 0 && 'right-10'
        )}
        aria-label={t(mode === 'agent' ? 'chat:pi.new' : 'common:newChat')}
        title={t(mode === 'agent' ? 'chat:pi.new' : 'common:newChat')}
        onClick={() => navigate({ to: startNewChat(mode) })}
      >
        <Plus className="text-muted-foreground" />
      </SidebarGroupAction>
      {recentThreads.length > 0 && (
        <DropdownMenu open={dropdownOpen} onOpenChange={setDropdownOpen}>
          <DropdownMenuTrigger asChild>
            <SidebarGroupAction className="hover:bg-sidebar-foreground/8">
              <MoreHorizontal className="text-muted-foreground" />
              <span className="sr-only">{t('common:navigation.more')}</span>
            </SidebarGroupAction>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start">
            <DeleteAllThreadsDialog
              onDeleteAll={deleteModeThreads}
              onDropdownClose={() => setDropdownOpen(false)}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <SidebarGroupContent
        id={listId}
        className="sidebar-list-disclosure"
        data-open={!collapsed || undefined}
        inert={collapsed}
      >
        <SidebarMenu>
          <ThreadList threads={recentThreads} />
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
