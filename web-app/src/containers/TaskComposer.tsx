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
import { usePrompt } from '@/hooks/usePrompt'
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
}: {
  project?: ThreadFolder
  containerClassName?: string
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
    if (creating.current) return
    creating.current = true
    setSubmitting(true)
    setError('')
    const modes = useAgentMode.getState()
    const selection = usePackageSelection.getState()
    const packageIds = selection.byChat[composer]
    const workspace = modes.workspaces[composer]
    const planning = Boolean(modes.planModes[composer])
    const approvalMode = modes.getApprovalMode(composer)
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
      modes.setPlanMode(thread.id, planning)
      useInitialMessage.getState().set(thread.id, { text, files })
      await navigate({
        to: '/agent/$threadId',
        params: { threadId: thread.id },
      })
      if (planning) modes.setPlanMode(composer, false)
    } catch (e) {
      capturePiFailure('task_creation', e)
      usePrompt.getState().setDraft(composer, text)
      setError(String(e))
    } finally {
      creating.current = false
      setSubmitting(false)
    }
  }
  return (
    <>
      {submitting && (
        <p role="status" className="mb-2 text-sm text-muted-foreground">
          {t('chat:activity.working')}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <ChatInput
        mode="agent"
        planModeLocked={submitting}
        composerKey={composer}
        projectId={project?.id}
        containerClassName={containerClassName}
        onSubmit={submit}
      />
    </>
  )
}
