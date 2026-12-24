import { threadRoute } from '@/lib/pi/navigation'
import {
  Copy,
  Folder,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  SquareArrowOutUpRight,
  Trash2,
  X,
} from '@/components/icons/lucide'
import { useThreads } from '@/hooks/useThreads'
import { useMessages } from '@/hooks/useMessages'
import { useThreadManagementStore } from '@/hooks/useThreadManagement'
import { useServiceHub } from '@/hooks/useServiceHub'
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from 'react'
import { togglePinnedThread } from '@/hooks/useSidebarLists'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu'
import {
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from '@/components/ui/sidebar'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { memo, useMemo, useState, type MouseEvent } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { RenameThreadDialog, DeleteThreadDialog } from '@/containers/dialogs'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { ThreadMessage } from '@janhq/core'
import { useChatSessions, isSessionBusy } from '@/stores/chat-session-store'
import { useThreadReadStatus } from '@/stores/thread-read-store'
import { isInputWaiting, useAgentInputStatus } from '@/stores/agent-input-status'
import { ThreadStatusDot } from '@/components/left-sidebar/ThreadStatusDot'
import {
  NavRowActivity,
  NavRowTooltip,
} from '@/components/left-sidebar/NavRowName'
import { collidingThreadIds } from '@/lib/sidebar-row-names'
import { isPlatformTauri } from '@/lib/platform/utils'
import { extractFilesFromPrompt } from '@/lib/fileMetadata'
import { threadWindowUrl } from '@/lib/thread-window-model'

const CloneAgentTaskItem = lazy(() => import('./CloneAgentTaskItem'))

//* Welcome thread title: the new brand and the old string from previous versions
const WELCOME_THREAD_TITLES = new Set([
  'What is Atomic Bot?',
  'What is Overchat?',
])

export const ThreadItem = memo(
  ({
    thread,
    isActive,
    isMobile,
    currentProjectId,
    subItem,
    rowRef,
    rowStyle,
    dragHandle,
  }: {
    thread: Thread
    isActive: boolean
    isMobile: boolean
    currentProjectId?: string
    subItem?: boolean
    /** Sortable lists (Pinned) attach their drag node, transform and handle. */
    rowRef?: Ref<HTMLLIElement>
    rowStyle?: CSSProperties
    dragHandle?: ReactNode
  }) => {
    const deleteThread = useThreads((state) => state.deleteThread)
    const renameThread = useThreads((state) => state.renameThread)
    const updateThread = useThreads((state) => state.updateThread)
    const getFolderById = useThreadManagementStore(
      (state) => state.getFolderById
    )
    const folders = useThreadManagementStore((state) => state.folders)
    const { t } = useTranslation()
    const [renameOpen, setRenameOpen] = useState(false)
    const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
    // Controlled so a right-click can open it. Without this the row is a plain
    // <a> and the WebView shows its own native link menu, whose "Open link in
    // new window" the embedding WebView silently drops (issue #254).
    const [menuOpen, setMenuOpen] = useState(false)

    const serviceHub = useServiceHub()
    const getMessages = useMessages((state) => state.getMessages)
    const setMessages = useMessages((state) => state.setMessages)

    // Only the project cards render a message preview. History rows are titles,
    // so hydrating their message history would be N pointless round-trips.
    const showPreview = Boolean(currentProjectId)

    // Use a ref to track if messages have been loaded
    const messagesLoadedRef = useRef(false)
    // Track current messages for comparison
    const messagesLengthRef = useRef(0)

    // Get messages reactively via ref tracking (to avoid infinite re-renders)
    const [messages, setLocalMessages] = useState<ThreadMessage[]>(() =>
      showPreview ? getMessages(thread.id) : []
    )

    // Fetch messages if not loaded yet
    useEffect(() => {
      if (!showPreview) return

      const currentMessages = getMessages(thread.id)

      // Initial load: no messages yet, fetch them
      if (currentMessages.length === 0 && !messagesLoadedRef.current) {
        messagesLoadedRef.current = true
        serviceHub
          .messages()
          .fetchMessages(thread.id)
          .then((fetchedMessages) => {
            if (fetchedMessages) {
              setMessages(thread.id, fetchedMessages)
              setLocalMessages(fetchedMessages)
              messagesLengthRef.current = fetchedMessages.length
            }
          })
          .catch(() => {
            messagesLoadedRef.current = false
          })
        return
      }

      // Only update local state if messages length changed (prevents re-renders during streaming)
      if (currentMessages.length !== messagesLengthRef.current) {
        setLocalMessages(currentMessages)
        messagesLengthRef.current = currentMessages.length
      }
    }, [thread.id, serviceHub, getMessages, setMessages, showPreview])

    const lastUserMessageText = useMemo(() => {
      const userMessages = messages.filter((m) => m.role === 'user')
      const lastUserMessage = userMessages[userMessages.length - 1]
      if (!lastUserMessage) return undefined
      const textContent = lastUserMessage.content?.find(
        (c) => c.type === 'text'
      )
      const rawText = textContent?.text?.value
      if (!rawText) return undefined
      const { cleanPrompt, files } = extractFilesFromPrompt(rawText)
      return [cleanPrompt, ...files.map((file) => file.name)]
        .filter(Boolean)
        .join(' · ')
    }, [messages])

    const plainTitleForRename = useMemo(() => {
      return (thread.title || '').replace(/<span[^>]*>|<\/span>/g, '')
    }, [thread.title])

    const availableProjects = useMemo(() => {
      return folders
        .filter((f) => {
          if (f.id === currentProjectId) return false
          if (f.id === thread.metadata?.project?.id) return false
          return true
        })
        .sort((a, b) => b.updated_at - a.updated_at)
    }, [folders, currentProjectId, thread.metadata?.project?.id])

    const assignThreadToProject = (threadId: string, projectId: string) => {
      const project = getFolderById(projectId)
      if (project && updateThread) {
        const projectMetadata = {
          id: project.id,
          name: project.name,
          updated_at: project.updated_at,
        }

        updateThread(threadId, {
          metadata: {
            ...thread.metadata,
            project: projectMetadata,
          },
        })

        toast.success(`Thread assigned to "${project.name}" successfully`)
      }
    }

    // Tauri window labels only accept alphanumerics, `-`, `_`, `/` and `:`.
    // The URL carries this window's model with its provider (B12).
    const openInNewWindow = () => {
      serviceHub
        .window()
        .openWindow({
          url: threadWindowUrl(thread.id, thread.metadata?.kind === 'agent' ? 'agent' : 'chat'),
          label: `thread-${thread.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`,
          title: thread.title || 'Atomic Chat',
          width: 1000,
          height: 800,
          resizable: true,
          center: true,
        })
        .catch((error) => {
          console.error('Failed to open thread in a new window:', error)
          toast.error(t('common:openInNewWindowFailed'))
        })
    }

    const isBusy = useChatSessions((state) =>
      isSessionBusy(state.sessions[thread.id])
    )
    const isUnread = useThreadReadStatus(
      (state) => thread.id in state.unreadThreads
    )
    const showStatusDot = isBusy || isUnread
    const isTask = thread.metadata?.kind === 'agent'
    const cloneLabel = isTask && menuOpen && (
      <>
        <Copy className="size-4" />
        <span>{t('chat:pi.cloneTask')}</span>
      </>
    )
    const waiting = useAgentInputStatus(
      (state) => isTask && isInputWaiting(state.records[thread.id])
    )
    const inputBadge = waiting && (
      <span
        data-input-badge
        className="shrink-0 whitespace-nowrap rounded-full bg-sidebar-foreground/10 px-1.5 py-px text-[0.7rem] font-medium leading-tight text-sidebar-foreground"
      >
        {t('chat:pi.needsInput')}
      </span>
    )
    const threadTitle = thread.title || t(isTask ? 'chat:pi.new' : 'common:newThread')
    // A title that starts like another chat's shows the same truncated text;
    // the row then also says when it was last active.
    const titleCollides = useThreads((state) =>
      collidingThreadIds(state.threads).has(thread.id)
    )
    const lastActivity = thread.updated ? thread.updated * 1000 : undefined

    const MenuItemWrapper = subItem ? SidebarMenuSubItem : SidebarMenuItem
    const MenuButtonWrapper = subItem ? SidebarMenuSubButton : SidebarMenuButton

    return (
      <MenuItemWrapper
        ref={rowRef}
        style={rowStyle}
        data-menu-open={menuOpen || undefined}
        className={cn(
          !currentProjectId && 'sidebar-thread-row',
          subItem && 'relative'
        )}
        onContextMenu={(event: MouseEvent<HTMLLIElement>) => {
          event.preventDefault()
          setMenuOpen(true)
        }}
      >
        {dragHandle}
        {currentProjectId ? (
          <Link
            aria-current={isActive ? 'page' : undefined}
            to={threadRoute(thread)}
            params={{ threadId: thread.id }}
            className={cn(
              'block min-w-0 rounded-xl bg-card px-4 py-3 pr-20 transition-colors hover:bg-foreground/8',
              isActive && 'bg-foreground/10'
            )}
          >
            <span className="flex min-w-0 items-center gap-2 text-sm">
              {showStatusDot && <ThreadStatusDot pulsing={isBusy} />}
              <span className="truncate flex-1 min-w-0">{threadTitle}</span>
              {inputBadge}
              <span className="sr-only">{t(isTask ? 'chat:pi.task' : 'chat:pi.chat')}</span>
            </span>
            {currentProjectId && lastUserMessageText && (
              <div className="mt-1 truncate text-xs text-muted-foreground">
                {lastUserMessageText}
              </div>
            )}
          </Link>
        ) : (
          <NavRowTooltip
            name={threadTitle}
            lastActivity={lastActivity}
            always={titleCollides}
          >
            <MenuButtonWrapper
              asChild
              isActive={isActive}
              className={cn(
                'data-[active=true]:bg-sidebar-foreground/15',
                dragHandle && 'pl-7'
              )}
            >
              <Link to={threadRoute(thread)} params={{ threadId: thread.id }}>
                <span className="flex w-full items-center gap-1.5 min-w-0">
                  {showStatusDot && <ThreadStatusDot pulsing={isBusy} />}
                  <span
                    data-row-name
                    className={cn('min-w-0 truncate', !waiting && 'flex-1')}
                  >
                    {threadTitle}
                  </span>
                  {inputBadge}
                  {!waiting && titleCollides && lastActivity !== undefined && (
                    <NavRowActivity at={lastActivity} />
                  )}
                </span>
              </Link>
            </MenuButtonWrapper>
          </NavRowTooltip>
        )}
        <SidebarMenuAction
          showOnHover={Boolean(currentProjectId)}
          aria-label={
            thread.isFavorite
              ? t('common:navigation.unpinChat')
              : t('common:navigation.pinChat')
          }
          title={
            thread.isFavorite
              ? t('common:navigation.unpinChat')
              : t('common:navigation.pinChat')
          }
          onClick={() => togglePinnedThread(thread.id)}
          className={cn(
            'right-7 hover:bg-sidebar-foreground/8 [&>svg]:size-3 [&>svg]:text-muted-foreground',
            currentProjectId && 'top-1/2 mr-2 -translate-y-1/2',
            subItem && 'top-1'
          )}
        >
          {thread.isFavorite ? <PinOff /> : <Pin />}
        </SidebarMenuAction>
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <SidebarMenuAction
              showOnHover={Boolean(currentProjectId)}
              className={cn(
                'hover:bg-sidebar-foreground/8',
                currentProjectId && 'top-1/2 mr-2 -translate-y-1/2',
                subItem && 'top-1'
              )}
            >
              <MoreHorizontal />
              <span className="sr-only">More</span>
            </SidebarMenuAction>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-48"
            side={isMobile ? 'bottom' : 'right'}
            align={isMobile ? 'end' : 'start'}
          >
            {/* The browser build has no second window to open — its window
                service is a no-op, which would reproduce the very "nothing
                happens" this menu item exists to fix. */}
            {isPlatformTauri() && (
              <DropdownMenuItem onSelect={openInNewWindow}>
                <SquareArrowOutUpRight className="size-4" />
                <span>{t('common:openInNewWindow')}</span>
              </DropdownMenuItem>
            )}
            {cloneLabel && (
              <Suspense
                fallback={
                  <DropdownMenuItem disabled title={t('chat:pi.cloneWait')}>
                    {cloneLabel}
                  </DropdownMenuItem>
                }
              >
                <CloneAgentTaskItem thread={thread}>
                  {cloneLabel}
                </CloneAgentTaskItem>
              </Suspense>
            )}
            <DropdownMenuItem onSelect={() => setRenameOpen(true)}>
              <Pencil className="size-4" />
              <span>{t('common:rename')}</span>
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="gap-2">
                <Folder className="size-4" />
                <span>{t('common:projects.addToProject')}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="max-h-60 min-w-44 overflow-y-auto">
                {availableProjects.length === 0 ? (
                  <DropdownMenuItem disabled>
                    <span className="text-muted-foreground">
                      {t('common:projects.noProjectsAvailable')}
                    </span>
                  </DropdownMenuItem>
                ) : (
                  availableProjects.map((folder) => (
                    <DropdownMenuItem
                      key={folder.id}
                      onClick={(e) => {
                        e.stopPropagation()
                        assignThreadToProject(thread.id, folder.id)
                      }}
                    >
                      <Folder className="size-4" />
                      <span className="truncate max-w-[200px]">
                        {folder.name}
                      </span>
                    </DropdownMenuItem>
                  ))
                )}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {thread.metadata?.project && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={(e) => {
                    e.stopPropagation()
                    const projectName = thread.metadata?.project?.name
                    updateThread(thread.id, {
                      metadata: {
                        ...thread.metadata,
                        project: undefined,
                      },
                    })
                    toast.success(
                      `Thread removed from "${projectName}" successfully`
                    )
                  }}
                >
                  <X className="size-4" />
                  <span>Remove from project</span>
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={
                WELCOME_THREAD_TITLES.has(thread.title) &&
                !localStorage.getItem('setup-completed')
              }
              onSelect={() => {
                if (
                  !WELCOME_THREAD_TITLES.has(thread.title) ||
                  localStorage.getItem('setup-completed')
                ) {
                  setDeleteConfirmOpen(true)
                }
              }}
            >
              <Trash2 className="size-4" />
              <span>{t('common:delete')}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <RenameThreadDialog
          thread={thread}
          plainTitleForRename={plainTitleForRename}
          onRename={renameThread}
          open={renameOpen}
          onOpenChange={setRenameOpen}
          withoutTrigger
        />

        <DeleteThreadDialog
          thread={thread}
          onDelete={deleteThread}
          open={deleteConfirmOpen}
          onOpenChange={setDeleteConfirmOpen}
          withoutTrigger
        />
      </MenuItemWrapper>
    )
  }
)

type ThreadListProps = {
  threads: Thread[]
  currentProjectId?: string
  subItem?: boolean
}

function ThreadList({ threads, currentProjectId, subItem }: ThreadListProps) {
  const { isMobile } = useSidebar()
  // The open thread is the source of truth for "selected", read straight from
  // the route params. Computed once here (not per row) so only the previously
  // and newly active rows re-render when navigating between threads.
  const { threadId: activeThreadId } = useParams({ strict: false })

  const sortedThreads = useMemo(() => {
    return [...threads].sort((a, b) => {
      return (b.updated || 0) - (a.updated || 0)
    })
  }, [threads])

  return (
    <>
      {sortedThreads.map((thread) => (
        <ThreadItem
          key={thread.id}
          thread={thread}
          isActive={thread.id === activeThreadId}
          isMobile={isMobile}
          currentProjectId={currentProjectId}
          subItem={subItem}
        />
      ))}
    </>
  )
}

export default memo(ThreadList)
