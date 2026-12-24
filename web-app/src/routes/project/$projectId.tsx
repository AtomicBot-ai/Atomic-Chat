import { createFileRoute, Link, useParams } from '@tanstack/react-router'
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
import { AgentWorkspaceLayout } from '@/containers/AgentWorkspaceLayout'
import { isPlatformTauri } from '@/lib/platform/utils'
import ThreadList from '@/containers/ThreadList'
import { AvatarEmoji } from '@/containers/AvatarEmoji'

import {
  FolderPenIcon,
  MessageCircle,
  MoreHorizontal,
  PencilIcon,
  Trash2,
} from '@/components/icons/lucide'
import { ProjectWorkingDirectory } from '@/containers/TaskWorkspacePicker'
import ProjectFiles from '@/containers/ProjectFiles'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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

const EMPTY_WORKSPACE = { externalRoots: [] }

function ProjectPageContent() {
  const { t, i18n } = useTranslation()
  const search = Route.useSearch()
  const desktop = Boolean(currentDesktopPlatform() && isPlatformTauri())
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
    return Object.values(threads).filter(
      (thread) => thread.metadata?.project?.id === projectId
    )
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
          <Button asChild size="sm" variant="secondary" className="mt-4">
            <Link to="/">{t('common:navigation.workspace')}</Link>
          </Button>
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
            startView={desktop ? 'new' : undefined}
            standardLayout
            projectId={projectId}
            initialMessage
            showSpeedToken={false}
          />
        )}
      </ConversationHome>
    )
  }

  const content = (
    <div
      key={projectId}
      className="project-page flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden"
    >
      <ConversationHeader mode={mode} />

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-6 sm:px-8">
        <div className="mx-auto flex w-full max-w-[720px] min-w-0 flex-col gap-7 pb-4">
          <div className="flex items-center justify-between gap-3">
            <h1 className="min-w-0 text-2xl leading-tight font-semibold tracking-tight wrap-anywhere">
              {project.name}
            </h1>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-xs">
                  <MoreHorizontal className="size-4" />
                  <span className="sr-only">
                    {t('common:projects.projectActions')}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="border-0">
                <DropdownMenuItem onSelect={() => setEditDialogOpen(true)}>
                  <FolderPenIcon className="size-4" />
                  <span>{t('projects.editProject')}</span>
                </DropdownMenuItem>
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

          {mode === 'agent' ? (
            <TaskComposer
              key={projectId}
              startView="project"
              project={project}
              containerClassName="max-w-none"
            />
          ) : (
            <ChatInput
              startView={desktop ? 'project' : undefined}
              standardLayout
              showSpeedToken={false}
              initialMessage
              projectId={projectId}
              containerClassName="max-w-none"
            />
          )}

          {desktop && <ProjectWorkingDirectory projectId={projectId} />}

          {projectThreads.length > 0 && (
            <section className="flex min-w-0 flex-col gap-2.5">
              <div className="flex items-center justify-between gap-3">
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
                      <span className="sr-only">
                        {t('common:projects.conversationActions')}
                      </span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="border-0">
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
            </section>
          )}
          {projectThreads.length === 0 && (
            <div className="flex min-w-0 flex-col items-center justify-center gap-1 rounded-2xl bg-card px-5 py-7 text-center">
              <MessageCircle
                className="mb-1 size-6 text-muted-foreground"
                aria-hidden
              />
              <h3 className="text-sm font-medium wrap-anywhere">
                {t('projects.noConversationsIn', { projectName: project.name })}
              </h3>
              <p className="text-sm text-muted-foreground wrap-anywhere">
                {t('projects.startNewConversation', {
                  projectName: project.name,
                })}
              </p>
            </div>
          )}

          <div className="grid min-w-0 gap-3">
            <section className="flex min-w-0 items-center justify-between gap-3 rounded-2xl bg-card px-4 py-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <h2 className="text-sm font-medium">
                  {t('projects.addProjectDialog.assistant')}
                </h2>
                {projectAssistant ? (
                  <div className="flex min-w-0 items-center gap-1.5">
                    <AvatarEmoji
                      avatar={projectAssistant.avatar}
                      name={projectAssistant.name}
                      imageClassName="w-4 h-4 object-contain"
                      textClassName="text-sm"
                    />
                    <span className="truncate text-sm text-muted-foreground">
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
                variant="ghost"
                className="bg-foreground/5 hover:bg-foreground/10"
                size="sm"
                onClick={() => setEditDialogOpen(true)}
              >
                <PencilIcon className="size-3" />
                <span>{t('common:edit')}</span>
              </Button>
            </section>
            <ProjectFiles
              key={projectId}
              projectId={projectId}
              lng={i18n.language}
            />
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

  return desktop ? (
    <AgentWorkspaceLayout
      threadId={`project:${projectId}`}
      projectId={projectId}
      filesEnabled={!secure}
      workspace={EMPTY_WORKSPACE}
      refreshKey={0}
    >
      {content}
    </AgentWorkspaceLayout>
  ) : (
    content
  )
}
