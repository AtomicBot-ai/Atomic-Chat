import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { useWorkspacePreviewStore } from '@/stores/workspace-preview-store'
import { useToolApproval } from '@/hooks/useToolApproval'
import { localStorageKey } from '@/constants/localStorage'
import { captureLegacyAgentThreads } from '@/lib/legacy-agent-mode'

export type AgentApprovalMode = 'manual' | 'skip'
export type AgentWorkspaceRoot = {
  rootId: string
  path: string
  name: string
  canEdit: boolean
}
export type AgentWorkspace = {
  primaryRoot?: AgentWorkspaceRoot
  externalRoots: AgentWorkspaceRoot[]
}
/** One composer's per-thread state as it stood; `undefined` = never set. */
export type AgentThreadState = {
  approvalMode?: AgentApprovalMode
  workspace?: AgentWorkspace
}

export type PlanReview = { markdown: string; skipped: boolean }

/** Approval preferences and workspace roots shared by the composers. */
type AgentModeState = {
  planReviews: Record<string, Record<string, PlanReview>>
  savePlanReview: (threadId: string, id: string, review: PlanReview) => void
  planModes: Record<string, true>
  setPlanMode: (id: string, enabled: boolean) => void
  defaultApprovalMode?: AgentApprovalMode
  chooseApprovalMode: (id: string, mode: AgentApprovalMode) => void
  getDraftApprovalMode: (id?: string) => AgentApprovalMode
  getDraftState: (id: string) => AgentThreadState
  approvalModes: Record<string, AgentApprovalMode>
  workspaces: Record<string, AgentWorkspace>

  getApprovalMode: (threadId: string) => AgentApprovalMode
  getWorkingDir: (threadId: string) => string | undefined
  getWorkspace: (threadId: string) => AgentWorkspace
  setPrimaryRoot: (threadId: string, root?: AgentWorkspaceRoot) => void
  addExternalRoot: (threadId: string, root: AgentWorkspaceRoot) => void
  setExternalRootPermission: (
    threadId: string,
    rootId: string,
    canEdit: boolean
  ) => void
  removeExternalRoot: (threadId: string, rootId: string) => void
  setApprovalMode: (threadId: string, mode: AgentApprovalMode) => void
  setWorkingDir: (threadId: string, workingDir: string) => void
  /** Transfer the permissions and workspace shown at Send to the created chat. */
  transferThreadState: (
    fromThreadId: string,
    toThreadId: string,
    snapshot?: AgentThreadState
  ) => void
  removeThread: (threadId: string) => void
  /** Clear per-thread agent state for all threads. */
  clearAll: () => void
}

export const useAgentMode = create<AgentModeState>()(
  persist(
    (set, get) => ({
      planReviews: {},
      savePlanReview: (threadId, id, review) =>
        set(({ planReviews }) => ({
          planReviews: {
            ...planReviews,
            [threadId]: { ...planReviews[threadId], [id]: review },
          },
        })),
      planModes: {},
      setPlanMode: (id, enabled) =>
        set((state) => {
          const planModes = { ...state.planModes }
          if (enabled) planModes[id] = true
          else delete planModes[id]
          return { planModes }
        }),
      approvalModes: {},
      workspaces: {},

      chooseApprovalMode: (id, mode) =>
        set((state) => ({
          defaultApprovalMode: mode,
          approvalModes: { ...state.approvalModes, [id]: mode },
        })),
      // New chats and clones start in Auto until the user chooses a mode.
      // Keep the Manual fallback for older threads without a recorded choice.
      getDraftApprovalMode: (id) =>
        get().defaultApprovalMode ??
        (id ? get().approvalModes[id] : undefined) ??
        (useToolApproval.getState().allowAllMCPPermissions ? 'skip' : 'manual'),

      getDraftState: (id) => ({
        approvalMode: get().getDraftApprovalMode(id),
        workspace: get().workspaces[id],
      }),

      getApprovalMode: (threadId) => {
        return get().approvalModes[threadId] ?? 'manual'
      },

      getWorkingDir: (threadId) => {
        return get().workspaces[threadId]?.primaryRoot?.path
      },

      getWorkspace: (threadId) => {
        return get().workspaces[threadId] ?? { externalRoots: [] }
      },

      setPrimaryRoot: (threadId, root) => {
        set((state) => ({
          workspaces: {
            ...state.workspaces,
            [threadId]: {
              ...(state.workspaces[threadId] ?? { externalRoots: [] }),
              primaryRoot: root,
              externalRoots: (
                state.workspaces[threadId]?.externalRoots ?? []
              ).filter((item) => item.rootId !== root?.rootId),
            },
          },
        }))
      },

      addExternalRoot: (threadId, root) => {
        set((state) => {
          const workspace = state.workspaces[threadId] ?? { externalRoots: [] }
          if (
            workspace.primaryRoot?.rootId === root.rootId ||
            workspace.externalRoots.some((item) => item.rootId === root.rootId)
          ) {
            return state
          }
          return {
            workspaces: {
              ...state.workspaces,
              [threadId]: {
                ...workspace,
                externalRoots: [...workspace.externalRoots, root],
              },
            },
          }
        })
      },

      setExternalRootPermission: (threadId, rootId, canEdit) => {
        set((state) => {
          const workspace = state.workspaces[threadId]
          if (!workspace) return state
          return {
            workspaces: {
              ...state.workspaces,
              [threadId]: {
                ...workspace,
                externalRoots: workspace.externalRoots.map((root) =>
                  root.rootId === rootId ? { ...root, canEdit } : root
                ),
              },
            },
          }
        })
      },

      removeExternalRoot: (threadId, rootId) => {
        set((state) => {
          const workspace = state.workspaces[threadId]
          if (!workspace) return state
          return {
            workspaces: {
              ...state.workspaces,
              [threadId]: {
                ...workspace,
                externalRoots: workspace.externalRoots.filter(
                  (root) => root.rootId !== rootId
                ),
              },
            },
          }
        })
      },

      setApprovalMode: (threadId, mode) => {
        set((state) => ({
          approvalModes: {
            ...state.approvalModes,
            [threadId]: mode,
          },
        }))
      },

      setWorkingDir: (threadId, workingDir) => {
        set((state) => ({
          workspaces: {
            ...state.workspaces,
            [threadId]: {
              ...(state.workspaces[threadId] ?? { externalRoots: [] }),
              primaryRoot: {
                rootId: `legacy:${workingDir}`,
                path: workingDir,
                name:
                  workingDir.split(/[\\/]/).filter(Boolean).at(-1) ??
                  workingDir,
                canEdit: true,
              },
            },
          },
        }))
      },

      transferThreadState: (
        fromThreadId,
        toThreadId,
        snapshot = get().getDraftState(fromThreadId)
      ) => {
        set((state) => {
          const approvalModes = { ...state.approvalModes }
          const workspaces = { ...state.workspaces }
          if (state.approvalModes[fromThreadId] === snapshot.approvalMode) {
            delete approvalModes[fromThreadId]
          }
          if (state.workspaces[fromThreadId] === snapshot.workspace) {
            delete workspaces[fromThreadId]
          }
          if (snapshot.approvalMode !== undefined) {
            approvalModes[toThreadId] = snapshot.approvalMode
          } else {
            delete approvalModes[toThreadId]
          }
          if (snapshot.workspace !== undefined) {
            workspaces[toThreadId] = snapshot.workspace
          } else {
            delete workspaces[toThreadId]
          }
          return { approvalModes, workspaces }
        })
      },

      removeThread: (threadId) => {
        useWorkspacePreviewStore.getState().forget(threadId)
        set((state) => {
          const planModes = { ...state.planModes }
          delete planModes[threadId]
          const planReviews = { ...state.planReviews }
          delete planReviews[threadId]
          const approvalModes = { ...state.approvalModes }
          const workspaces = { ...state.workspaces }
          delete approvalModes[threadId]
          delete workspaces[threadId]
          return { approvalModes, workspaces, planModes, planReviews }
        })
      },

      clearAll: () => {
        useWorkspacePreviewStore.getState().clearViews()
        set({
          planReviews: {},
          planModes: {},
          approvalModes: {},
          workspaces: {},
        })
      },
    }),
    {
      name: localStorageKey.agentMode,
      storage: createJSONStorage(() => localStorage),
      version: 3,
      migrate: (persistedState: unknown, version) => {
        const state = (persistedState ?? {}) as Record<string, unknown>
        let workspaces = state.workspaces as
          | Record<string, AgentWorkspace>
          | undefined
        if (version < 1 && state.workingDirs) {
          const workingDirs = state.workingDirs as Record<string, string>
          workspaces = Object.fromEntries(
            Object.entries(workingDirs).map(([threadId, path]) => [
              threadId,
              {
                primaryRoot: {
                  rootId: `legacy:${path}`,
                  path,
                  name: path.split(/[\\/]/).filter(Boolean).at(-1) ?? path,
                  canEdit: true,
                },
                externalRoots: [],
              },
            ])
          )
        }
        if (version < 2 && workspaces) {
          workspaces = Object.fromEntries(
            Object.entries(workspaces).map(([threadId, workspace]) => [
              threadId,
              {
                ...workspace,
                primaryRoot: workspace.primaryRoot
                  ? { ...workspace.primaryRoot, canEdit: true }
                  : undefined,
                externalRoots: workspace.externalRoots.map((root) => ({
                  ...root,
                  canEdit: root.canEdit !== false,
                })),
              },
            ])
          )
        }
        if (workspaces) {
          state.workspaces = workspaces
        }
        if (version < 3) {
          // v3: the chat/agent split is gone — every thread runs on the agent
          // engine. Approval modes and workspaces survive untouched.
          //
          // Hand the per-thread flags to the shared probe before dropping
          // them: `setting-general`'s v3 migration turns the global Agent
          // mode toggle on for anyone who had it on here, and the two stores
          // hydrate in an order nothing guarantees.
          captureLegacyAgentThreads(
            state.agentThreads as Record<string, unknown> | undefined
          )
          delete state.agentThreads
          delete state.sidebarMode
        }
        return state
      },
    }
  )
)
