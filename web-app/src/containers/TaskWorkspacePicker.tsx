import { ExternalLink, FolderOpen, PencilIcon, X } from 'lucide-react'
import { toast } from 'sonner'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useComposerSecureEnvironment } from '@/hooks/useSecureEnvironments'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { agentPathBasename } from '@/lib/agent-path'
import { taskDraftKey } from '@/lib/pi/navigation'
import { chooseTaskWorkspace } from '@/lib/agent-workspace-actions'
import { Button } from '@/components/ui/button'

function useTaskWorkspaceFolder(projectId?: string) {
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

function ClearFolderButton({
  onClick,
  variant = 'ghost',
}: {
  onClick: () => void
  variant?: 'ghost' | 'outline'
}) {
  const { t } = useTranslation('chat')
  const label = t('agentWorkspace.clearSelection')
  return (
    <Button
      type="button"
      variant={variant}
      size={variant === 'outline' ? 'icon-sm' : 'icon-xs'}
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      <X className="size-3.5" />
    </Button>
  )
}

export function TaskWorkspacePicker({ projectId }: { projectId?: string }) {
  const { t } = useTranslation('chat')
  const folder = useTaskWorkspaceFolder(projectId)
  if (folder.secure && !folder.path) return null
  const label = folder.secure
    ? folder.name
    : !folder.path && t('agentWorkspace.choose')
  return (
    <div className="flex min-w-0 items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size={label ? 'sm' : 'icon-xs'}
        className={label ? 'min-w-0 shrink justify-start' : undefined}
        title={
          folder.secure
            ? folder.path
            : t(
                folder.path
                  ? 'agentWorkspace.change'
                  : 'agentWorkspace.defaultDescription'
              )
        }
        aria-label={
          folder.secure
            ? folder.name
            : t(folder.path ? 'agentWorkspace.change' : 'agentWorkspace.choose')
        }
        onClick={folder.select}
      >
        <FolderOpen className="size-4 shrink-0" />
        {label && <span className="truncate">{label}</span>}
      </Button>
      {folder.clear && <ClearFolderButton onClick={folder.clear} />}
    </div>
  )
}

export function ProjectWorkingDirectory({ projectId }: { projectId: string }) {
  const { t } = useTranslation('chat')
  const folder = useTaskWorkspaceFolder(projectId)
  if (folder.secure && !folder.path) return null
  const title = t('agentWorkspace.workingDirectory')
  const Icon = folder.secure
    ? ExternalLink
    : folder.path
      ? PencilIcon
      : FolderOpen
  return (
    <section
      aria-label={title}
      className="project-working-directory flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-card px-4 py-3"
    >
      <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-3">
        <span
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-foreground/5 text-muted-foreground"
          aria-hidden="true"
        >
          <FolderOpen className="size-4" />
        </span>
        <div className="min-w-0">
          <h2 className="text-sm font-medium">{title}</h2>
          {folder.path ? (
            <div className="flex min-w-0 items-baseline gap-2">
              <span
                className="min-w-0 max-w-[48%] truncate text-xs font-medium"
                title={folder.name}
              >
                {folder.name}
              </span>
              <p
                dir="auto"
                className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
                title={folder.path}
              >
                {folder.path}
              </p>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t('agentWorkspace.defaultDescription')}
            </p>
          )}
        </div>
      </div>
      <div className="ml-auto flex max-w-full items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-w-0 shrink bg-foreground/5 hover:bg-foreground/10"
          onClick={folder.select}
        >
          <Icon className="size-3.5" />
          <span className="truncate">
            {folder.secure
              ? t('attachmentPreview.open')
              : folder.path
                ? t('common:edit')
                : t('agentWorkspace.choose')}
          </span>
        </Button>
        {folder.clear && (
          <ClearFolderButton onClick={folder.clear} variant="outline" />
        )}
      </div>
    </section>
  )
}
