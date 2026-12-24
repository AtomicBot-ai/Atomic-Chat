import { ProjectDragHandle } from '@/components/icons'
import { FoldersIcon } from '@/components/animated-icon/folders'
import { ChevronRight, FolderEditIcon, FolderOpenIcon, MoreHorizontal, SquarePen, Plus, Trash2 } from '@/components/icons/lucide'

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  useSidebar,
} from '@/components/ui/sidebar'
import { useLeftPanel } from '@/hooks/useLeftPanel'
import { useSidebarLists } from '@/hooks/useSidebarLists'
import { useThreadManagement } from '@/hooks/useThreadManagement'
import { useThreads } from '@/hooks/useThreads'
import { Link, useNavigate, useParams } from '@tanstack/react-router'
import {
  DndContext,
  closestCenter,
  useSensor,
  useSensors,
  PointerSensor,
  KeyboardSensor,
  type DragEndEvent,
} from '@dnd-kit/core'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { memo, useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from '@/i18n/react-i18next-compat'
import type { ThreadFolder } from '@/services/projects/types'
import AddProjectDialog from '@/containers/dialogs/AddProjectDialog'
import { DeleteProjectDialog } from '@/containers/dialogs/DeleteProjectDialog'
import ThreadList from '@/containers/ThreadList'
import {
  projectDestination,
  startProjectChat,
  useChatMode,
  type ChatMode,
} from '@/lib/pi/navigation'
import { cn } from '@/lib/utils'
import { collidingRowIds } from '@/lib/sidebar-row-names'
import { NavRowActivity, NavRowTooltip } from './NavRowName'

// Shared empty list so a project without threads keeps a stable `threads` prop
// across renders (a fresh `[]` would defeat the memo below).
const NO_THREADS: Thread[] = []
const projectActionClass =
  'hover:bg-sidebar-foreground/8 after:inset-x-0 transition-opacity group-hover/project-row:opacity-100 group-focus-within/project-row:opacity-100 data-[state=open]:opacity-100 md:pointer-fine:opacity-0'

const ProjectItem = memo(function ProjectItem({
  item,
  mode,
  isMobile,
  threads,
  isOpen,
  isActive,
  nameCollides,
  onOpenChange,
  onEdit,
  onDelete,
}: {
  item: ThreadFolder
  mode: ChatMode
  isMobile: boolean
  threads: Thread[]
  isOpen: boolean
  /** The project's own page is the one open. */
  isActive: boolean
  /** Another project's name starts the same way. */
  nameCollides: boolean
  onOpenChange: (projectId: string, open: boolean) => void
  onEdit: (project: ThreadFolder) => void
  onDelete: (project: ThreadFolder) => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  }
  // The project's latest chat, or the project itself when it has none newer.
  const lastActivity = threads.reduce(
    (latest, thread) => Math.max(latest, (thread.updated || 0) * 1000),
    item.updated_at || 0
  )
  const label = (
    <>
      <span className="sidebar-project-icon absolute inset-y-0 left-0 flex w-9 items-center justify-center">
        <FoldersIcon open={isOpen && threads.length > 0} selected={isActive} />
      </span>
      <span data-row-name className="min-w-0 flex-1 truncate">
        {item.name}
      </span>
      {nameCollides && lastActivity > 0 && <NavRowActivity at={lastActivity} />}
    </>
  )

  return (
    <div ref={setNodeRef} style={style} className={cn(isDragging && 'z-10')}>
      <Collapsible
        open={isOpen}
        onOpenChange={(open) => onOpenChange(item.id, open)}
        className="group/collapsible"
      >
        <SidebarMenuItem>
          <div className="sidebar-project-row group/project-row relative flex w-full items-center" data-project-active={isActive || undefined}>
            <button
              type="button"
              {...attributes}
              {...listeners}
              aria-label={t('common:projects.dragToReorder')}
              className="sidebar-project-grip absolute right-14 z-10 flex h-6 w-5 cursor-grab touch-none items-center justify-center text-muted-foreground transition-opacity md:pointer-fine:opacity-0 group-hover/project-row:opacity-100 group-focus-within/project-row:opacity-100 active:cursor-grabbing"
            >
              <ProjectDragHandle className="size-3.5" />
            </button>
            <NavRowTooltip
              name={item.name}
              lastActivity={lastActivity || undefined}
              always={nameCollides}
            >
              <SidebarMenuButton
                asChild
                isActive={isActive}
                // The same highlight as an open chat row (ThreadList).
                className="relative min-w-0 flex-1 data-[active=true]:bg-sidebar-foreground/15"
              >
                {threads.length > 0 ? (
                  <CollapsibleTrigger
                    aria-label={item.name}
                    // Keep the compact sidebar open to show the revealed chats.
                    onClick={(event) => event.stopPropagation()}
                  >
                    {label}
                  </CollapsibleTrigger>
                ) : (
                  <Link {...projectDestination(item.id, mode)}>{label}</Link>
                )}
              </SidebarMenuButton>
            </NavRowTooltip>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuAction
                  className={cn(projectActionClass, 'right-8')}
                >
                  <MoreHorizontal />
                  <span className="sr-only">{t('common:navigation.more')}</span>
                </SidebarMenuAction>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                className="w-48"
                side={isMobile ? 'bottom' : 'right'}
                align={isMobile ? 'end' : 'start'}
              >
                <DropdownMenuItem
                  onSelect={() => {
                    navigate(projectDestination(item.id, mode))
                  }}
                >
                  <FolderOpenIcon className="text-muted-foreground" />
                  <span>{t('common:projects.viewProject')}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onEdit(item)}>
                  <FolderEditIcon className="text-muted-foreground" />
                  <span>{t('common:projects.editProject')}</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => onDelete(item)}
                >
                  <Trash2 />
                  <span>{t('common:projects.deleteProject')}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <SidebarMenuAction
              type="button"
              className={cn(projectActionClass, '[&>svg]:size-3')}
              title={t(mode === 'agent' ? 'chat:pi.new' : 'common:newChat')}
              aria-label={t(mode === 'agent' ? 'chat:pi.new' : 'common:newChat')}
              onClick={() => navigate(startProjectChat(item.id, mode))}
            >
              <SquarePen className="text-muted-foreground" />
            </SidebarMenuAction>
          </div>
          {threads.length > 0 && (
            <CollapsibleContent forceMount inert={!isOpen}>
              {/* Radix suppresses transitions on its measurement node. */}
              <div className="sidebar-list-disclosure" data-open={isOpen || undefined}>
                <SidebarMenuSub className="gap-0.5">
                  <ThreadList threads={threads} subItem />
                </SidebarMenuSub>
              </div>
            </CollapsibleContent>
          )}
        </SidebarMenuItem>
      </Collapsible>
    </div>
  )
})

/**
 * "Projects": a collapsible group whose "+" is the way to start a project, so
 * the group shows even before the first one exists.
 */
export function NavProjects({
  onCreate,
  mode: sectionMode,
}: {
  onCreate: () => void
  mode?: ChatMode
}) {
  const mode = useChatMode((state) => sectionMode ?? state.mode)
  const { t } = useTranslation()
  const collapsed = useSidebarLists((state) => state.collapsed.projects)
  const listId = useId()
  const toggleGroup = useSidebarLists((state) => state.toggleGroup)
  const { isMobile } = useSidebar()
  const { folders, updateFolder, reorderFolders } = useThreadManagement()
  const threads = useThreads((state) => state.threads)
  const currentThreadId = useThreads((state) => state.currentThreadId)
  const { projectId: activeProjectId } = useParams({ strict: false })
  const projectExpanded = useLeftPanel((state) => state.projectExpanded)
  const setProjectExpanded = useLeftPanel((state) => state.setProjectExpanded)

  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [selectedProject, setSelectedProject] = useState<ThreadFolder | null>(
    null
  )

  const sortableProjectIds = useMemo(() => folders.map((f) => f.id), [folders])
  const collidingProjectIds = useMemo(
    () =>
      collidingRowIds(
        folders,
        (folder) => folder.id,
        (folder) => folder.name
      ),
    [folders]
  )

  const threadsByProject = useMemo(() => {
    const out: Record<string, Thread[]> = {}
    for (const thread of Object.values(threads)) {
      const projectId = thread.metadata?.project?.id
      if (
        projectId &&
        (thread.metadata?.kind === 'agent') === (mode === 'agent')
      ) {
        if (!out[projectId]) {
          out[projectId] = []
        }
        out[projectId].push(thread)
      }
    }
    return out
  }, [threads, mode])

  // Stable handlers keep the memoized rows from re-rendering on every parent
  // render (threads and selection change constantly).
  const handleEdit = useCallback((project: ThreadFolder) => {
    setSelectedProject(project)
    setEditDialogOpen(true)
  }, [])

  const handleDelete = useCallback((project: ThreadFolder) => {
    setSelectedProject(project)
    setDeleteDialogOpen(true)
  }, [])

  const handleOpenChange = useCallback(
    (projectId: string, expanded: boolean) => {
      setProjectExpanded(projectId, expanded)
    },
    [setProjectExpanded]
  )

  const handleSaveEdit = async (name: string, assistantId?: string) => {
    if (selectedProject) {
      await updateFolder(selectedProject.id, name, assistantId)
      setEditDialogOpen(false)
      setSelectedProject(null)
    }
  }

  const isProjectOpen = (projectId: string, projectThreads: Thread[]) => {
    if (projectId in projectExpanded) {
      return projectExpanded[projectId]
    }
    if (currentThreadId) {
      return projectThreads.some((thread) => thread.id === currentThreadId)
    }
    return false
  }

  const sensors = useSensors(
    useSensor(PointerSensor, {
      // Distance-based activation: drag starts as soon as the pointer moves
      // a few px from the grip. (Delay-based activation required holding still
      // first, so a natural grab-and-move was misread as a click.)
      activationConstraint: {
        distance: 4,
      },
    }),
    useSensor(KeyboardSensor)
  )

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (over && active.id !== over.id) {
      reorderFolders(String(active.id), String(over.id))
    }
  }

  return (
    <>
      <SidebarGroup className="group-data-[collapsible=icon]:hidden">
        {/* Folds only once there is a project to fold. */}
        <SidebarGroupLabel asChild>
          {folders.length > 0 ? (
            <button
              type="button"
              aria-expanded={!collapsed}
              aria-controls={listId}
              onClick={() => toggleGroup('projects')}
            >
              <ChevronRight
                size={12}
                className={cn(
                  'mr-1 motion-safe:transition-transform',
                  !collapsed && 'rotate-90'
                )}
              />
              {t('common:projects.title')}
            </button>
          ) : (
            <span>{t('common:projects.title')}</span>
          )}
        </SidebarGroupLabel>
        <SidebarGroupAction
          className="hover:bg-sidebar-foreground/8"
          aria-label={t('common:projects.new')}
          title={t('common:projects.new')}
          onClick={onCreate}
        >
          <Plus className="text-muted-foreground" />
        </SidebarGroupAction>
        <SidebarGroupContent
          id={listId}
          className="sidebar-list-disclosure"
          data-open={!collapsed || undefined}
          inert={collapsed}
        >
          <SidebarMenu>
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              modifiers={[restrictToVerticalAxis]}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={sortableProjectIds}
                strategy={verticalListSortingStrategy}
              >
                {folders.map((item) => {
                  const projectThreads = threadsByProject[item.id] ?? NO_THREADS
                  const open = isProjectOpen(item.id, projectThreads)
                  return (
                    <ProjectItem
                      key={item.id}
                      item={item}
                      mode={mode}
                      isMobile={isMobile}
                      threads={projectThreads}
                      isOpen={open}
                      isActive={item.id === activeProjectId}
                      nameCollides={collidingProjectIds.has(item.id)}
                      onOpenChange={handleOpenChange}
                      onEdit={handleEdit}
                      onDelete={handleDelete}
                    />
                  )
                })}
              </SortableContext>
            </DndContext>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>

      <AddProjectDialog
        open={editDialogOpen}
        onOpenChange={setEditDialogOpen}
        editingKey={selectedProject?.id ?? null}
        initialData={selectedProject ?? undefined}
        onSave={handleSaveEdit}
      />

      <DeleteProjectDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        projectId={selectedProject?.id}
        projectName={selectedProject?.name}
      />
    </>
  )
}
