import { useTranslation } from '@/i18n/react-i18next-compat'
import type { ApiLogEntry } from '@/types/apiServerLog'
import { formatTime, RECENT_WINDOW_MS } from '@/utils/apiServerStats'

const BUCKETS = 20

export function ApiRequestTraffic({
  entries,
  now,
}: {
  entries: readonly ApiLogEntry[]
  now: number
}) {
  const { t } = useTranslation()
  const requests = t('api:stats.requests')
  const counts = Array<number>(BUCKETS).fill(0)
  const start = now - RECENT_WINDOW_MS
  const interval = RECENT_WINDOW_MS / BUCKETS
  for (const entry of entries) {
    if (
      entry.kind !== 'request' ||
      entry.startedAt < start ||
      entry.startedAt > now
    )
      continue
    const index = Math.min(
      BUCKETS - 1,
      Math.floor((entry.startedAt - start) / interval)
    )
    counts[index] += 1
  }
  const largest = Math.max(1, ...counts)

  return (
    <figure className="sp-activity-traffic">
      <figcaption>
        <strong>{requests}</strong>
        <small>{t('api:overview.recentWindow')}</small>
      </figcaption>
      <div
        className="sp-activity-traffic-bars"
        role="img"
        aria-label={t('api:overview.trafficHistogram')}
        aria-description={counts.join(', ')}
        style={{ gridTemplateColumns: `repeat(${BUCKETS}, minmax(0, 1fr))` }}
      >
        {counts.map((count, index) => (
          <span
            key={index}
            aria-hidden
            title={
              count
                ? `${formatTime(start + index * interval)} · ${requests} ${count}`
                : undefined
            }
            style={{ height: `${(count / largest) * 100}%` }}
          />
        ))}
      </div>
      <div className="sp-activity-traffic-axis">
        <span>{t('api:overview.trafficStart')}</span>
        <span>{t('api:overview.trafficNow')}</span>
      </div>
    </figure>
  )
}
