import { createFileRoute } from '@tanstack/react-router'
import { route } from '@/constants/routes'

import { useMemo, useState } from 'react'
import { Download } from '@/components/icons/setup'
import { Button } from '@/components/ui/button'
import { useUnifiedLogs } from '@/hooks/useUnifiedLogs'
import { useExportLogs } from '@/hooks/useExportLogs'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { LogViewer } from '@/containers/LogViewer'
import type { LogSource } from '@/services/app/types'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.appLogs as any)({
  component: LogsViewer,
})

type SourceFilter = 'all' | LogSource

const FILTERS: { value: SourceFilter; label: string }[] = [
  { value: 'all', label: 'logs:filterAll' },
  { value: 'app', label: 'logs:sourceApp' },
  { value: 'core', label: 'logs:sourceCore' },
]

function LogsViewer() {
  const { t } = useTranslation()
  const logs = useUnifiedLogs()
  const [filter, setFilter] = useState<SourceFilter>('all')
  const { exportLogs, exporting } = useExportLogs()

  const visibleLogs = useMemo(
    () =>
      filter === 'all' ? logs : logs.filter((log) => log.source === filter),
    [logs, filter]
  )

  return (
    <LogViewer source="app" logs={visibleLogs}>
      <div role="group" className="flex items-center gap-1">
        {FILTERS.map(({ value, label }) => (
          <Button
            key={value}
            size="xs"
            variant={filter === value ? 'secondary' : 'ghost'}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {t(label)}
          </Button>
        ))}
      </div>
      <Button
        size="xs"
        variant="outline"
        disabled={exporting}
        onClick={() => void exportLogs()}
      >
        <Download size={16} className="text-muted-foreground" />
        {t('logs:export')}
      </Button>
    </LogViewer>
  )
}
