import { create } from 'zustand'
import { getServiceHub } from '@/hooks/useServiceHub'
import { useAgentMode } from '@/hooks/useAgentMode'
import { projectBrowserKey, taskDraftKey } from '@/lib/pi/navigation'
import { useThreads } from '@/hooks/useThreads'
import type { ThreadFolder } from '@/services/projects/types'
import { useEffect } from 'react'
import { saveSecureEnvironment } from '@/hooks/useSecureEnvironments'

type ThreadManagementState = {
  folders: ThreadFolder[]
  setFolders: (folders: ThreadFolder[]) => void
  addFolder: (name: string, assistantId?: string) => Promise<ThreadFolder>
  updateFolder: (id: string, name: string, assistantId?: string) => Promise<void>
  reorderFolders: (activeId: string, overId: string) => Promise<void>
  deleteFolder: (id: string) => Promise<void>
  deleteFolderWithThreads: (id: string) => Promise<void>
  getFolderById: (id: string) => ThreadFolder | undefined
  getProjectById: (id: string) => Promise<ThreadFolder | undefined>
}

/** A deleted project leaves no policy behind (a no-op for an ordinary one). */
async function forgetSecureEnvironment(projectId: string): Promise<void> {
  try {
    await saveSecureEnvironment(projectId, null)
  } catch (error) {
    console.warn('Could not remove the project\'s secure environment:', error)
  }
}

export const useThreadManagementStore = create<ThreadManagementState>()((set, get) => ({
  folders: [],

  setFolders: (folders) => {
    set({ folders })
  },

  addFolder: async (name, assistantId) => {
    const projectsService = getServiceHub().projects()
    const newFolder = await projectsService.addProject(name, assistantId)
    const updatedProjects = await projectsService.getProjects()
    set({ folders: updatedProjects })
    return newFolder
  },

  updateFolder: async (id, name, assistantId) => {
    const projectsService = getServiceHub().projects()
    await projectsService.updateProject(id, name, assistantId)
    const updatedProjects = await projectsService.getProjects()
    set({ folders: updatedProjects })
  },

  reorderFolders: async (activeId, overId) => {
    if (activeId === overId) return
    const { folders } = get()
    const oldIndex = folders.findIndex((f) => f.id === activeId)
    const newIndex = folders.findIndex((f) => f.id === overId)
    if (oldIndex === -1 || newIndex === -1) return

    const reordered = [...folders]
    const [moved] = reordered.splice(oldIndex, 1)
    reordered.splice(newIndex, 0, moved)

    // Optimistically update the UI, then persist the new order
    set({ folders: reordered })
    const projectsService = getServiceHub().projects()
    await projectsService.setProjects(reordered)
  },

  deleteFolder: async (id) => {
    // Remove project metadata from all threads that belong to this project
    const threadsState = useThreads.getState()
    const threadsToUpdate = Object.values(threadsState.threads).filter(
      (thread) => thread.metadata?.project?.id === id
    )

    threadsToUpdate.forEach((thread) => {
      threadsState.updateThread(thread.id, {
        metadata: {
          ...thread.metadata,
          project: undefined,
        },
      })
    })

    const projectsService = getServiceHub().projects()
    await projectsService.deleteProject(id)
    useAgentMode.getState().removeThread(taskDraftKey(id))
    useAgentMode.getState().removeThread(projectBrowserKey(id))
    await forgetSecureEnvironment(id)
    const updatedProjects = await projectsService.getProjects()
    set({ folders: updatedProjects })
  },

  deleteFolderWithThreads: async (id) => {
    // Get all threads that belong to this project
    const threadsState = useThreads.getState()
    const projectThreads = Object.values(threadsState.threads).filter(
      (thread) => thread.metadata?.project?.id === id
    )

    // Delete threads from backend first
    const serviceHub = getServiceHub()
    for (const thread of projectThreads) {
      await serviceHub.threads().deleteThread(thread.id)
    }

    // Delete threads from frontend state
    for (const thread of projectThreads) {
      threadsState.deleteThread(thread.id)
    }

    // Delete the project from storage
    const projectsService = serviceHub.projects()
    await projectsService.deleteProject(id)
    useAgentMode.getState().removeThread(taskDraftKey(id))
    useAgentMode.getState().removeThread(projectBrowserKey(id))
    await forgetSecureEnvironment(id)

    const updatedProjects = await projectsService.getProjects()
    set({ folders: updatedProjects })
  },

  getFolderById: (id) => {
    return get().folders.find((folder) => folder.id === id)
  },

  getProjectById: async (id) => {
    const projectsService = getServiceHub().projects()
    return await projectsService.getProjectById(id)
  },
}))

// Every mutation above re-reads projects from the service, so the initial read
// only has to happen once per session. Keying it on a module-level promise keeps
// a sidebar full of consumers (one per thread row) from firing one IPC each.
let projectsLoad: Promise<void> | null = null

export const ensureProjectsLoaded = (): Promise<void> => {
  if (projectsLoad) return projectsLoad
  projectsLoad = (async () => {
    try {
      const projectsService = getServiceHub().projects()
      const projects = await projectsService.getProjects()
      useThreadManagementStore.setState({ folders: projects })
    } catch (error) {
      console.error('Error syncing projects:', error)
      // Let a later consumer retry a failed load.
      projectsLoad = null
    }
  })()
  return projectsLoad
}

export const useThreadManagement = () => {
  const store = useThreadManagementStore()

  useEffect(() => {
    void ensureProjectsLoaded()
  }, [])

  return store
}
