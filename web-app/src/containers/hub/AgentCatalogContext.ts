import { createContext, type ReactNode } from 'react'

/** Only provided while browsing from the Agent composer. */
export const AgentCatalogContext = createContext<{
  quants: Map<string, string>
  installedAction: (
    ids: readonly string[],
    engines: readonly string[]
  ) => ReactNode
} | null>(null)
