import { toast } from 'sonner'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useComposerSecureEnvironment } from '@/hooks/useSecureEnvironments'
import { agentPathBasename } from '@/lib/agent-path'
import { taskDraftKey } from '@/lib/pi/navigation'
import { chooseTaskWorkspace } from '@/lib/agent-workspace-actions'

export function useTaskWorkspaceFolder(projectId?: string) {
  const hub = useServiceHub()
  const key = taskDraftKey(projectId)
  const root = useAgentMode((state) => state.workspaces[key]?.primaryRoot)
  const environment = useComposerSecureEnvironment(true, projectId)
  const secureFolder =
    environment?.folders.find((item) => item.canEdit) ?? environment?.folders[0]
  const path = environment ? secureFolder?.path : root?.path
  return {
    path,
    name: path && ((!environment && root?.name) || agentPathBasename(path)),
    secure: Boolean(environment),
    select: () => {
      const action = secureFolder
        ? hub.opener().openPath(secureFolder.path)
        : chooseTaskWorkspace(hub, key)
      void action.catch((error) => toast.error(String(error)))
    },
    clear:
      !environment && root
        ? () => useAgentMode.getState().setPrimaryRoot(key)
        : undefined,
  }
}
