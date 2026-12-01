import { FolderOpen, X } from 'lucide-react'
import { toast } from 'sonner'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useComposerSecureEnvironment } from '@/hooks/useSecureEnvironments'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { agentPathBasename } from '@/lib/agent-path'
import { taskDraftKey } from '@/lib/pi/navigation'
import { chooseTaskWorkspace } from '@/lib/agent-workspace-actions'
import { Button } from '@/components/ui/button'

export function TaskWorkspacePicker({ projectId }: { projectId?: string }) {
  const { t } = useTranslation('chat')
  const hub = useServiceHub()
  const key = taskDraftKey(projectId)
  const root = useAgentMode((state) => state.workspaces[key]?.primaryRoot)
  const environment = useComposerSecureEnvironment(true, projectId)
  if (environment) {
    const folder =
      environment.folders.find((item) => item.canEdit) ?? environment.folders[0]
    return folder ? (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        title={folder.path}
        onClick={() =>
          void hub
            .opener()
            .openPath(folder.path)
            .catch((error) => toast.error(String(error)))
        }
      >
        <FolderOpen className="size-4 shrink-0" />
        <span className="truncate">{agentPathBasename(folder.path)}</span>
      </Button>
    ) : null
  }

  return (
    <div className="flex min-w-0 items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size={root ? 'icon-xs' : 'sm'}
        className={root ? 'shrink-0' : 'min-w-0 justify-start'}
        title={t(
          root ? 'agentWorkspace.change' : 'agentWorkspace.defaultDescription'
        )}
        aria-label={t(root ? 'agentWorkspace.change' : 'agentWorkspace.choose')}
        onClick={() =>
          void chooseTaskWorkspace(hub, key).catch((error) =>
            toast.error(String(error))
          )
        }
      >
        <FolderOpen className="size-4 shrink-0" />
        {!root && (
          <span className="truncate">{t('agentWorkspace.choose')}</span>
        )}
      </Button>
      {root && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          title={t('agentWorkspace.clearSelection')}
          aria-label={t('agentWorkspace.clearSelection')}
          onClick={() => useAgentMode.getState().setPrimaryRoot(key)}
        >
          <X className="size-3.5" />
        </Button>
      )}
    </div>
  )
}
