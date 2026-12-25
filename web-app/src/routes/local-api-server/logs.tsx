import { createFileRoute } from '@tanstack/react-router'
import { route } from '@/constants/routes'

import { useMemo } from 'react'
import { useUnifiedLogs } from '@/hooks/useUnifiedLogs'
import { LogViewer } from '@/containers/LogViewer'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.localApiServerlogs as any)({
  component: LogsViewer,
})

function LogsViewer() {
  const entries = useUnifiedLogs()
  // Core owns the desktop API server. Include shell-side server diagnostics
  // and older proxy entries alongside the core and its engine output.
  const logs = useMemo(
    () =>
      entries.filter(
        (entry) =>
          entry.source === 'core' ||
          entry.target.startsWith('app_lib::core::server::')
      ),
    [entries]
  )
  return <LogViewer source="server" logs={logs} />
}
