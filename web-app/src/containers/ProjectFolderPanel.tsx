import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
  ChevronRight,
  File,
  Folder,
  FolderPlus,
  PanelRight,
  RefreshCw,
} from '@/components/icons/lucide'
import { Button } from '@/components/ui/button'
import { useAgentMode, type AgentWorkspaceRoot } from '@/hooks/useAgentMode'
import { getServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { projectBrowserKey } from '@/lib/pi/navigation'
import {
  listAgentWorkspace,
  resolveAgentWorkspaceRoot,
} from '@/services/agent/tauri'
import { workspacePath } from '@/lib/agent-path'
import { useWorkspacePathHint } from './useWorkspacePathHint'
import { WorkspaceFilename } from './WorkspacePath'
import {
  workspaceRootKey,
  useWorkspacePreviewStore,
} from '@/stores/workspace-preview-store'
import type { AgentWorkspaceEntry } from '@/types/agent'
import './ProjectFolderPanel.css'

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
})

function Directory({
  root,
  path = '',
  name = root.name,
  depth = 0,
  selected,
  recovery,
}: {
  root: AgentWorkspaceRoot
  path?: string
  name?: string
  depth?: number
  selected?: string
  recovery?: ReactNode
}) {
  const { t } = useTranslation('chat')
  const containsSelection =
    selected?.startsWith(path + '/') || selected?.startsWith(path + '\\')
  const rootKey = workspaceRootKey(root)
  const [expanded, setExpanded] = useState(
    () =>
      useWorkspacePreviewStore.getState().folders[rootKey]?.[path] ??
      (!path || Boolean(containsSelection))
  )
  useEffect(() => {
    if (selected && (!path || containsSelection)) setExpanded(true)
  }, [selected, path, containsSelection])
  const [entries, setEntries] = useState<AgentWorkspaceEntry[] | null>()
  const openFile = useWorkspacePreviewStore((state) => state.openFile)
  // Load each branch on first expansion. Replacing the root unmounts the
  // whole subtree, including any requests still in flight.
  useEffect(() => {
    if (!expanded || entries !== undefined) return
    let current = true
    void listAgentWorkspace({
      rootId: root.rootId,
      rootPath: root.path,
      relativePath: path || undefined,
    })
      .then((items) => {
        if (!current) return
        setEntries(
          [...items].sort(
            (a, b) =>
              Number(b.kind === 'directory') - Number(a.kind === 'directory') ||
              collator.compare(a.name, b.name)
          )
        )
      })
      .catch(() => {
        if (current) setEntries(null)
      })
    return () => {
      current = false
    }
  }, [root, path, expanded, entries])

  return (
    <div className="project-folder-entry">
      <button
        type="button"
        className="workspace-tree-row w-full"
        aria-expanded={expanded}
        data-workspace-path
        title={workspacePath(root.path, path)}
        style={{ paddingInlineStart: indent(depth) }}
        onClick={() => {
          if (entries === null) setEntries(undefined)
          useWorkspacePreviewStore
            .getState()
            .rememberFolder(rootKey, path, !expanded)
          setExpanded(!expanded)
        }}
      >
        <ChevronRight className="workspace-tree-chevron" aria-hidden />
        <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">{name}</span>
      </button>
      {!path && (
        <p className="px-2 pb-1 ps-12 text-xs text-muted-foreground wrap-anywhere">
          {t('agentWorkspace.private')}
        </p>
      )}
      <div
        className="project-folder-branch"
        data-root-branch={!path || undefined}
        data-expanded={expanded || undefined}
        inert={!expanded}
      >
        <div className="min-h-0 overflow-hidden">
          {expanded && !entries?.length && (
            <p
              role="status"
              className="px-2 py-1 text-xs text-muted-foreground wrap-anywhere"
            >
              {entries === null
                ? t('agentWorkspace.directoryUnavailable')
                : entries
                  ? t('agentWorkspace.emptyFolder')
                  : t('common:loading')}
            </p>
          )}
          {expanded && entries === null && recovery}
          {entries?.map((entry) =>
            entry.kind === 'directory' ? (
              <Directory
                key={entry.path}
                root={root}
                path={entry.path}
                name={entry.name}
                depth={depth + 1}
                selected={selected}
              />
            ) : (
              <button
                type="button"
                key={entry.path}
                data-workspace-path
                title={workspacePath(root.path, entry.path)}
                className="workspace-tree-row w-full disabled:opacity-50"
                style={{ paddingInlineStart: indent(depth + 1) }}
                disabled={entry.kind !== 'file'}
                aria-current={selected === entry.path || undefined}
                onClick={() =>
                  openFile({
                    rootId: root.rootId,
                    rootPath: root.path,
                    relativePath: entry.path,
                  })
                }
              >
                <span className="workspace-tree-chevron" aria-hidden />
                <File
                  className="size-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <WorkspaceFilename name={entry.name} />
              </button>
            )
          )}
        </div>
      </div>
    </div>
  )
}

function indent(depth: number) {
  return `min(${8 + depth * 20}px, 50%)`
}

export function ProjectFolderPanel({
  projectId,
  tools,
  onClose,
}: {
  projectId: string
  tools?: ReactNode
  onClose?: () => void
}) {
  const { t } = useTranslation('chat')
  const { events, hint } = useWorkspacePathHint()
  const key = projectBrowserKey(projectId)
  const root = useAgentMode((state) => state.workspaces[key]?.primaryRoot)
  const selected = useWorkspacePreviewStore((state) => {
    const active = state.tabs.find((tab) => tab.id === state.activeTabId)
    return active?.kind === 'file' &&
      active.rootId === root?.rootId &&
      active.rootPath === root.path
      ? active.relativePath
      : undefined
  })
  const [revision, setRevision] = useState(0)
  const [choosing, setChoosing] = useState(false)
  const [error, setError] = useState(false)
  const pickerLabel = t(
    root
      ? 'agentWorkspace.changeLocalFolder'
      : 'agentWorkspace.chooseLocalFolder'
  )
  const PickerIcon = root ? Folder : FolderPlus
  // A native picker may finish after navigation or project deletion.
  const active = useRef(false)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])

  const choose = async () => {
    setChoosing(true)
    setError(false)
    try {
      const path = await getServiceHub()
        .dialog()
        .open({ directory: true, multiple: false })
      if (!active.current || typeof path !== 'string') return
      const next = await resolveAgentWorkspaceRoot(path)
      if (!active.current) return
      if (root && (root.rootId !== next.rootId || root.path !== next.path)) {
        const preview = useWorkspacePreviewStore.getState()
        for (const tab of preview.tabs) {
          if (tab.kind === 'file' && tab.rootId === root.rootId)
            preview.closeTab(tab.id)
        }
      }
      useAgentMode.getState().setPrimaryRoot(key, { ...next, canEdit: false })
      setRevision((value) => value + 1)
    } catch {
      if (active.current) setError(true)
    } finally {
      if (active.current) setChoosing(false)
    }
  }
  return (
    <aside
      {...events}
      className="project-folder-panel flex h-full min-w-0 flex-col overflow-hidden"
      aria-label={t('agentWorkspace.projectFiles')}
    >
      <header className="flex min-h-12 shrink-0 items-center gap-1 px-3">
        <h2 className="min-w-0 flex-1 truncate ps-1 text-sm font-medium">
          {t('agentWorkspace.projectFiles')}
        </h2>
        {root && (
          <Button
            variant="ghost"
            size="icon-xs"
            title={t('common:refresh')}
            aria-label={t('common:refresh')}
            onClick={() => setRevision((value) => value + 1)}
          >
            <RefreshCw className="size-4" />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          title={pickerLabel}
          aria-label={pickerLabel}
          onClick={choose}
          disabled={choosing}
        >
          <PickerIcon className="size-4" />
        </Button>
        {tools}
        {onClose && (
          <Button
            variant="ghost"
            size="icon-xs"
            title={t('agentWorkspace.closeFiles')}
            aria-label={t('agentWorkspace.closeFiles')}
            onClick={onClose}
          >
            <PanelRight className="size-4" />
          </Button>
        )}
      </header>
      {hint}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
        {error && (
          <p role="alert" className="p-2 text-sm text-muted-foreground">
            {t('agentWorkspace.folderUnavailable')}
          </p>
        )}
        {root ? (
          <Directory
            key={workspaceRootKey(root) + ':' + revision}
            recovery={
              <Button
                variant="link"
                size="sm"
                onClick={choose}
                disabled={choosing}
              >
                {t('agentWorkspace.choose')}
              </Button>
            }
            root={root}
            selected={selected}
          />
        ) : (
          <p className="p-2 text-sm text-muted-foreground">
            {t('agentWorkspace.browseLocalFiles')}
          </p>
        )}
      </div>
    </aside>
  )
}
