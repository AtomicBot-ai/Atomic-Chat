import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { getServiceHub } from '@/hooks/useServiceHub'
import { resolveAgentWorkspaceRoot } from '@/services/agent/tauri'
import { schedules, targetOf, type Task } from '@/lib/scheduled/store'
import { useLabels } from './use-schedule'

export function FolderRetry({ task }: { task: Task }) {
  const { label: l } = useLabels()
  const [cwd, choose] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function repair(retry: boolean) {
    setBusy(true)
    setError('')
    try {
      if (retry) {
        await schedules({
          kind: 'retryFolder',
          ...targetOf(task),
          runId: task.runs[0].id,
          cwd,
        })
      } else {
        const path = await getServiceHub()
          .dialog()
          .open({ directory: true, multiple: false })
        if (typeof path === 'string')
          choose((await resolveAgentWorkspaceRoot(path)).path)
      }
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="management-panel p-4 space-y-2 text-sm">
      <p role="alert">{error || l('chooseToRetry')}</p>
      {cwd && <p>{cwd}</p>}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={busy}
          variant="secondary"
          onClick={() => void repair(false)}
        >
          {l('chooseFolder')}
        </Button>
        {cwd && (
          <Button disabled={busy} onClick={() => void repair(true)}>
            {l('retryFolder')}
          </Button>
        )}
      </div>
    </div>
  )
}
