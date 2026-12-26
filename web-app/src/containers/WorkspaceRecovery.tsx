import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useAgentMode } from '@/hooks/useAgentMode'
import { useSecureEnvironments } from '@/hooks/useSecureEnvironments'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useThreads } from '@/hooks/useThreads'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { pickTaskWorkspace } from '@/lib/agent-workspace-actions'
import { cloneBusy, emptyView, usePiStore } from '@/stores/pi-agent-store'

export function WorkspaceRecovery({
  threadId,
  disabled,
  retry,
}: {
  threadId: string
  disabled: boolean
  retry?: () => void
}) {
  const { t } = useTranslation('chat')
  const hub = useServiceHub()
  const [choosing, setChoosing] = useState(false)
  const [failed, setFailed] = useState(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function choose() {
    const before = useThreads.getState().threads[threadId]?.metadata?.agent
    if (!before) return
    setChoosing(true)
    setFailed(false)
    try {
      const root = await pickTaskWorkspace(hub)
      if (!mounted.current || !root) return
      // A native picker may outlive the task, or a turn may start in another window.
      const threads = useThreads.getState()
      const metadata = threads.threads[threadId]?.metadata
      const projectId = metadata?.project?.id
      const agent = metadata?.agent
      if (
        !agent ||
        agent.cwd !== before.cwd ||
        metadata.scheduledTaskId ||
        threads.currentThreadId !== threadId ||
        (projectId &&
          useSecureEnvironments.getState().environments[projectId]) ||
        cloneBusy(usePiStore.getState().threads[threadId] ?? emptyView)
      )
        return
      if (agent.cwd !== root.path) {
        // Approvals of relative paths belonged to the previous working directory.
        threads.updateThread(threadId, {
          metadata: { agent: { ...agent, cwd: root.path }, piAllowed: [] },
        })
      }
      useAgentMode.getState().setPrimaryRoot(threadId, root)
    } catch {
      if (mounted.current) setFailed(true)
    } finally {
      if (mounted.current) setChoosing(false)
    }
  }

  return (
    <>
      {failed && <p role="alert">{t('agentWorkspace.folderUnavailable')}</p>}
      <Button
        variant="link"
        size="sm"
        disabled={disabled || choosing}
        onClick={retry ?? choose}
      >
        {t(retry ? 'common:retry' : 'agentWorkspace.choose')}
      </Button>
    </>
  )
}
