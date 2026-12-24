import { useToolAvailable } from '@/hooks/useToolAvailable'
import { usePackageSelection } from '@/stores/pi-packages'
import { usePiScreenView } from '@/hooks/usePiScreenView'
import { capturePiFailure } from '@/lib/pi/telemetry'
import { useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import ChatInput from '@/containers/ChatInput'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useTools } from '@/hooks/useTools'
import { useThreads } from '@/hooks/useThreads'
import {
  useInitialMessage,
  type InitialMessageFile,
} from '@/hooks/useInitialMessage'
import { useAgentMode } from '@/hooks/useAgentMode'
import { resolveAgentWorkspaceRoot } from '@/services/agent/tauri'
import { servedModel } from '@/utils/servedModel'
import { useModelProvider } from '@/hooks/useModelProvider'

import { useComposerSecureEnvironment } from '@/hooks/useSecureEnvironments'
import type { ThreadFolder } from '@/services/projects/types'
import { useAssistant } from '@/hooks/useAssistant'
import { assistantForNewChat } from '@/lib/samplingParams'
import { taskDraftKey } from '@/lib/pi/navigation'

export function TaskComposer({
  project,
  containerClassName,
  startView = 'new',
}: {
  project?: ThreadFolder
  containerClassName?: string
  startView?: 'new' | 'project'
}) {
  const composer = taskDraftKey(project?.id)
  usePiScreenView(project ? 'project' : 'home', composer)
  useTools()
  const navigate = useNavigate()
  const { t } = useTranslation()
  const [error, setError] = useState('')
  const creating = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const environment = useComposerSecureEnvironment(true, project?.id)
  const secureFolder =
    environment?.folders.find((folder) => folder.canEdit) ??
    environment?.folders[0]
  async function submit(text: string, files?: InitialMessageFile[]) {
    if (creating.current) return false as const
    creating.current = true
    setSubmitting(true)
    setError('')
    const modes = useAgentMode.getState()
    const selection = usePackageSelection.getState()
    const packageIds = selection.byChat[composer]
    const workspace = modes.workspaces[composer]
    const planning = Boolean(modes.planModes[composer])
    const approvalMode = modes.getDraftApprovalMode(composer)
    try {
      const folder = environment
        ? secureFolder && {
            ...(await resolveAgentWorkspaceRoot(secureFolder.path)),
            canEdit: secureFolder.canEdit,
          }
        : (workspace?.primaryRoot ??
          (project
            ? { ...(await resolveAgentWorkspaceRoot()), canEdit: true }
            : undefined))
      const served = servedModel()
      const { selectedModel, selectedProvider } = useModelProvider.getState()
      const model = selectedModel
        ? { id: selectedModel.id, provider: selectedProvider }
        : served && { id: served.model, provider: served.provider }
      if (!model) throw new Error(t('chat:pi.modelRequired'))
      const assistant = assistantForNewChat(project?.assistantId)
      const thread = await useThreads.getState().createThread(
        model,
        text.slice(0, 80),
        assistant,
        project && {
          id: project.id,
          name: project.name,
          updated_at: project.updated_at,
        },
        false,
        {
          kind: 'agent',
          ...(useAssistant.getState().pendingAssistant === null && {
            agentAssistantOverride: true,
          }),
          agent: { cwd: environment ? '' : (folder?.path ?? '') },
        }
      )
      await useThreads.getState().awaitThreadPersistence(thread.id)
      useAssistant.getState().setPendingAssistant(undefined)
      if (folder) modes.setPrimaryRoot(thread.id, folder)
      for (const root of workspace?.externalRoots ?? []) {
        modes.addExternalRoot(thread.id, root)
      }
      modes.setApprovalMode(thread.id, approvalMode)
      selection.handoff(composer, thread.id, packageIds)
      useToolAvailable.getState().moveTaskTools(composer, thread.id)
      modes.setPlanMode(thread.id, planning)
      if (planning) modes.setPlanMode(composer, false)
      useInitialMessage.getState().set(thread.id, { text, files })
      await navigate({
        to: '/agent/$threadId',
        params: { threadId: thread.id },
      })
    } catch (e) {
      capturePiFailure('task_creation', e)
      setError(String(e))
      return false as const
    } finally {
      creating.current = false
      setSubmitting(false)
    }
  }
  return (
    <div className="relative">
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <ChatInput
        standardLayout
        startView={startView}
        mode="agent"
        planModeLocked={submitting}
        composerKey={composer}
        projectId={project?.id}
        containerClassName={containerClassName}
        onSubmit={submit}
      />
      {submitting && (
        <p
          role="status"
          className="absolute inset-x-0 top-full mt-1 text-center text-sm text-muted-foreground"
        >
          {t('chat:activity.working')}
        </p>
      )}
    </div>
  )
}
