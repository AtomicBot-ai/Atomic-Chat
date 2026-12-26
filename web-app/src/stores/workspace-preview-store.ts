import { create } from 'zustand'
import { agentPathBasename, workspacePathKey } from '@/lib/agent-path'

export type WorkspaceFilePreviewTab = {
  id: string
  kind: 'file'
  rootId: string
  rootPath: string
  relativePath: string
  name: string
}

export type WorkspaceArtifactPreviewTab = {
  id: 'artifact'
  kind: 'artifact'
  name: string
}

export type WorkspacePlanPreviewTab = {
  id: string
  kind: 'plan'
  name: string
  markdown: string
}

export type WorkspaceAttachmentTab = {
  id: string
  kind: 'attachment'
  name: string
  inlineContent?: string
  url?: string
  mimeType?: string
}

// The pending prompt, saved message and Files can have different IDs for
// the same snapshot. A later upload with changed contents is a new version.
export function sameAttachment(
  a: WorkspaceAttachmentTab,
  b: WorkspaceAttachmentTab
) {
  return (
    a.name === b.name && a.inlineContent === b.inlineContent && a.url === b.url
  )
}

export type WorkspacePreviewTab =
  | WorkspaceAttachmentTab
  | WorkspacePlanPreviewTab
  | WorkspaceFilePreviewTab
  | WorkspaceArtifactPreviewTab

// Only remember disclosure choices, never directory listings or file contents.
type FolderChoices = Record<string, Record<string, boolean>>

export function workspaceRootKey(root: { rootId: string; path: string }) {
  return JSON.stringify([root.rootId, root.path])
}

type WorkspaceView = {
  folders: FolderChoices
  preview: 'front' | 'behind' | 'hidden'

  tabs: WorkspacePreviewTab[]
  activeTabId: string | null
  panel: 'files' | 'results' | null
  selectedResultId?: string
}

const emptyView: WorkspaceView = {
  folders: {},
  preview: 'front',
  tabs: [],
  activeTabId: null,
  panel: null,
  selectedResultId: undefined,
}

// Session only. File tabs keep references and reopen through the scoped reader.
const views = new Map<string, WorkspaceView>()

type WorkspacePreviewState = WorkspaceView & {
  threadId: string | null
  validRoots: ReadonlySet<string>
  enter: (
    threadId: string,
    roots: ({ rootId: string; path: string } | undefined)[]
  ) => void
  leave: (threadId: string) => void
  forget: (threadId: string) => void
  clearViews: () => void
  setPanel: (panel: WorkspaceView['panel'], keepPreview?: boolean) => void
  setPreviewVisible: (visible: boolean) => void
  rememberFolder: (root: string, path: string, expanded: boolean) => void
  selectResult: (id: string) => void
  openFile: (file: {
    rootId: string
    rootPath: string
    relativePath: string
  }) => void
  openAttachment: (tab: WorkspaceAttachmentTab) => void
  openPlan: (tab: WorkspacePlanPreviewTab) => void
  openArtifact: (name?: string) => void
  selectTab: (id: string) => void
  closeTab: (id: string) => void
  removeArtifact: () => void
  reset: () => void
}

function fileTabId(rootId: string, relativePath: string): string {
  return `file:${rootId}:${relativePath}`
}

function fileName(path: string): string {
  return agentPathBasename(path)
}

function withoutTab(
  tabs: WorkspacePreviewTab[],
  id: string,
  activeTabId: string | null
): Pick<WorkspacePreviewState, 'tabs' | 'activeTabId'> {
  const index = tabs.findIndex((tab) => tab.id === id)
  if (index < 0) {
    return { tabs, activeTabId }
  }

  const nextTabs = tabs.filter((tab) => tab.id !== id)
  if (activeTabId !== id) {
    return { tabs: nextTabs, activeTabId }
  }

  const nextActive = nextTabs[Math.min(index, nextTabs.length - 1)]
  return {
    tabs: nextTabs,
    activeTabId: nextActive?.id ?? null,
  }
}

export const useWorkspacePreviewStore = create<WorkspacePreviewState>()(
  (set, get) => ({
    ...emptyView,
    threadId: null,
    validRoots: new Set<string>(),
    enter: (threadId, roots) => {
      const current = get()
      const active = current.threadId === threadId
      const view = active ? current : (views.get(threadId) ?? emptyView)
      const validRoots = new Set(
        roots.flatMap((root) => (root ? [workspaceRootKey(root)] : []))
      )
      if (
        active &&
        validRoots.size === current.validRoots.size &&
        [...validRoots].every((key) => current.validRoots.has(key))
      )
        return
      const tabs = view.tabs.filter(
        (tab) =>
          tab.kind !== 'file' ||
          validRoots.has(
            workspaceRootKey({ rootId: tab.rootId, path: tab.rootPath })
          )
      )
      const folders = Object.fromEntries(
        Object.entries(view.folders).filter(([root]) => validRoots.has(root))
      )
      views.delete(threadId)
      const activeTabId = tabs.some((tab) => tab.id === view.activeTabId)
        ? view.activeTabId
        : (tabs.at(-1)?.id ?? null)
      set({
        threadId,
        validRoots,
        tabs,
        activeTabId,
        preview: view.preview,
        folders,
        panel: view.panel,
        selectedResultId: view.selectedResultId,
      })
    },
    leave: (threadId) => {
      const current = get()
      if (current.threadId !== threadId) return
      const { panel, selectedResultId, preview, folders } = current
      // The live HTML viewer belongs to the mounted conversation.
      const { tabs, activeTabId } = withoutTab(
        current.tabs,
        'artifact',
        current.activeTabId
      )
      if (
        panel ||
        tabs.length ||
        selectedResultId ||
        Object.keys(folders).length
      ) {
        views.set(threadId, {
          panel,
          tabs,
          activeTabId,
          selectedResultId,
          preview,
          folders,
        })
      }
      set({ ...emptyView, threadId: null, validRoots: new Set<string>() })
    },
    forget: (threadId) => {
      views.delete(threadId)
      if (get().threadId === threadId) set(emptyView)
    },
    clearViews: () => {
      views.clear()
      set({ ...emptyView, threadId: null, validRoots: new Set<string>() })
    },
    setPanel: (panel, keepPreview = false) =>
      set((state) => ({
        panel,
        preview:
          state.preview === 'hidden'
            ? 'hidden'
            : panel && !keepPreview
              ? 'behind'
              : 'front',
      })),
    setPreviewVisible: (visible) =>
      set({ preview: visible ? 'front' : 'hidden' }),
    rememberFolder: (root, path, expanded) =>
      set((state) => ({
        folders: {
          ...state.folders,
          [root]: { ...state.folders[root], [path]: expanded },
        },
      })),
    selectResult: (selectedResultId) => set({ selectedResultId }),
    openFile: ({ rootId, rootPath, relativePath }) => {
      // Ignore clicks dispatched by an outgoing tree or a stale message link.
      const { threadId, validRoots } = get()
      if (
        threadId &&
        !validRoots.has(workspaceRootKey({ rootId, path: rootPath }))
      )
        return
      const id = fileTabId(rootId, workspacePathKey(rootPath, relativePath))
      set((state) => {
        const nextTab: WorkspaceFilePreviewTab = {
          id,
          kind: 'file',
          rootId,
          rootPath,
          relativePath,
          name: fileName(relativePath),
        }
        const fileIndex = state.tabs.findIndex((tab) => tab.id === id)

        return {
          tabs:
            fileIndex < 0
              ? [...state.tabs, nextTab]
              : state.tabs.map((tab, index) =>
                  index === fileIndex ? nextTab : tab
                ),
          preview: 'front',
          activeTabId: id,
        }
      })
    },
    openAttachment: (tab) =>
      set((state) => {
        const existing = state.tabs.find(
          (item) => item.kind === 'attachment' && sameAttachment(item, tab)
        )
        if (existing) return { activeTabId: existing.id, preview: 'front' }
        return {
          tabs: [...state.tabs.filter((item) => item.id !== tab.id), tab],
          activeTabId: tab.id,
          preview: 'front',
        }
      }),
    openPlan: (plan) =>
      set((state) => ({
        tabs: [...state.tabs.filter((tab) => tab.kind !== 'plan'), plan],
        preview: 'front',
        activeTabId: plan.id,
      })),
    openArtifact: (name = 'Artifact') => {
      set((state) => {
        const existing = state.tabs.find((tab) => tab.id === 'artifact')
        if (existing) {
          return {
            tabs: state.tabs.map((tab) =>
              tab.id === 'artifact' ? { ...tab, name } : tab
            ),
            preview: 'front',
            activeTabId: 'artifact',
          }
        }
        return {
          tabs: [...state.tabs, { id: 'artifact', kind: 'artifact', name }],
          preview: 'front',
          activeTabId: 'artifact',
        }
      })
    },
    selectTab: (id) =>
      set((state) =>
        state.tabs.some((tab) => tab.id === id)
          ? { activeTabId: id, preview: 'front' }
          : state
      ),
    closeTab: (id) => {
      set((state) => withoutTab(state.tabs, id, state.activeTabId))
    },
    removeArtifact: () => {
      set((state) => withoutTab(state.tabs, 'artifact', state.activeTabId))
    },
    reset: () => set({ tabs: [], activeTabId: null, preview: 'front' }),
  })
)
