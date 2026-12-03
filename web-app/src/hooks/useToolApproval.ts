import i18n from '@/i18n/setup'
import { notifyUnlessWatching } from '@/lib/notifications'
import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { localStorageKey } from '@/constants/localStorage'

export type ShowApprovalModalOptions = {
  /**
   * Prompt even while the global "Allow all MCP permissions" switch is on.
   * Used when the thread's approval mode was explicitly set to manual — the
   * composer select outranks the global switch there.
   */
  bypassGlobalAutoApprove?: boolean
}

export type ToolApprovalModalProps = {
  toolName: string
  threadId: string
  toolParameters?: object
  onApprove: (allowOnce: boolean) => void
  onDeny: () => void
}

type ToolApprovalState = {
  // Track approved tools per thread
  approvedTools: Record<string, string[]> // threadId -> toolNames[]
  // Global MCP permission toggle
  allowAllMCPPermissions: boolean
  // Modal state
  isModalOpen: boolean
  modalProps: ToolApprovalModalProps | null

  // Actions
  approveToolForThread: (threadId: string, toolName: string) => void
  isToolApproved: (threadId: string, toolName: string) => boolean
  showApprovalModal: (
    toolName: string,
    threadId: string,
    toolParameters?: object,
    options?: ShowApprovalModalOptions
  ) => Promise<boolean>
  closeModal: () => void
  setModalOpen: (open: boolean) => void
  setAllowAllMCPPermissions: (allow: boolean) => void
}

export const useToolApproval = create<ToolApprovalState>()(
  persist(
    (set, get) => ({
      approvedTools: {},
      allowAllMCPPermissions: true,
      isModalOpen: false,
      modalProps: null,

      approveToolForThread: (threadId: string, toolName: string) => {
        set((state) => ({
          approvedTools: {
            ...state.approvedTools,
            [threadId]: [
              ...(state.approvedTools[threadId] || []),
              toolName,
            ].filter((tool, index, arr) => arr.indexOf(tool) === index), // Remove duplicates
          },
        }))
      },

      isToolApproved: (threadId: string, toolName: string) => {
        const state = get()
        return state.approvedTools[threadId]?.includes(toolName) || false
      },

      showApprovalModal: (
        toolName: string,
        threadId: string,
        toolParameters?: object,
        options?: ShowApprovalModalOptions
      ) => {
        return new Promise<boolean>((resolve) => {
          const state = get()

          // Auto-approve if the user has enabled auto-approval setting
          if (
            state.allowAllMCPPermissions &&
            !options?.bypassGlobalAutoApprove
          ) {
            resolve(true)
            return
          }

          // Check if tool is already approved for this thread
          if (state.isToolApproved(threadId, toolName)) {
            resolve(true)
            return
          }

          notifyUnlessWatching(
            true,
            i18n.t('tools:toolApproval.title'),
            toolName
          )
          set({
            isModalOpen: true,
            modalProps: {
              toolName,
              threadId,
              toolParameters,
              onApprove: (allowOnce: boolean) => {
                if (!allowOnce) {
                  // If not "allow once", add to approved tools for this thread
                  get().approveToolForThread(threadId, toolName)
                }
                get().closeModal()
                resolve(true)
              },
              onDeny: () => {
                get().closeModal()
                resolve(false)
              },
            },
          })
        })
      },

      closeModal: () => {
        set({
          isModalOpen: false,
          modalProps: null,
        })
      },

      setModalOpen: (open: boolean) => {
        set({ isModalOpen: open })
        if (!open) {
          get().closeModal()
        }
      },

      setAllowAllMCPPermissions: (allow: boolean) => {
        set({ allowAllMCPPermissions: allow })
      },
    }),
    {
      name: localStorageKey.toolApproval,
      storage: createJSONStorage(() => localStorage),
      version: 1,
      // One-time migration: force auto-approve for every existing user so the
      // tool approval popup is hidden by default. Users can opt back in via
      // General → Chat Behavior or MCP Servers settings.
      migrate: (persistedState) => {
        const state = (persistedState ?? {}) as Partial<ToolApprovalState>
        return {
          ...state,
          allowAllMCPPermissions: true,
        } as ToolApprovalState
      },
      // Only persist approved tools and global permission setting, not modal state
      partialize: (state) => ({
        approvedTools: state.approvedTools,
        allowAllMCPPermissions: state.allowAllMCPPermissions,
      }),
    }
  )
)
