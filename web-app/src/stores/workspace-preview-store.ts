import { create } from 'zustand'
import { agentPathBasename } from '@/lib/agent-path'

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

export type WorkspacePreviewTab =
  | WorkspacePlanPreviewTab
  | WorkspaceFilePreviewTab
  | WorkspaceArtifactPreviewTab

type WorkspaceView = {
  tabs: WorkspacePreviewTab[]
  activeTabId: string | null
  panel: 'files' | 'results' | null
  selectedResultId?: string
}

const emptyView: WorkspaceView = {
  tabs: [],
  activeTabId: null,
  panel: null,
  selectedResultId: undefined,
}

// Session only. File tabs keep references and reopen through the scoped reader.
const views = new Map<string, WorkspaceView>()

type WorkspacePreviewState = WorkspaceView & {
  threadId: string | null
  enter: (
    threadId: string,
    roots: ({ rootId: string; path: string } | undefined)[]
  ) => void
  leave: (threadId: string) => void
  forget: (threadId: string) => void
  clearViews: () => void
  setPanel: (panel: WorkspaceView['panel']) => void
  selectResult: (id: string) => void
  openFile: (file: {
    rootId: string
    rootPath: string
    relativePath: string
  }) => void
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
    enter: (threadId, roots) => {
      const current = get()
      const active = current.threadId === threadId
      const view = active ? current : (views.get(threadId) ?? emptyView)
      const tabs = view.tabs.filter(
        (tab) =>
          tab.kind !== 'file' ||
          roots.some(
            (root) =>
              root && root.rootId === tab.rootId && root.path === tab.rootPath
          )
      )
      if (active && tabs.length === view.tabs.length) return
      views.delete(threadId)
      const activeTabId = tabs.some((tab) => tab.id === view.activeTabId)
        ? view.activeTabId
        : (tabs.at(-1)?.id ?? null)
      set({
        threadId,
        tabs,
        activeTabId,
        panel: view.panel,
        selectedResultId: view.selectedResultId,
      })
    },
    leave: (threadId) => {
      const current = get()
      if (current.threadId !== threadId) return
      const { panel, selectedResultId } = current
      // The live HTML viewer belongs to the mounted conversation.
      const { tabs, activeTabId } = withoutTab(
        current.tabs,
        'artifact',
        current.activeTabId
      )
      if (panel || tabs.length || selectedResultId) {
        views.set(threadId, { panel, tabs, activeTabId, selectedResultId })
      }
      set({ ...emptyView, threadId: null })
    },
    forget: (threadId) => {
      views.delete(threadId)
      if (get().threadId === threadId) set(emptyView)
    },
    clearViews: () => {
      views.clear()
      set({ ...emptyView, threadId: null })
    },
    setPanel: (panel) => set({ panel }),
    selectResult: (selectedResultId) => set({ selectedResultId }),
    openFile: ({ rootId, rootPath, relativePath }) => {
      const id = fileTabId(rootId, relativePath)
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
          activeTabId: id,
        }
      })
    },
    openPlan: (plan) =>
      set((state) => ({
        tabs: [...state.tabs.filter((tab) => tab.kind !== 'plan'), plan],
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
            activeTabId: 'artifact',
          }
        }
        return {
          tabs: [...state.tabs, { id: 'artifact', kind: 'artifact', name }],
          activeTabId: 'artifact',
        }
      })
    },
    selectTab: (id) =>
      set((state) =>
        state.tabs.some((tab) => tab.id === id) ? { activeTabId: id } : state
      ),
    closeTab: (id) => {
      set((state) => withoutTab(state.tabs, id, state.activeTabId))
    },
    removeArtifact: () => {
      set((state) => withoutTab(state.tabs, 'artifact', state.activeTabId))
    },
    reset: () => set({ tabs: [], activeTabId: null }),
  })
)
