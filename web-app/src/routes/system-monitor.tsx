/* eslint-disable @typescript-eslint/no-explicit-any */
import { settingsSectionSearch } from '@/lib/settings-navigation'
import { createFileRoute } from '@tanstack/react-router'
import { useContext, useEffect } from 'react'
import { SettingsCategoryContext } from '@/lib/settings-context'
import { Card, CardItem } from '@/containers/Card'
import { useHardware } from '@/hooks/useHardware'
import { Progress } from '@/components/ui/progress'
import { route } from '@/constants/routes'
import { formatMegaBytes } from '@/lib/utils'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useLlamacppDevices } from '@/hooks/useLlamacppDevices'
import { useServiceHub } from '@/hooks/useServiceHub'
import { DriverOutdatedBanner } from '@/containers/DriverOutdatedBanner'
import { buildFallbackDevices } from '@/lib/gpuFallback'

export const Route = createFileRoute(route.systemMonitor as any)({
  validateSearch: settingsSectionSearch,
  component: SystemMonitorContent,
})

function UsageMeter({ label, value }: { label: string; value: number | null }) {
  if (value === null) return '—'
  const formatted = `${value.toFixed(2)}%`
  return (
    <div className="flex items-center gap-2 tabular-nums">
      <Progress
        value={value}
        aria-label={label}
        getValueLabel={() => formatted}
        className="w-14"
      />
      <span className="whitespace-nowrap">{formatted}</span>
    </div>
  )
}

function SystemMonitorContent() {
  const { t } = useTranslation()
  const embedded = useContext(SettingsCategoryContext) !== null
  const hub = useServiceHub()
  const { hardwareData, systemUsage, updateSystemUsage, pollingPaused } =
    useHardware()
  const { devices, fetchDevices } = useLlamacppDevices()

  useEffect(() => {
    if (!IS_MACOS) void fetchDevices()
  }, [fetchDevices])

  useEffect(() => {
    if (pollingPaused) return
    let active = true
    let pending = false
    const read = async () => {
      if (pending || document.visibilityState === 'hidden') return
      pending = true
      try {
        const data = await hub.hardware().getSystemUsage()
        if (data && active) updateSystemUsage(data)
      } catch (error) {
        console.warn('Could not read system usage:', error)
      } finally {
        pending = false
      }
    }
    void read()
    const interval = setInterval(read, 5000)
    document.addEventListener('visibilitychange', read)
    return () => {
      active = false
      clearInterval(interval)
      document.removeEventListener('visibilitychange', read)
    }
  }, [pollingPaused, hub, updateSystemUsage])

  const total = hardwareData.total_memory
  const memory = total > 0 ? { total, used: systemUsage.used_memory } : null
  const rawCpu = systemUsage.cpu
  const cpu =
    typeof rawCpu === 'number' && rawCpu >= 0 && rawCpu <= 100 ? rawCpu : null
  const memoryPercent = memory ? (memory.used / memory.total) * 100 : null
  const fallbackDevices =
    !IS_MACOS && !devices.length ? buildFallbackDevices(hardwareData.gpus) : []

  return (
    <div
      className={
        embedded
          ? 'flex min-w-0 flex-col gap-5'
          : 'flex h-full flex-col gap-5 overflow-y-auto p-6'
      }
    >
      {!embedded && (
        <h1 className="text-xl font-semibold">{t('system-monitor:title')}</h1>
      )}
      <Card title={t('system-monitor:cpuUsage')}>
        <CardItem
          title={t('system-monitor:model')}
          actions={hardwareData.cpu.name || '—'}
        />
        <CardItem
          title={t('system-monitor:cores')}
          actions={hardwareData.cpu.core_count || '—'}
        />
        <CardItem
          title={t('system-monitor:architecture')}
          actions={hardwareData.cpu.arch || '—'}
        />
        <CardItem
          title={t('system-monitor:currentUsage')}
          actions={
            <UsageMeter label={t('system-monitor:cpuUsage')} value={cpu} />
          }
        />
      </Card>

      <Card title={t('system-monitor:memoryUsage')}>
        <CardItem
          title={t('system-monitor:totalRam')}
          actions={total > 0 ? formatMegaBytes(total) : '—'}
        />
        <CardItem
          title={t('system-monitor:availableRam')}
          actions={
            memory
              ? formatMegaBytes(Math.max(0, memory.total - memory.used))
              : '—'
          }
        />
        <CardItem
          title={t('system-monitor:usedRam')}
          actions={memory ? formatMegaBytes(memory.used) : '—'}
        />
        <CardItem
          title={t('system-monitor:currentUsage')}
          actions={
            <UsageMeter
              label={t('system-monitor:memoryUsage')}
              value={memoryPercent}
            />
          }
        />
      </Card>

      {!IS_MACOS && (
        <Card
          title={t('system-monitor:activeGpus')}
          header={
            fallbackDevices.length > 0 && (
              <DriverOutdatedBanner gpus={hardwareData.gpus} />
            )
          }
        >
          {devices.map((device) => (
            <CardItem
              key={device.id}
              title={device.name}
              description={
                device.activated ? t('system-monitor:active') : undefined
              }
              actions={
                <div className="text-end tabular-nums">
                  <p>{formatMegaBytes(device.mem)} VRAM</p>
                  <p className="text-muted-foreground">
                    {formatMegaBytes(device.free)} {t('system-monitor:free')}
                  </p>
                </div>
              }
            />
          ))}
          {fallbackDevices.map((device) => (
            <CardItem
              key={device.id}
              title={device.name}
              actions={`${formatMegaBytes(device.totalMemoryMiB)} VRAM`}
            />
          ))}
          {devices.length === 0 && (
            <p className="py-3 text-sm text-muted-foreground">
              {t(
                fallbackDevices.length
                  ? 'system-monitor:liveStatsUnavailable'
                  : 'system-monitor:noGpus'
              )}
            </p>
          )}
        </Card>
      )}
    </div>
  )
}
