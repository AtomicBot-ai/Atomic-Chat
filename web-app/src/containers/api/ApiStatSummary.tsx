import { useTranslation } from '@/i18n/react-i18next-compat'
import type { ApiServerStats } from '@/utils/apiServerStats'
import {
  formatCount,
  formatMs,
  formatTokensPerSecond,
} from '@/utils/apiServerStats'

export function ApiStatSummary({ stats }: { stats?: ApiServerStats }) {
  const { t } = useTranslation()

  const metrics = [
    { key: 'inFlight', value: formatCount(stats?.inFlight) },
    {
      key: 'requests',
      value: formatCount(stats?.windowRequests),
      detail: t('api:overview.recentWindow'),
    },
    { key: 'completed', value: formatCount(stats?.completed) },
    {
      key: 'errors',
      value: formatCount(stats?.errors),
      detail:
        stats?.errorPctOfFinished != null
          ? t('api:stats.errorShare', {
              percent: Math.round(stats.errorPctOfFinished),
            })
          : undefined,
    },
    {
      key: 'avgLatency',
      value: formatMs(stats?.avgLatencyMs),
      detail:
        stats?.maxLatencyMs != null
          ? t('api:stats.maxLatency', { value: formatMs(stats.maxLatencyMs) })
          : undefined,
    },
    {
      key: 'throughput',
      value: formatTokensPerSecond(stats?.throughputTps),
      detail:
        stats?.throughputTps != null
          ? t('api:stats.throughputDetail', {
              tokens: formatCount(stats.windowCompletionTokens),
              duration: formatMs(stats.windowGenerationMs),
            })
          : undefined,
    },
  ]

  return (
    <dl
      aria-label={t('api:stats.summary')}
      className="flex flex-wrap items-baseline gap-x-5 gap-y-2 px-2 py-1 text-xs"
    >
      {metrics.map(({ key, value, detail }) => (
        <div
          key={key}
          className="flex flex-wrap items-baseline gap-x-1.5"
          title={detail}
        >
          <dt className="text-muted-foreground">{t(`api:stats.${key}`)}</dt>
          <dd className="font-medium tabular-nums text-foreground">
            {value}
            {detail && <span className="sr-only"> · {detail}</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}
