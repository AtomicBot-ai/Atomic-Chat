import { useEffect, useState } from 'react'
import { useServiceHub } from '@/hooks/useServiceHub'
import type { UnifiedLogEntry } from '@/services/app/types'

const REFRESH_INTERVAL_MS = 3000

export function useUnifiedLogs() {
  const [logs, setLogs] = useState<UnifiedLogEntry[]>([])
  const serviceHub = useServiceHub()

  useEffect(() => {
    let cancelled = false
    let reading = false
    async function updateLogs() {
      if (reading) return
      reading = true
      try {
        const entries = await serviceHub.app().readUnifiedLogs()
        if (!cancelled) setLogs(entries)
      } catch (error) {
        console.error('Failed to read logs:', error)
      } finally {
        reading = false
      }
    }
    void updateLogs()
    const intervalId = setInterval(updateLogs, REFRESH_INTERVAL_MS)
    return () => {
      cancelled = true
      clearInterval(intervalId)
    }
  }, [serviceHub])

  return logs
}
