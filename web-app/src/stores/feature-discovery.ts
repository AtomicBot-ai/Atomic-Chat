import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type DiscoveryTarget = 'agent' | 'server' | 'account'

type DiscoveryState = {
  enabled: boolean
  /** Honor profiles that dismissed hints in an earlier build. */
  hidden: boolean
  agentShown: boolean
  visited: DiscoveryTarget[]
  enable: () => void
  markAgentShown: () => void
  visit: (target: DiscoveryTarget) => void
}

export const useFeatureDiscovery = create<DiscoveryState>()(
  persist(
    (set) => ({
      enabled: false,
      hidden: false,
      agentShown: false,
      visited: [],
      enable: () => set({ enabled: true }),
      markAgentShown: () => set({ agentShown: true }),
      visit: (target) =>
        set((state) =>
          state.visited.includes(target)
            ? state
            : {
                visited: [...state.visited, target],
              }
        ),
    }),
    { name: 'atomic-feature-discovery' }
  )
)
