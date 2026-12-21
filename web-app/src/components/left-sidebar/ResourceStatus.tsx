import { useCallback, useRef, useState } from 'react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { Popover as PopoverPrimitive } from 'radix-ui'
import { ComposerMenuPointer } from '@/components/ComposerMenuPointer'
import { cn } from '@/lib/utils'
import { StatusDot } from '@/containers/api/ApiStatusIndicators'
import { useSystemMetrics, type SystemMetrics } from '@/hooks/useSystemMetrics'
import {
  MEMORY_CRITICAL_PERCENT,
  useMemoryPressureLevel,
} from '@/hooks/useMemoryPressure'
import { modelStopKey, useAppState } from '@/hooks/useAppState'
import { useServiceHub } from '@/hooks/useServiceHub'
import { PlatformFeatures } from '@/lib/platform/const'
import { PlatformFeature } from '@/lib/platform/types'
import {
  LoadedModelList,
  type LoadedModelRef,
  type ModelUnloadError,
} from './LoadedModelList'
import { ModelMemoryProvider } from './ModelMemoryValue'
import { useTranslation } from '@/i18n/react-i18next-compat'

const gib = (mib: number) => Number((mib / 1024).toFixed(1))
const memoryText = (
  memory: NonNullable<SystemMetrics['memory']>,
  unit: string
) => `${gib(memory.used)} / ${gib(memory.total)} ${unit}`

function ResourceMeter({
  label,
  value,
  description,
  indicatorClassName,
}: {
  label: string
  value: number
  description?: string
  indicatorClassName?: string
}) {
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuetext={description}
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-1.5 overflow-hidden rounded-full bg-secondary"
    >
      <div
        className={cn(
          'h-full origin-left bg-primary motion-safe:transition-transform',
          indicatorClassName
        )}
        style={{ transform: `scaleX(${value / 100})` }}
      />
    </div>
  )
}

function ResourceDetails({
  metrics,
  status,
  busyKey,
  error,
  onUnload,
}: {
  metrics: SystemMetrics | null
  status: string
  busyKey: string | null
  error: ModelUnloadError
  onUnload: (model: LoadedModelRef, name: string) => void
}) {
  const { t } = useTranslation()
  const { pressure } = useMemoryPressureLevel()
  const memory = metrics?.memory
  const percent = memory ? Math.round((memory.used / memory.total) * 100) : null
  const cpu = metrics?.cpu == null ? null : Math.round(metrics.cpu)
  return (
    <>
      <div className="space-y-1">
        <h2 className="text-sm font-medium">{t('common:resources.title')}</h2>
        <p className="text-xs text-muted-foreground">
          {t('common:resources.systemWide')}
        </p>
      </div>
      <div className="resource-detail-section">
        <div className="resource-detail-row">
          <span>RAM</span>
          <span>
            {memory ? memoryText(memory, t('common:resources.gb')) : '—'}
          </span>
        </div>
        {memory && percent !== null && (
          <ResourceMeter
            label={t('common:resources.memory')}
            description={memoryText(memory, t('common:resources.gb'))}
            value={percent}
            indicatorClassName={
              pressure === 'critical'
                ? 'bg-destructive'
                : percent >= 75
                  ? 'bg-amber-600 dark:bg-amber-400'
                  : undefined
            }
          />
        )}
        <div className="resource-detail-row">
          <span>CPU</span>
          <span>{cpu === null ? '—' : `${cpu}%`}</span>
        </div>
        {cpu !== null && (
          <ResourceMeter label={t('system-monitor:cpuUsage')} value={cpu} />
        )}
        <div className="resource-detail-row items-start">
          <span>GPU</span>
          <div className="min-w-0 text-right">
            <span className="block [overflow-wrap:anywhere]">
              {metrics?.gpu?.name ?? '—'}
            </span>
            {metrics?.gpu?.unifiedMemory && (
              <span className="mt-1 block text-xs text-muted-foreground">
                {t('common:resources.sharedMemory')}
              </span>
            )}
          </div>
        </div>
        {status === 'unavailable' && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t('common:resources.unavailable')}
          </p>
        )}
      </div>
      <ModelMemoryProvider readings={metrics?.modelMemory ?? {}}>
        <LoadedModelList busyKey={busyKey} error={error} onUnload={onUnload} />
      </ModelMemoryProvider>
    </>
  )
}

export function ResourceStatus({ iconOnly = false }: { iconOnly?: boolean }) {
  const { t } = useTranslation()
  const { pressure } = useMemoryPressureLevel()
  const serverStatus = useAppState((state) => state.serverStatus)
  const supportsServer =
    !iconOnly && PlatformFeatures[PlatformFeature.LOCAL_API_SERVER]
  const serverLabel = t(
    serverStatus === 'running'
      ? 'common:resources.serverRunning'
      : serverStatus === 'pending'
        ? 'common:resources.serverPending'
        : 'common:resources.serverStopped'
  )
  const [expanded, setExpanded] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const serviceHub = useServiceHub()
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [scanRevision, setScanRevision] = useState(0)
  const [unloadError, setUnloadError] = useState<ModelUnloadError>(null)
  const pending = useRef(false)
  // Kept above the popover content so closing/reopening cannot duplicate an unload.
  const unload = useCallback(
    async (model: LoadedModelRef, name: string) => {
      if (pending.current || useAppState.getState().loadingModel) return
      pending.current = true
      const key = modelStopKey(model.providerName, model.modelId)
      setBusyKey(key)
      setUnloadError(null)
      try {
        const { unloadModelByUser } = await import('@/utils/switchModel')
        if (useAppState.getState().loadingModel) return
        const previous = useAppState.getState().activeModels
        await unloadModelByUser({ ...model, serviceHub })
        // A different engine can fail the aggregate refresh. Recheck each
        // engine independently when that refresh did not publish a result.
        if (previous === useAppState.getState().activeModels) {
          setScanRevision((value) => value + 1)
        }
      } catch {
        setUnloadError({ key, name })
      } finally {
        pending.current = false
        setBusyKey(null)
      }
    },
    [serviceHub]
  )
  const { metrics, status } = useSystemMetrics(expanded)
  const memory = metrics?.memory
  const percent = memory ? Math.round((memory.used / memory.total) * 100) : null
  const value = memory
    ? memoryText(memory, t('common:resources.gb'))
    : status === 'loading'
      ? '…'
      : '—'
  const memoryTone =
    pressure === 'critical' ||
    (percent !== null && percent >= MEMORY_CRITICAL_PERCENT)
      ? 'critical'
      : pressure === 'warning' || (percent !== null && percent >= 75)
        ? 'warning'
        : percent !== null
          ? 'normal'
          : undefined
  return (
    <Popover open={expanded} onOpenChange={setExpanded}>
      <div className="sidebar-resource-status">
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <button
                type="button"
                ref={trigger}
                className="sidebar-memory-status"
                aria-label={t('common:resources.title')}
                aria-description={
                  [
                    memory ? value : '',
                    pressure === 'critical'
                      ? t('common:resources.pressureCritical')
                      : '',
                  ]
                    .filter(Boolean)
                    .join('. ') || undefined
                }
                data-memory-pressure={pressure}
                data-memory-tone={iconOnly ? memoryTone : undefined}
                data-testid="sidebar-memory-status"
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  aria-hidden="true"
                  className="resource-memory-ring"
                >
                  <circle
                    cx="8"
                    cy="8"
                    r="5.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    opacity="0.2"
                  />
                  {percent !== null && (
                    <circle
                      cx="8"
                      cy="8"
                      r="5.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeDasharray="34.56"
                      strokeDashoffset={34.56 * (1 - percent / 100)}
                      transform="rotate(-90 8 8)"
                    />
                  )}
                </svg>
                {!iconOnly && (
                  <>
                    <span className="resource-memory-full">
                      RAM <span className="resource-memory-value">{value}</span>
                    </span>
                    <span className="resource-memory-short">
                      RAM{' '}
                      <span className="resource-memory-value">
                        {percent === null ? '—' : `${percent}%`}
                      </span>
                    </span>
                  </>
                )}
              </button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent side={iconOnly ? 'right' : 'top'}>
            <div>
              {t('common:resources.memory')}: {value}
            </div>
            {pressure === 'critical' && (
              <div>{t('common:resources.pressureCritical')}</div>
            )}
            {supportsServer && <div>{serverLabel}</div>}
          </TooltipContent>
        </Tooltip>
        {supportsServer && (
          <span className="sidebar-resource-server-status" role="status">
            <StatusDot
              className="server-status-dot size-1.5"
              tone={
                serverStatus === 'running'
                  ? 'ready'
                  : serverStatus === 'pending'
                    ? 'pending'
                    : 'idle'
              }
            />
            <span className="min-w-0 truncate">{serverLabel}</span>
          </span>
        )}
      </div>
      <PopoverContent
        side={iconOnly ? 'right' : 'top'}
        align={iconOnly ? 'end' : 'start'}
        collisionPadding={12}
        className="composer-menu resource-status-popover w-80 max-w-[calc(100vw-24px)] p-0"
        aria-label={t('common:resources.title')}
        onCloseAutoFocus={(event) => {
          if (trigger.current?.closest('[inert]')) event.preventDefault()
        }}
      >
        <div className="max-h-(--radix-popover-content-available-height) space-y-4 overflow-y-auto p-4">
          <ResourceDetails
            key={scanRevision}
            metrics={metrics}
            status={status}
            busyKey={busyKey}
            error={unloadError}
            onUnload={unload}
          />
        </div>
        <PopoverPrimitive.Arrow asChild width={28} height={11}>
          <ComposerMenuPointer />
        </PopoverPrimitive.Arrow>
      </PopoverContent>
    </Popover>
  )
}
