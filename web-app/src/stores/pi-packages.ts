import { invoke } from '@tauri-apps/api/core'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { CatalogPackage } from '@/lib/pi/package-catalog'

export interface InstalledPackage {
  id: string
  name: string
  version: string
  directory: string
  description: string
  extensions: boolean
  themes: boolean
  prompts: string[]
  skills: string[]
}
type Inventory = {
  installed: InstalledPackage[]
  loaded: boolean
  error?: string
  busy?: string
}
export const usePiPackages = create<Inventory>(() => ({
  installed: [],
  loaded: false,
}))
let pending: Promise<void> | undefined
export function loadInstalled(force = false) {
  if (pending) return pending
  if (usePiPackages.getState().loaded && !force) return Promise.resolve()
  pending = invoke<InstalledPackage[]>('pi_packages_list')
    .then((installed) => {
      usePiPackages.setState({ installed, loaded: true, error: undefined })
    })
    .catch((reason) => {
      usePiPackages.setState({ error: String(reason) })
    })
    .finally(() => {
      pending = undefined
    })
  return pending
}
export async function installPackage(pkg: CatalogPackage) {
  usePiPackages.setState({ busy: pkg.name })
  try {
    const record = await invoke<InstalledPackage>('pi_packages_install', {
      name: pkg.name,
      version: pkg.version,
    })
    await pending
    await loadInstalled(true)
    return record
  } finally {
    usePiPackages.setState({ busy: undefined })
  }
}
export async function removePackage(pkg: InstalledPackage) {
  usePiPackages.setState({ busy: pkg.name })
  try {
    await invoke('pi_packages_remove', { id: pkg.id })
    await pending
    await loadInstalled(true)
  } finally {
    usePiPackages.setState({ busy: undefined })
  }
}
export const noPackages: string[] = []
export function usablePackage(p: InstalledPackage, restricted: boolean) {
  return !restricted || p.prompts.length > 0 || p.skills.length > 0
}

export type PackageCommand = {
  name: string
  source?: string
  sourceInfo?: { path?: string; baseDir?: string }
}
export const usePackageCommands = create<{
  byThread: Record<string, PackageCommand[]>
}>(() => ({ byThread: {} }))
export function recordPackageCommands(
  thread: string,
  commands: PackageCommand[]
) {
  usePackageCommands.setState((s) => ({
    byThread: {
      ...s.byThread,
      [thread]: commands.filter(
        (c) => c.sourceInfo?.path || c.sourceInfo?.baseDir
      ),
    },
  }))
}
export function commandNames(
  packages: InstalledPackage[],
  ids: string[],
  registered: PackageCommand[],
  restricted: boolean
) {
  const names = new Set<string>()
  for (const p of packages) {
    if (!ids.includes(p.id)) continue
    const location = '/pi-packages/' + p.directory + '/'
    const commands = registered.filter((c) =>
      [c.sourceInfo?.path, c.sourceInfo?.baseDir].some((s) =>
        s?.replaceAll('\\', '/').includes(location)
      )
    )
    for (const c of commands) {
      if (!restricted || c.source === 'prompt' || c.source === 'skill')
        names.add(c.name)
    }
    const addOfflineName = (path: string, fallback: string | undefined) => {
      const suffix = '/' + path.replaceAll('\\', '/')
      if (
        fallback &&
        !commands.some((c) =>
          c.sourceInfo?.path?.replaceAll('\\', '/').endsWith(suffix)
        )
      )
        names.add(fallback)
    }
    for (const path of p.prompts)
      addOfflineName(path, path.split(/[\\/]/).pop()?.replace(/\.md$/, ''))
    for (const path of p.skills) {
      const parent = path.split(/[\\/]/).at(-2)
      if (parent) addOfflineName(path, 'skill:' + parent)
    }
  }
  return [...names].sort()
}

// A back navigation reuses the original router history entry. A newly opened
// agent composer has a different key and follows the usual draft reset.
let catalogOrigin: string | undefined
export function rememberCatalogOrigin() {
  catalogOrigin = window.history.state?.__TSR_key
}
export function returningFromPackageCatalog() {
  const returning = Boolean(
    catalogOrigin && window.history.state?.__TSR_key === catalogOrigin
  )
  catalogOrigin = undefined
  return returning
}

type Selection = {
  byChat: Record<string, string[]>
  setPackage: (scope: string, id: string, enabled: boolean) => void
  handoff: (draft: string, thread: string, ids: string[] | undefined) => void
  forgetPackage: (id: string) => void
  clearChat: (scope: string) => void
}
export const usePackageSelection = create<Selection>()(
  persist(
    (set) => ({
      byChat: {},
      setPackage: (scope, id, enabled) =>
        set((state) => {
          const ids = new Set(state.byChat[scope])
          if (enabled) ids.add(id)
          else ids.delete(id)
          return { byChat: { ...state.byChat, [scope]: [...ids] } }
        }),
      handoff: (draft, thread, ids) =>
        set((state) => {
          if (!ids?.length || draft === thread) return state
          const byChat = { ...state.byChat, [thread]: ids }
          if (byChat[draft] === ids) delete byChat[draft]
          return { byChat }
        }),
      forgetPackage: (id) =>
        set((state) => ({
          byChat: Object.fromEntries(
            Object.entries(state.byChat).map(([scope, ids]) => [
              scope,
              ids.filter((item) => item !== id),
            ])
          ),
        })),
      clearChat: (scope) =>
        set((state) => {
          if (!state.byChat[scope]) return state
          const byChat = { ...state.byChat }
          delete byChat[scope]
          return { byChat }
        }),
    }),
    { name: 'atomic-pi-package-selection-v1' }
  )
)
