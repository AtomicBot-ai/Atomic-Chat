import { create } from 'zustand'
import { persist } from 'zustand/middleware'

import type { NavigationSection } from '@/lib/navigation'

type DiscoveryTarget = NavigationSection | 'agent' | 'conversation'

type DiscoveryState = {
  /** Honor profiles that dismissed hints in an earlier build. */
  hidden: boolean
  agentShown: boolean
  visited: DiscoveryTarget[]
  markAgentShown: () => void
  visit: (target: DiscoveryTarget) => void
}

export const useFeatureDiscovery = create<DiscoveryState>()(
  persist(
    (set) => ({
      hidden: false,
      agentShown: false,
      visited: [],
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
    {
      name: 'atomic-feature-discovery',
      version: 1,
      partialize: ({ hidden, agentShown, visited }) => ({
        hidden,
        agentShown,
        visited,
      }),
      migrate: (persisted) => {
        const previous = persisted as Partial<
          Pick<DiscoveryState, 'hidden' | 'agentShown' | 'visited'>
        > | null
        // Version 0 recorded the active mode even when the app restored it automatically.
        return {
          hidden: previous?.hidden === true,
          agentShown: previous?.agentShown === true,
          visited: Array.isArray(previous?.visited)
            ? previous.visited.filter(
                (target) => target !== 'agent' && target !== 'conversation'
              )
            : [],
        }
      },
    }
  )
)
