import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  IconDots,
  IconEye,
  IconFile,
  IconFolder,
  IconFolderOpen,
  IconFolderPlus,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconTrash,
} from '@tabler/icons-react'
import { ChevronRight, PanelRight } from 'lucide-react'
import { toast } from 'sonner'
import {
  listAgentWorkspace,
  resolveAgentWorkspacePath,
} from '@/services/agent/tauri'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import type { AgentWorkspaceEntry } from '@/types/agent'
import type { AgentWorkspace, AgentWorkspaceRoot } from '@/hooks/useAgentMode'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

type AgentWorkspaceFilesProps = {
  threadId: string
  workspace: AgentWorkspace
  refreshKey: number
  isGenerating: boolean
  onClose?: () => void
  onAddExternal: () => void
  workspacePicker?: ReactNode
}

type DirectoryState = {
  entries?: AgentWorkspaceEntry[]
  loading?: boolean
  error?: string
}

type WorkspaceSectionProps = {
  title: string
  roots: AgentWorkspaceRoot[]
  expanded: Set<string>
  entryKey: (rootId: string, path: string) => string
  onToggle: (root: AgentWorkspaceRoot, path: string) => Promise<void>
  renderEntries: (
    root: AgentWorkspaceRoot,
    path: string,
    depth: number
  ) => ReactNode
  permissionLabels?: { canEdit: string; viewOnly: string }
  rootActions?: {
    disabled: boolean
    setPermission: (root: AgentWorkspaceRoot, canEdit: boolean) => void
    remove: (root: AgentWorkspaceRoot) => void
    canEditLabel: string
    viewOnlyLabel: string
    removeLabel: string
    menuLabel: string
  }
  action?: ReactNode
  children?: ReactNode
}

async function readDirectory(
  root: AgentWorkspaceRoot,
  path: string
): Promise<DirectoryState> {
  try {
    const entries = await listAgentWorkspace({
      rootId: root.rootId,
      rootPath: root.path,
      relativePath: path || undefined,
    })
    return { entries }
  } catch (error) {
    return { error: String(error) }
  }
}

function FileRowSkeleton({ depth }: { depth: number }) {
  return (
    <div
      aria-hidden="true"
      className="flex h-8 items-center gap-2 pr-2"
      style={{ paddingInlineStart: 26 + Math.min(depth, 5) * 19 }}
    >
      <Skeleton className="size-4 shrink-0 motion-reduce:animate-none" />
      <Skeleton className="h-3 w-24 max-w-full motion-reduce:animate-none" />
    </div>
  )
}

function WorkspaceSection({
  title,
  roots,
  expanded,
  entryKey,
  onToggle,
  renderEntries,
  permissionLabels,
  rootActions,
  action,
  children,
}: WorkspaceSectionProps) {
  const { t } = useTranslation('chat')
  return (
    <section className="mt-3">
      <div className="flex min-h-8 items-center justify-between gap-2 pl-2 text-xs font-medium text-muted-foreground">
        <h3>{title}</h3>
        {action}
      </div>
      {roots.length === 0 && children}
      {roots.map((root) => {
        const key = entryKey(root.rootId, '')
        const rootExpanded = expanded.has(key)
        return (
          <div key={root.rootId}>
            <div className="flex min-w-0 items-center">
              <button
                type="button"
                className="workspace-tree-row flex-1 font-medium"
                aria-label={t(
                  rootExpanded
                    ? 'agentWorkspace.collapseFolder'
                    : 'agentWorkspace.expandFolder',
                  { name: root.name }
                )}
                aria-description={
                  permissionLabels &&
                  (root.canEdit
                    ? permissionLabels.canEdit
                    : permissionLabels.viewOnly)
                }
                aria-expanded={rootExpanded}
                title={root.path}
                onClick={() => void onToggle(root, '')}
              >
                <ChevronRight className="workspace-tree-chevron" />
                {rootExpanded ? (
                  <IconFolderOpen className="size-4 shrink-0 text-sidebar-foreground/70" />
                ) : (
                  <IconFolder className="size-4 shrink-0 text-sidebar-foreground/70" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{root.name}</span>
                  {permissionLabels && (
                    <span className="block truncate text-[11px] font-normal text-muted-foreground">
                      {root.canEdit
                        ? permissionLabels.canEdit
                        : permissionLabels.viewOnly}
                    </span>
                  )}
                </span>
              </button>
              {rootActions && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="flex size-8 shrink-0 items-center justify-center rounded-md text-sidebar-foreground/60 outline-none ring-sidebar-ring hover:bg-sidebar-foreground/8 focus-visible:ring-2"
                      aria-label={rootActions.menuLabel}
                      title={rootActions.menuLabel}
                      disabled={rootActions.disabled}
                    >
                      <IconDots className="size-4" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      disabled={root.canEdit}
                      onSelect={() => rootActions.setPermission(root, true)}
                    >
                      <IconPencil />
                      {rootActions.canEditLabel}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={!root.canEdit}
                      onSelect={() => rootActions.setPermission(root, false)}
                    >
                      <IconEye />
                      {rootActions.viewOnlyLabel}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => rootActions.remove(root)}
                    >
                      <IconTrash />
                      {rootActions.removeLabel}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
            {rootExpanded && renderEntries(root, '', 1)}
          </div>
        )
      })}
    </section>
  )
}

export function AgentWorkspaceFiles({
  threadId,
  workspace,
  refreshKey,
  isGenerating,
  onClose,
  onAddExternal,
  workspacePicker,
}: AgentWorkspaceFilesProps) {
  const { t } = useTranslation('chat')
  const serviceHub = useServiceHub()
  const openFile = useWorkspacePreviewStore((state) => state.openFile)
  const activeFile = useWorkspacePreviewStore((state) =>
    state.tabs.find((tab) => tab.id === state.activeTabId)
  )
  const setExternalRootPermission = useAgentMode(
    (state) => state.setExternalRootPermission
  )
  const removeExternalRoot = useAgentMode((state) => state.removeExternalRoot)
  const [directories, setDirectories] = useState<
    Record<string, DirectoryState>
  >({})
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [isRefreshing, setIsRefreshing] = useState(false)
  const roots = useMemo(
    () =>
      [workspace.primaryRoot, ...workspace.externalRoots].filter(
        (root): root is AgentWorkspaceRoot => Boolean(root)
      ),
    [workspace.externalRoots, workspace.primaryRoot]
  )

  const entryKey = useCallback(
    (rootId: string, path: string) => `${rootId}:${path}`,
    []
  )

  const [refreshRevision, setRefreshRevision] = useState(0)
  const generation = useRef(0)
  const cache = useRef(directories)
  useEffect(() => {
    cache.current = directories
  }, [directories])

  // Commit the refreshed tree together so a fast parent and its slower
  // children do not render different generations of the listing.
  useEffect(() => {
    const version = ++generation.current
    const cached = cache.current
    const requests = roots.flatMap((root) => {
      const prefix = entryKey(root.rootId, '')
      const paths = Object.keys(cached)
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length))
      return Array.from(new Set(['', ...paths]), async (path) => {
        const key = entryKey(root.rootId, path)
        const result = await readDirectory(root, path)
        return { key, result, newRoot: path === '' && !cached[key] }
      })
    })
    void Promise.all(requests).then((results) => {
      if (version !== generation.current) return
      setDirectories((state) => ({
        ...state,
        ...Object.fromEntries(results.map(({ key, result }) => [key, result])),
      }))
      setExpanded((state) => {
        const next = new Set(state)
        for (const { key, result, newRoot } of results) {
          if (newRoot && result.entries?.length) next.add(key)
        }
        return next
      })
      setIsRefreshing(false)
    })
    return () => {
      generation.current++
    }
  }, [entryKey, roots, refreshKey, refreshRevision])

  // A restored tab can point inside a branch that has never been opened
  // in this mount. Load just its ancestors, leaving other branches lazy.
  const selectedRoot =
    activeFile?.kind === 'file'
      ? roots.find(
          (root) =>
            root.rootId === activeFile.rootId &&
            root.path === activeFile.rootPath
        )
      : undefined
  useEffect(() => {
    if (!selectedRoot || activeFile?.kind !== 'file') return
    const version = generation.current
    const paths = ['']
    for (const match of activeFile.relativePath.matchAll(/[\\/]/g)) {
      paths.push(activeFile.relativePath.slice(0, match.index))
    }
    const keys = paths.map((path) => entryKey(selectedRoot.rootId, path))
    setExpanded((current) => new Set([...current, ...keys]))
    for (const path of paths.slice(1)) {
      const key = entryKey(selectedRoot.rootId, path)
      if (cache.current[key]) continue
      void readDirectory(selectedRoot, path).then((result) => {
        if (generation.current === version)
          setDirectories((current) => ({ ...current, [key]: result }))
      })
    }
  }, [activeFile, selectedRoot, entryKey])

  const toggleDirectory = useCallback(
    async (root: AgentWorkspaceRoot, path: string) => {
      const key = entryKey(root.rootId, path)
      if (expanded.has(key)) {
        setExpanded((current) => {
          const next = new Set(current)
          next.delete(key)
          return next
        })
        return
      }

      const cached = directories[key]
      if (cached?.loading) return
      setExpanded((current) => new Set(current).add(key))
      if (!cached?.entries) {
        const version = generation.current
        setDirectories((state) => ({ ...state, [key]: { loading: true } }))
        const result = await readDirectory(root, path)
        if (version !== generation.current) return
        setDirectories((state) => ({ ...state, [key]: result }))
      }
    },
    [directories, entryKey, expanded]
  )

  const revealEntry = useCallback(
    async (root: AgentWorkspaceRoot, path: string) => {
      try {
        const absolutePath = await resolveAgentWorkspacePath({
          rootId: root.rootId,
          rootPath: root.path,
          relativePath: path,
        })
        await serviceHub.opener().revealItemInDir(absolutePath)
      } catch (error) {
        console.error('Failed to reveal Agent workspace entry:', error)
        toast.error('Could not show this item on disk.')
      }
    },
    [serviceHub]
  )

  const removeRoot = useCallback(
    (root: AgentWorkspaceRoot) => {
      const previewState = useWorkspacePreviewStore.getState()
      previewState.tabs
        .filter((tab) => tab.kind === 'file' && tab.rootId === root.rootId)
        .forEach((tab) => previewState.closeTab(tab.id))
      removeExternalRoot(threadId, root.rootId)
    },
    [removeExternalRoot, threadId]
  )

  const renderEntries = (
    root: AgentWorkspaceRoot,
    path: string,
    depth: number
  ): ReactNode => {
    const state = directories[entryKey(root.rootId, path)]
    if (!state || state.loading) return <FileRowSkeleton depth={depth} />
    if (state?.error) {
      return (
        <div
          className="py-2 pr-3 text-xs text-destructive"
          style={{ paddingInlineStart: 26 + Math.min(depth, 5) * 19 }}
          title={state.error}
        >
          {t('agentWorkspace.directoryUnavailable')}
        </div>
      )
    }
    if (state?.entries?.length === 0) return null

    return state?.entries?.map((entry) => {
      const isDirectory = entry.kind === 'directory'
      const isExpanded =
        isDirectory && expanded.has(entryKey(root.rootId, entry.path))
      return (
        <div key={entry.path}>
          {isRefreshing ? (
            <FileRowSkeleton depth={depth} />
          ) : (
            <button
              type="button"
              className={cn(
                'workspace-tree-row w-full',
                entry.kind === 'unknown' && 'text-sidebar-foreground/70'
              )}
              style={{ paddingInlineStart: 8 + Math.min(depth, 5) * 19 }}
              aria-expanded={isDirectory ? isExpanded : undefined}
              aria-current={
                activeFile?.kind === 'file' &&
                activeFile.rootId === root.rootId &&
                activeFile.relativePath === entry.path
                  ? 'true'
                  : undefined
              }
              onClick={(event) => {
                if (event.detail > 1) return
                if (isDirectory) void toggleDirectory(root, entry.path)
                else if (entry.kind === 'file')
                  openFile({
                    rootId: root.rootId,
                    rootPath: root.path,
                    relativePath: entry.path,
                  })
              }}
              onDoubleClick={() => void revealEntry(root, entry.path)}
              title={entry.path}
            >
              {isDirectory ? (
                <ChevronRight className="workspace-tree-chevron" />
              ) : (
                <span className="workspace-tree-chevron" aria-hidden />
              )}
              {isDirectory ? (
                isExpanded ? (
                  <IconFolderOpen className="size-4 shrink-0 text-sidebar-foreground/70" />
                ) : (
                  <IconFolder className="size-4 shrink-0 text-sidebar-foreground/70" />
                )
              ) : (
                <IconFile className="size-4 shrink-0 text-sidebar-foreground/70" />
              )}
              <span className="truncate">{entry.name}</span>
            </button>
          )}
          {isExpanded && renderEntries(root, entry.path, depth + 1)}
        </div>
      )
    })
  }

  return (
    <div className="h-full p-2 pl-0">
      <aside className="agent-files-pane flex h-full min-w-0 flex-col overflow-hidden rounded-[18px] border border-foreground/10 bg-[#fafafa] text-foreground shadow-sm dark:bg-[#29292d]">
        <header className="flex min-h-8 shrink-0 items-center gap-1 px-2 pt-2">
          <h2 className="min-w-0 flex-1 wrap-anywhere pl-2 text-sm font-semibold">
            {t('agentWorkspace.projectFiles')}
          </h2>
          {roots.length > 0 && (
            <button
              type="button"
              className={cn(
                'flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-sidebar-foreground/70 outline-none ring-sidebar-ring transition-colors hover:bg-sidebar-foreground/8 hover:text-sidebar-foreground focus-visible:ring-2 disabled:cursor-default disabled:opacity-50',
                IS_WINDOWS && 'order-2'
              )}
              aria-label={t('common:refresh')}
              title={t('common:refresh')}
              disabled={isRefreshing}
              onClick={() => {
                setIsRefreshing(true)
                setRefreshRevision((revision) => revision + 1)
              }}
            >
              <IconRefresh
                className={cn(
                  'size-4',
                  isRefreshing && 'motion-safe:animate-spin'
                )}
              />
            </button>
          )}

          {onClose && (
            <button
              type="button"
              className={cn(
                'flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-sidebar-foreground/70 outline-none ring-sidebar-ring transition-colors hover:bg-sidebar-foreground/8 hover:text-sidebar-foreground focus-visible:ring-2',
                IS_WINDOWS && 'order-1'
              )}
              aria-label={t('agentWorkspace.closeFiles')}
              title={t('agentWorkspace.closeFiles')}
              onClick={onClose}
            >
              <PanelRight className="size-4" />
            </button>
          )}
        </header>
        <div
          className="min-h-0 flex-1 overflow-auto overscroll-contain px-2 pb-2"
          aria-busy={isRefreshing}
        >
          {(workspace.primaryRoot || workspacePicker) && (
            <WorkspaceSection
              title={t('agentWorkspace.workingDirectory')}
              roots={workspace.primaryRoot ? [workspace.primaryRoot] : []}
              expanded={expanded}
              entryKey={entryKey}
              onToggle={toggleDirectory}
              renderEntries={renderEntries}
              action={workspace.primaryRoot ? workspacePicker : undefined}
            >
              <div className="px-2 pt-1">{workspacePicker}</div>
            </WorkspaceSection>
          )}
          <WorkspaceSection
            title={t('agentWorkspace.external')}
            roots={workspace.externalRoots}
            expanded={expanded}
            entryKey={entryKey}
            onToggle={toggleDirectory}
            renderEntries={renderEntries}
            permissionLabels={{
              canEdit: t('agentWorkspace.canEdit'),
              viewOnly: t('agentWorkspace.viewOnly'),
            }}
            rootActions={{
              disabled: isGenerating,
              setPermission: (root, canEdit) =>
                setExternalRootPermission(threadId, root.rootId, canEdit),
              remove: removeRoot,
              canEditLabel: t('agentWorkspace.allowEditing'),
              viewOnlyLabel: t('agentWorkspace.makeViewOnly'),
              removeLabel: t('agentWorkspace.removeFolder'),
              menuLabel: t('agentWorkspace.folderOptions'),
            }}
            action={
              workspace.externalRoots.length > 0 && (
                <button
                  type="button"
                  className="flex size-8 items-center justify-center rounded-full text-sidebar-foreground/70 outline-none hover:bg-sidebar-foreground/8 focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={onAddExternal}
                  aria-label={t('agentWorkspace.addFolder')}
                  title={t('agentWorkspace.addFolder')}
                >
                  <IconPlus className="size-4" />
                </button>
              )
            }
          >
            <div className="px-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-auto min-h-8 max-w-full whitespace-normal text-start"
                onClick={onAddExternal}
              >
                <IconFolderPlus className="size-4" aria-hidden />
                {t('agentWorkspace.addFolder')}
              </Button>
            </div>
          </WorkspaceSection>
        </div>
      </aside>
    </div>
  )
}
