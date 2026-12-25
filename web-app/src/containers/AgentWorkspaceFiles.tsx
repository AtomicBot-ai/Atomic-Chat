import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  IconDots,
  IconEye,
  IconFileText,
  IconFolder,
  IconFolderPlus,
  IconPencil,
  IconPhoto,
  IconRefresh,
  IconTrash,
} from '@/components/icons/tabler'
import { ChevronRight, X } from '@/components/icons/lucide'
import { toast } from 'sonner'
import {
  listAgentWorkspace,
  resolveAgentWorkspacePath,
} from '@/services/agent/tauri'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useWorkspacePathHint } from './useWorkspacePathHint'
import { WorkspaceFilename } from './WorkspacePath'
import { chooseTaskWorkspace } from '@/lib/agent-workspace-actions'
import type { ChatResource } from '@/lib/chat-results'
import {
  sameAttachment,
  type WorkspaceAttachmentTab,
  workspaceRootKey,
  useWorkspacePreviewStore,
} from '@/stores/workspace-preview-store'
import type { AgentWorkspaceEntry } from '@/types/agent'
import type { AgentWorkspace, AgentWorkspaceRoot } from '@/hooks/useAgentMode'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { workspacePath, workspacePathKey } from '@/lib/agent-path'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

type AgentWorkspaceFilesProps = {
  threadId: string
  inputs?: ChatResource[]
  workspace: AgentWorkspace
  refreshKey: number
  isGenerating: boolean
  onClose?: () => void
  onAddExternal: () => void
  workspacePicker?: ReactNode
  recovery?: ReactNode
}

type DirectoryState = {
  path: string
  entries?: AgentWorkspaceEntry[]
  loading?: boolean
  error?: string
}

type WorkspaceSectionProps = {
  title: string
  roots: AgentWorkspaceRoot[]
  expanded: Set<string>
  onToggle: (root: AgentWorkspaceRoot, path: string) => Promise<void>
  renderEntries: (
    root: AgentWorkspaceRoot,
    path: string,
    depth: number
  ) => ReactNode
  accessLabel: (root: AgentWorkspaceRoot) => string
  rootActions?: {
    disabled: boolean
    setPermission: (root: AgentWorkspaceRoot, canEdit: boolean) => void
    remove: (root: AgentWorkspaceRoot) => void
    canEditLabel: string
    viewOnlyLabel: string
    removeLabel: string
    menuLabel: string
  }
  children?: ReactNode
}

function entryKey(root: AgentWorkspaceRoot, path: string) {
  return workspaceRootKey(root) + ':' + workspacePathKey(root.path, path)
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
    return { path, entries }
  } catch (error) {
    return { path, error: String(error) }
  }
}

function scrollToSelection(row: HTMLButtonElement | null) {
  row?.scrollIntoView?.({ block: 'nearest' })
}

function treeIndent(depth: number) {
  return `min(${8 + Math.min(depth - 1, 5) * 16}px, 43%)`
}

function FileRowSkeleton({ depth }: { depth: number }) {
  return (
    <div
      aria-hidden="true"
      data-file-skeleton
      className="flex h-8 items-center gap-2 pr-2"
      style={{ paddingInlineStart: treeIndent(depth) }}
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
  onToggle,
  renderEntries,
  accessLabel,
  rootActions,
  children,
}: WorkspaceSectionProps) {
  const { t } = useTranslation('chat')
  const primary = !rootActions && roots.length > 0
  return (
    <section className={primary ? undefined : 'mt-3'}>
      <h3
        className={
          primary
            ? 'sr-only'
            : 'px-2 py-1 text-xs font-medium text-muted-foreground'
        }
      >
        {title}
      </h3>
      {children}
      {roots.map((root) => {
        const key = entryKey(root, '')
        const rootExpanded = expanded.has(key)
        const access = accessLabel(root)
        return (
          <div key={key}>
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
                aria-description={access}
                aria-expanded={rootExpanded}
                data-workspace-path
                title={root.path}
                onClick={() => void onToggle(root, '')}
              >
                {!primary && (
                  <ChevronRight className="workspace-tree-chevron" />
                )}
                <IconFolder className="size-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{root.name}</span>
                {primary && <ChevronRight className="workspace-tree-chevron" />}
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
            <p className="px-2 py-1.5 text-xs wrap-anywhere text-muted-foreground">
              {access}
            </p>
            {rootExpanded && renderEntries(root, '', 1)}
          </div>
        )
      })}
    </section>
  )
}

// Attachments are snapshots sent with a prompt. Never turn a source path
// into a workspace root or pass native file handles to the preview.
function attachmentTabs(inputs: ChatResource[], imageLabel: string) {
  const tabs: WorkspaceAttachmentTab[] = []
  for (const { id, name, inlineContent, url, mimeType } of inputs) {
    const key = `attachment:${id}`
    let tab: WorkspaceAttachmentTab
    if (inlineContent !== undefined) {
      tab = { kind: 'attachment', id: key, name, inlineContent }
    } else if (
      url &&
      /^(data:image\/|blob:)/i.test(url) &&
      mimeType?.startsWith('image/')
    ) {
      tab = {
        kind: 'attachment',
        id: key,
        name: name || imageLabel,
        url,
        mimeType,
      }
    } else continue
    if (!tabs.some((item) => sameAttachment(item, tab))) tabs.push(tab)
  }
  return tabs
}

export function AgentWorkspaceFiles({
  threadId,
  inputs,
  workspace,
  refreshKey,
  isGenerating,
  onClose,
  onAddExternal,
  workspacePicker,
  recovery,
}: AgentWorkspaceFilesProps) {
  const { t } = useTranslation('chat')
  const serviceHub = useServiceHub()
  const { events, hint } = useWorkspacePathHint()
  const planning = useAgentMode((state) => Boolean(state.planModes[threadId]))
  const chooseAgain =
    recovery ??
    (workspacePicker && (
      <Button
        variant="link"
        size="sm"
        disabled={isGenerating}
        onClick={() =>
          void chooseTaskWorkspace(serviceHub, threadId).catch(() =>
            toast.error(t('agentWorkspace.folderUnavailable'))
          )
        }
      >
        {t('agentWorkspace.choose')}
      </Button>
    ))
  const openFile = useWorkspacePreviewStore((state) => state.openFile)
  const attachments = useMemo(
    () => attachmentTabs(inputs ?? [], t('attachmentPreview.image')),
    [inputs, t]
  )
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
    const choices = useWorkspacePreviewStore.getState().folders
    const requests = roots.flatMap((root) => {
      const prefix = entryKey(root, '')
      const paths = Object.keys(cached)
        .filter((key) => key.startsWith(prefix))
        .map((key) => cached[key].path)
      const remembered = choices[workspaceRootKey(root)] ?? {}
      const restored = Object.keys(remembered).filter(
        (path) => remembered[path]
      )
      return Array.from(new Set(['', ...paths, ...restored]), async (path) => {
        const key = entryKey(root, path)
        const result = await readDirectory(root, path)
        return {
          key,
          result,
          expand: !cached[key] && (remembered[path] ?? !path),
        }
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
        for (const { key, expand } of results) {
          if (expand) next.add(key)
        }
        return next
      })
      setIsRefreshing(false)
    })
    return () => {
      generation.current = version + 1
    }
  }, [roots, refreshKey, refreshRevision])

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
    const choices =
      useWorkspacePreviewStore.getState().folders[
        workspaceRootKey(selectedRoot)
      ]
    const keys = paths.map((path) => entryKey(selectedRoot, path))
    setExpanded((current) => new Set([...current, ...keys]))
    for (const path of paths.slice(1)) {
      const key = entryKey(selectedRoot, path)
      if (cache.current[key] || choices?.[path]) continue
      void readDirectory(selectedRoot, path).then((result) => {
        if (generation.current === version)
          setDirectories((current) => ({ ...current, [key]: result }))
      })
    }
  }, [activeFile, selectedRoot])

  const toggleDirectory = useCallback(
    async (root: AgentWorkspaceRoot, path: string) => {
      const key = entryKey(root, path)
      const cached = directories[key]
      if (!expanded.has(key) && cached?.loading) return
      useWorkspacePreviewStore
        .getState()
        .rememberFolder(workspaceRootKey(root), path, !expanded.has(key))
      if (expanded.has(key)) {
        setExpanded((current) => {
          const next = new Set(current)
          next.delete(key)
          return next
        })
        return
      }

      setExpanded((current) => new Set(current).add(key))
      if (!cached?.entries) {
        const version = generation.current
        setDirectories((state) => ({
          ...state,
          [key]: { path, loading: true },
        }))
        const result = await readDirectory(root, path)
        if (version !== generation.current) return
        setDirectories((state) => ({ ...state, [key]: result }))
      }
    },
    [directories, expanded]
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

  const accessLabel = (root: AgentWorkspaceRoot) => {
    if (directories[entryKey(root, '')]?.error)
      return t('agentWorkspace.unavailable')
    const editable = root.canEdit && !planning
    if (root === workspace.primaryRoot) {
      return t(
        editable ? 'agentWorkspace.readWrite' : 'agentWorkspace.readOnly'
      )
    }
    return t(editable ? 'agentWorkspace.canEdit' : 'agentWorkspace.viewOnly')
  }

  const renderEntries = (
    root: AgentWorkspaceRoot,
    path: string,
    depth: number
  ): ReactNode => {
    const state = directories[entryKey(root, path)]
    if (!state || state.loading) return <FileRowSkeleton depth={depth} />
    if (state?.error) {
      return (
        <div
          role="status"
          className="py-2 pr-3 text-xs text-destructive wrap-anywhere"
          style={{ paddingInlineStart: treeIndent(depth) }}
          title={state.error}
        >
          {t('agentWorkspace.directoryUnavailable')}
          {!path && (
            <div className="text-foreground">
              {root === workspace.primaryRoot ? (
                chooseAgain
              ) : (
                <Button
                  variant="link"
                  size="sm"
                  disabled={isGenerating}
                  onClick={onAddExternal}
                >
                  {t('agentWorkspace.choose')}
                </Button>
              )}
            </div>
          )}
        </div>
      )
    }
    if (state.entries?.length === 0)
      return (
        <p className="py-1 ps-8 text-xs text-muted-foreground">
          {t('agentWorkspace.emptyFolder')}
        </p>
      )

    return state?.entries?.map((entry) => {
      const selected =
        activeFile?.kind === 'file' &&
        activeFile.rootId === root.rootId &&
        activeFile.rootPath === root.path &&
        workspacePathKey(root.path, activeFile.relativePath) ===
          workspacePathKey(root.path, entry.path)
      const isDirectory = entry.kind === 'directory'
      const isExpanded = isDirectory && expanded.has(entryKey(root, entry.path))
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
              style={{
                paddingInlineStart: treeIndent(depth),
              }}
              aria-label={entry.name}
              aria-expanded={isDirectory ? isExpanded : undefined}
              ref={selected ? scrollToSelection : undefined}
              aria-current={selected || undefined}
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
              data-workspace-path
              title={workspacePath(root.path, entry.path)}
            >
              {isDirectory ? (
                <>
                  <ChevronRight className="workspace-tree-chevron" />
                  <IconFolder className="size-4 shrink-0" />
                </>
              ) : (
                <IconFileText className="size-4 shrink-0 text-muted-foreground" />
              )}
              <WorkspaceFilename name={entry.name} middleEllipsis />
            </button>
          )}
          {isExpanded && renderEntries(root, entry.path, depth + 1)}
        </div>
      )
    })
  }

  return (
    <div className="workspace-file-frame">
      <aside
        {...events}
        aria-label={t('agentWorkspace.projectFiles')}
        className="agent-files-pane flex h-full min-w-0 flex-col overflow-hidden text-foreground"
      >
        <header className="flex min-h-12 shrink-0 items-center gap-1 p-2">
          <h2 className="min-w-0 flex-1 wrap-anywhere pl-1 text-sm font-medium">
            {t('agentWorkspace.projectFiles')}
          </h2>
          {onClose && (
            <button
              type="button"
              data-close-files
              className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none ring-sidebar-ring transition-colors hover:bg-sidebar-foreground/8 focus-visible:ring-2"
              aria-label={t('agentWorkspace.closeFiles')}
              title={t('agentWorkspace.closeFiles')}
              onClick={onClose}
            >
              <X className="size-3.5" />
            </button>
          )}
        </header>
        {hint}
        <div
          className="min-h-0 flex-1 overflow-auto overscroll-contain px-2 pb-2"
          aria-busy={isRefreshing}
        >
          {(workspace.primaryRoot || workspacePicker || recovery) && (
            <WorkspaceSection
              title={t('agentWorkspace.workingDirectory')}
              roots={workspace.primaryRoot ? [workspace.primaryRoot] : []}
              expanded={expanded}
              onToggle={toggleDirectory}
              renderEntries={renderEntries}
              accessLabel={accessLabel}
            >
              {!workspace.primaryRoot && (
                <div className="px-2 pt-1">{workspacePicker ?? recovery}</div>
              )}
            </WorkspaceSection>
          )}
          {(attachments.length > 0 ||
            workspace.externalRoots.length > 0 ||
            !workspace.primaryRoot) && (
            <WorkspaceSection
              title={t('agentWorkspace.external')}
              roots={workspace.externalRoots}
              expanded={expanded}
              onToggle={toggleDirectory}
              renderEntries={renderEntries}
              accessLabel={accessLabel}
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
            >
              {attachments.map((tab) => {
                const selected =
                  activeFile?.kind === 'attachment' &&
                  sameAttachment(activeFile, tab)
                const Icon = tab.url ? IconPhoto : IconFileText
                return (
                  <button
                    key={tab.id}
                    type="button"
                    className="workspace-tree-row w-full"
                    title={tab.name}
                    aria-label={tab.name}
                    aria-description={t('pi.attached')}
                    aria-current={selected || undefined}
                    ref={selected ? scrollToSelection : undefined}
                    onClick={() => {
                      const preview = useWorkspacePreviewStore.getState()
                      if (preview.threadId === threadId)
                        preview.openAttachment(tab)
                    }}
                  >
                    <Icon
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <WorkspaceFilename name={tab.name} middleEllipsis />
                  </button>
                )
              })}
              {roots.length === 0 && (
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
              )}
            </WorkspaceSection>
          )}
        </div>
        {roots.length > 0 && (
          <footer className="flex shrink-0 items-center gap-1 p-2 text-muted-foreground">
            {workspace.primaryRoot && workspacePicker}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="ms-auto"
              onClick={onAddExternal}
              aria-label={t('agentWorkspace.addFolder')}
              title={t('agentWorkspace.addFolder')}
            >
              <IconFolderPlus className="size-4" aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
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
            </Button>
          </footer>
        )}
      </aside>
    </div>
  )
}
