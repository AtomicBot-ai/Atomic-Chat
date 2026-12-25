import { create } from 'zustand'

type HeaderOverlayState = {
  workspaceToggleHost: HTMLDivElement | null
  setWorkspaceToggleHost: (host: HTMLDivElement | null) => void
  // Tabs reserve space for floating workspace controls, including the
  // settings shortcut while a question takes the place of the composer.
  rightOverlayButtons: number
  setRightOverlayButtons: (count: number) => void
}

export const useHeaderOverlay = create<HeaderOverlayState>()((set) => ({
  workspaceToggleHost: null,
  setWorkspaceToggleHost: (workspaceToggleHost) => set({ workspaceToggleHost }),
  rightOverlayButtons: 0,
  setRightOverlayButtons: (count) =>
    set((state) =>
      state.rightOverlayButtons === count
        ? state
        : { rightOverlayButtons: count }
    ),
}))
