import { IconRefresh, IconTrash } from '@/components/icons/tabler'
import { createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { route } from '@/constants/routes'
import { ApiRequestInspector } from '@/containers/api/ApiRequestInspector'
import { ApiRequestList } from '@/containers/api/ApiRequestList'
import { ApiRequestTraffic } from '@/containers/api/ApiRequestTraffic'
import { ApiStatSummary } from '@/containers/api/ApiStatSummary'
import { ServerButton, ServerPage } from '@/containers/server/ServerPageParts'
import { useApiServerLog, filterEntries } from '@/hooks/useApiServerLog'
import { useApiServerLogFeed } from '@/hooks/useApiServerLogFeed'
import { useApiServerModelNotices } from '@/hooks/useApiServerModelNotices'
import { getServiceHub } from '@/hooks/useServiceHub'
import { useLocalApiServerControl } from '@/hooks/useLocalApiServerControl'
import {
  type ListDetailGeometry,
  useStackedListDetail,
} from '@/hooks/useStackedListDetail'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { cn } from '@/lib/utils'
import type { ApiLogEntry } from '@/types/apiServerLog'
import { computeApiServerStats } from '@/utils/apiServerStats'

/**
 * Server → Activity: the Local API Server's requests while Atomic Chat is
 * open — metrics, a traffic chart, request history and the inspector.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.api.activity as any)({
  component: ApiActivityPage,
})

/** How often the sliding stats window is recomputed. */
const STATS_TICK_MS = 2000

/**
 * The request list's 380 px column and its 12 px gap, the details' padding
 * and border, and room for their three columns of figures. Narrower, the
 * list takes the page's width and the details open under it.
 */
const LIST_DETAIL: ListDetailGeometry = {
  listWidth: 392,
  detailInset: 34,
  detailMeasureEm: 30,
}

/** Both panes keep one height, side by side or stacked. */
const PANE_HEIGHT = 'grid h-[clamp(320px,46vh,620px)] min-h-0 min-w-0'

function useNowTick(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = () => {
      // No point recomputing a window nobody is looking at.
      if (document.visibilityState === 'visible') setNow(Date.now())
    }
    const id = setInterval(tick, intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}

function LiveActivityStats({ entries }: { entries: ApiLogEntry[] }) {
  // A new request can arrive between ticks. Use the same cutoff for the
  // summary and the bars, including the newest request immediately.
  const now = Math.max(useNowTick(STATS_TICK_MS), entries[0]?.startedAt ?? 0)
  const stats = useMemo(
    () => computeApiServerStats(entries, now),
    [entries, now]
  )
  return (
    <>
      <ApiStatSummary stats={stats} />
      {stats.windowRequests > 0 && (
        <ApiRequestTraffic entries={entries} now={now} />
      )}
    </>
  )
}

function ClearLogAction({
  clear,
  disabled,
}: {
  clear: () => Promise<void>
  disabled: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [failed, setFailed] = useState(false)
  const cancelRef = useRef<HTMLButtonElement>(null)

  const confirm = async () => {
    setClearing(true)
    setFailed(false)
    try {
      await clear()
      setOpen(false)
    } catch {
      setFailed(true)
    } finally {
      setClearing(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setFailed(false)
        if (!clearing) setOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <ServerButton disabled={disabled}>
          <IconTrash size={14} />
          {t('api:actions.clearLog')}
        </ServerButton>
      </DialogTrigger>
      <DialogContent
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          cancelRef.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('api:log.clearTitle')}</DialogTitle>
          <DialogDescription>{t('api:log.clearDescription')}</DialogDescription>
        </DialogHeader>
        {failed && (
          <p role="alert" className="text-sm text-destructive">
            {t('api:log.clearFailed')}
          </p>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button ref={cancelRef} variant="secondary" disabled={clearing}>
              {t('common:cancel')}
            </Button>
          </DialogClose>
          <Button
            variant="destructive"
            disabled={clearing}
            onClick={() => void confirm()}
          >
            {t(clearing ? 'api:log.clearing' : 'api:actions.clearLog')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ApiActivityPage() {
  const { t } = useTranslation()
  const { clear, hydrate } = useApiServerLogFeed()
  useApiServerModelNotices()
  const control = useLocalApiServerControl()
  const [refreshing, setRefreshing] = useState(false)
  const [enteringRequestId, setEnteringRequestId] = useState<string | null>(
    null
  )

  const entries = useApiServerLog((state) => state.entries)
  const filter = useApiServerLog((state) => state.filter)
  const query = useApiServerLog((state) => state.query)
  const selectedId = useApiServerLog((state) => state.selectedId)
  const hydrated = useApiServerLog((state) => state.hydrated)
  const feedUnavailable = useApiServerLog((state) => state.feedUnavailable)
  const { select, setFilter, setQuery } = useApiServerLog.getState()
  const { ref: splitRef, stacked } =
    useStackedListDetail<HTMLDivElement>(LIST_DETAIL)
  const inspectorRef = useRef<HTMLDivElement>(null)

  const visible = useMemo(
    () => filterEntries(entries, filter, query),
    [entries, filter, query]
  )
  const selected = useMemo(
    () => entries.find((entry) => entry.id === selectedId),
    [entries, selectedId]
  )
  const split = selected !== undefined && !stacked

  const handleRefresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await Promise.all([control.refreshStatus(), hydrate()])
    } finally {
      setRefreshing(false)
    }
  }, [control, hydrate])

  const selectRequest = useCallback(
    (id: string) => {
      // Only a new pane fades in. Selecting another row also finishes any
      // entrance that is still in progress.
      setEnteringRequestId(inspectorRef.current ? null : id)
      select(id)
      if (!stacked) return
      // Under the list, the details may start below the fold.
      requestAnimationFrame(() =>
        inspectorRef.current?.scrollIntoView?.({ block: 'nearest' })
      )
    },
    [select, stacked]
  )

  const clearFilters = useCallback(() => {
    setFilter('all')
    setQuery('')
  }, [setFilter, setQuery])

  const closeDetails = () => {
    setEnteringRequestId(null)
    select(null)
    splitRef.current?.querySelector('input')?.focus({ preventScroll: true })
  }

  return (
    <ServerPage
      className="management-page"
      layout="dashboard"
      compact
      title={t('api:activity.title')}
      description={t('api:activity.description')}
      actions={
        <>
          <ServerButton
            disabled={refreshing}
            aria-busy={refreshing}
            onClick={() => void handleRefresh()}
          >
            <IconRefresh
              size={14}
              className={cn(refreshing && 'motion-safe:animate-spin')}
            />
            {t('api:actions.refresh')}
          </ServerButton>
          {IS_TAURI && (
            <ServerButton
              onClick={() =>
                void getServiceHub().window().openLocalApiServerLogsWindow()
              }
            >
              {t('api:actions.openLogs')}
            </ServerButton>
          )}
          <ClearLogAction
            clear={clear}
            disabled={entries.length === 0 || feedUnavailable}
          />
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div
          ref={splitRef}
          data-layout={split ? 'split' : 'stacked'}
          className={cn(
            'grid gap-3',
            split
              ? 'grid-cols-[minmax(300px,380px)_minmax(0,1fr)]'
              : 'grid-cols-1'
          )}
        >
          <div className={PANE_HEIGHT}>
            <ApiRequestList
              entries={visible}
              filter={filter}
              query={query}
              selectedId={selectedId}
              onSelect={selectRequest}
              onFilterChange={setFilter}
              onQueryChange={setQuery}
              onClearFilters={clearFilters}
              emptyLog={entries.length === 0}
            />
          </div>
          {selected && (
            <div
              ref={inspectorRef}
              className={cn(
                PANE_HEIGHT,
                selected.id === enteringRequestId &&
                  'api-request-inspector-enter'
              )}
            >
              <ApiRequestInspector
                entry={selected}
                hasSelection
                onClose={closeDetails}
              />
            </div>
          )}
        </div>

        {feedUnavailable && (
          <p className="management-panel px-3 py-2 text-xs text-muted-foreground">
            {t('api:log.feedUnavailable')}
          </p>
        )}
        {hydrated && !feedUnavailable ? (
          <LiveActivityStats entries={entries} />
        ) : (
          <ApiStatSummary stats={undefined} />
        )}
      </div>
    </ServerPage>
  )
}
