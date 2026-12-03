import { createFileRoute, useParams } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'

import { useThreadManagement } from '@/hooks/useThreadManagement'
import { useThreads } from '@/hooks/useThreads'
import { useAssistant } from '@/hooks/useAssistant'
import { useTranslation } from '@/i18n/react-i18next-compat'

import { ConversationHome } from '@/components/ConversationHome'
import { composerThreadKey } from '@/lib/composer-thread-key'
import { taskDraftKey } from '@/lib/pi/navigation'
import { useComposerSecureEnvironment } from '@/hooks/useSecureEnvironments'
import { TaskComposer } from '@/containers/TaskComposer'
import { currentDesktopPlatform } from '@/constants/integrations'
import ChatInput from '@/containers/ChatInput'
import ConversationHeader from '@/components/ConversationHeader'
import ThreadList from '@/containers/ThreadList'
import { AvatarEmoji } from '@/containers/AvatarEmoji'

import {
  FolderPenIcon,
  MessageCircle,
  MoreHorizontal,
  PencilIcon,
  Trash2,
} from 'lucide-react'
import { ProjectWorkingDirectory } from '@/containers/TaskWorkspacePicker'
import ProjectFiles from '@/containers/ProjectFiles'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import AddProjectDialog from '@/containers/dialogs/AddProjectDialog'
import { DeleteProjectDialog } from '@/containers/dialogs/DeleteProjectDialog'
import { DeleteAllThreadsInProjectDialog } from '@/containers/dialogs/DeleteAllThreadsInProjectDialog'
import { SidebarMenu } from '@/components/ui/sidebar'

export const Route = createFileRoute('/project/$projectId')({
  validateSearch: (search): { mode?: 'agent'; view?: 'new' } => ({
    ...(search.mode === 'agent' && { mode: 'agent' }),
    ...(search.view === 'new' && { view: 'new' }),
  }),
  component: ProjectPageContent,
})

function ProjectPageContent() {
  const { t, i18n } = useTranslation()
  const search = Route.useSearch()
  const mode =
    search.mode === 'agent' && currentDesktopPlatform() ? 'agent' : 'chat'
  const { projectId } = useParams({ from: '/project/$projectId' })
  const secure = useComposerSecureEnvironment(true, projectId)
  useEffect(() => {
    if (search.view === 'new')
      useThreads.getState().setCurrentThreadId(undefined)
  }, [projectId, search.view])
  const { getFolderById, updateFolder } = useThreadManagement()
  const threads = useThreads((state) => state.threads)
  const deleteAllThreadsByProject = useThreads(
    (state) => state.deleteAllThreadsByProject
  )
  const { assistants } = useAssistant()

  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [dropdownOpen, setDropdownOpen] = useState(false)

  // Find the project
  const project = getFolderById(projectId)

  // Find the assigned assistant
  const projectAssistant = useMemo(() => {
    if (!project?.assistantId) return null
    return assistants.find((a) => a.id === project.assistantId) || null
  }, [project?.assistantId, assistants])

  // Get threads for this project
  const projectThreads = useMemo(() => {
    return Object.values(threads)
      .filter((thread) => thread.metadata?.project?.id === projectId)
      .sort((a, b) => (b.updated || 0) - (a.updated || 0))
  }, [threads, projectId])

  const handleSaveEdit = async (name: string, assistantId?: string) => {
    if (project) {
      await updateFolder(project.id, name, assistantId)
      setEditDialogOpen(false)
    }
  }

  const handleDeleteAllThreads = () => {
    deleteAllThreadsByProject(projectId)
  }

  if (!project) {
    return (
      <div className="flex h-full flex-col items-center justify-center">
        <div className="text-center">
          <h1 className="text-2xl font-semibold mb-2">
            {t('projects.projectNotFound')}
          </h1>
          <p className="text-muted-foreground">
            {t('projects.projectNotFoundDesc')}
          </p>
        </div>
      </div>
    )
  }

  if (search.view === 'new') {
    const agent = mode === 'agent'
    return (
      <ConversationHome
        key={projectId}
        project={project}
        piAgent={agent}
        secureProject={Boolean(secure)}
        workspaceKey={
          agent
            ? taskDraftKey(projectId)
            : composerThreadKey({ isComposer: true, projectId })
        }
      >
        {agent ? (
          <TaskComposer project={project} />
        ) : (
          <ChatInput
            projectId={projectId}
            initialMessage
            showSpeedToken={false}
          />
        )}
      </ConversationHome>
    )
  }

  return (
    <div className="flex flex-col h-svh w-full min-w-0 overflow-hidden">
      {/* The model is picked from the composer; the header only frames the
          page. */}
      <ConversationHeader mode={mode} />

      <div className="h-full relative flex flex-col px-4 md:px-8 py-4 overflow-y-auto">
        <div className="mx-auto w-full md:w-4/5 xl:w-4/6">
          {/* Project Name with Dropdown */}
          <div className="flex items-center justify-between gap-2 mb-4">
            <h1 className="text-2xl font-semibold">{project.name}</h1>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-xs">
                  <MoreHorizontal className="size-4" />
                  <span className="sr-only">More options</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setEditDialogOpen(true)}>
                  <FolderPenIcon className="size-4" />
                  <span>{t('projects.editProject')}</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setDeleteDialogOpen(true)}
                >
                  <Trash2 className="size-4" />
                  <span>{t('projects.deleteProject')}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* Chat Input */}
          <div className="mb-6">
            {mode === 'agent' ? (
              <TaskComposer
                key={projectId}
                project={project}
                containerClassName="max-w-none"
              />
            ) : (
              <ChatInput
                showSpeedToken={false}
                initialMessage={true}
                projectId={projectId}
                containerClassName="max-w-none"
                minRows={3}
              />
            )}
          </div>

          {/* Conversation Section */}
          {projectThreads.length > 0 && (
            <div className="flex flex-col mb-6">
              <div className="flex items-center justify-between gap-2 mb-4">
                <h2 className="text-base font-medium">
                  {t('chat:pi.projectHistory')}
                </h2>
                <DropdownMenu
                  open={dropdownOpen}
                  onOpenChange={setDropdownOpen}
                >
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-xs">
                      <MoreHorizontal className="size-4" />
                      <span className="sr-only">More options</span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent side="right" align="start">
                    <DeleteAllThreadsInProjectDialog
                      projectName={project.name}
                      threadCount={projectThreads.length}
                      onDeleteAll={handleDeleteAllThreads}
                      onDropdownClose={() => setDropdownOpen(false)}
                    />
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <SidebarMenu>
                <ThreadList
                  threads={projectThreads}
                  currentProjectId={projectId}
                />
              </SidebarMenu>
            </div>
          )}

          {/* Empty State */}
          {projectThreads.length === 0 && (
            <div className="flex flex-col items-center justify-center pt-6 pb-12 text-center bg-card rounded-xl border mb-6">
              <MessageCircle className="size-8 text-muted-foreground/50 mb-3" />
              <h3 className="text-base font-medium text-foreground mb-1">
                {t('chat:pi.projectEmpty')}
              </h3>
            </div>
          )}

          {mode === 'agent' && (
            <ProjectWorkingDirectory projectId={projectId} />
          )}

          {/* Project Settings Card */}
          <div className="rounded-xl border border-border overflow-hidden mb-6 bg-card">
            {/* Assistant Section */}
            <div className="flex items-center justify-between p-4 border-b border-border">
              <div className="flex flex-col gap-1">
                <h3 className="text-sm font-medium">
                  {t('projects.addProjectDialog.assistant')}
                </h3>
                {projectAssistant ? (
                  <div className="flex items-center gap-1.5 mt-1">
                    <AvatarEmoji
                      avatar={projectAssistant.avatar}
                      name={projectAssistant.name}
                      imageClassName="w-4 h-4 object-contain"
                      textClassName="text-sm"
                    />
                    <span className="text-sm text-muted-foreground">
                      {projectAssistant.name}
                    </span>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    {t('projects.noAssistantAssigned')}
                  </p>
                )}
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditDialogOpen(true)}
              >
                <PencilIcon className="size-3" />
                <span>{t('common:edit')}</span>
              </Button>
            </div>

            {/* Files Section */}
            <ProjectFiles projectId={projectId} lng={i18n.language} />
          </div>
        </div>
      </div>

      <AddProjectDialog
        open={editDialogOpen}
        onOpenChange={setEditDialogOpen}
        editingKey={project.id}
        initialData={project}
        onSave={handleSaveEdit}
      />

      <DeleteProjectDialog
        open={deleteDialogOpen}
        onOpenChange={setDeleteDialogOpen}
        projectId={project.id}
        projectName={project.name}
      />
    </div>
  )
}
