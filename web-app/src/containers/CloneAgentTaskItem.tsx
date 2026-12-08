import { useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Copy } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { checkCloneReady } from '@/services/pi-agent/tauri'
import {
  agentTaskActivity,
  cloneAgentTask,
  cloneBusy,
  emptyView,
  usePiStore,
} from '@/stores/pi-agent-store'

export default function CloneAgentTaskItem({ thread }: { thread: Thread }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const busy = usePiStore((s) => cloneBusy(s.threads[thread.id] ?? emptyView))
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let revision = 0
    const refresh = (blocked: boolean) => {
      const probe = ++revision
      setReady(false)
      setError('')
      if (!blocked)
        void checkCloneReady(thread.id).then(
          () => {
            if (revision === probe) setReady(true)
          },
          (reason) => {
            if (revision === probe && String(reason) !== 'pi_clone_wait')
              setError(String(reason))
          }
        )
    }
    const onActivity = ({
      data,
    }: MessageEvent<{ id: string; busy: boolean }>) => {
      if (data.id === thread.id) refresh(busy || data.busy)
    }
    agentTaskActivity?.addEventListener('message', onActivity)
    refresh(busy)
    return () => {
      ++revision
      agentTaskActivity?.removeEventListener('message', onActivity)
    }
  }, [busy, thread.id])
  return (
    <DropdownMenuItem
      disabled={busy || !ready}
      title={error || (!ready ? t('chat:pi.cloneWait') : undefined)}
      onSelect={async () => {
        const copy = await cloneAgentTask(thread.id)
        if (copy)
          await navigate({ to: '/agent/$threadId', params: { threadId: copy } })
      }}
    >
      <Copy className="size-4" />
      <span>{t('chat:pi.cloneTask')}</span>
    </DropdownMenuItem>
  )
}
