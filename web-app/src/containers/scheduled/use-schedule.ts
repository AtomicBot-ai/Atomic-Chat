import { useState, useEffect } from 'react'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { preview, type Schedule, type Task } from '@/lib/scheduled/store'

export function useLabels() {
  const { t, i18n } = useTranslation()
  const label = (key: string, n?: number) => t('chat:scheduled.' + key, { n })
  const locale = i18n.language || 'en'
  function stamp(at: number, zone: string) {
    return new Date(at).toLocaleString(locale, {
      timeZone: zone,
      day: 'numeric',
      month: 'short',
      year:
        new Date(at).getFullYear() === new Date().getFullYear()
          ? undefined
          : 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }
  const day = (n: number) =>
    new Date(2026, 0, 4 + n).toLocaleDateString(locale, { weekday: 'short' })
  function summary(s: Schedule) {
    if (s.frequency === 'once') return label('once')
    let repeat =
      s.interval > 1
        ? label(s.frequency + 'Step', s.interval)
        : label(s.frequency)
    if (s.frequency === 'weekly') {
      const days = [...s.weekdays].sort()
      const names =
        days.join() === '1,2,3,4,5'
          ? label('weekdays')
          : days.map(day).join(', ')
      repeat = s.interval === 1 ? names : repeat + ' · ' + names
    }
    return s.frequency === 'hourly' ? repeat : repeat + ' · ' + s.time
  }
  return { label, stamp, summary, day }
}
export const stateOf = (task: Task) =>
  task.paused
    ? 'paused'
    : task.next ||
        task.runs[0]?.status === 'running' ||
        task.runs[0]?.status === 'queued' ||
        task.runs[0]?.status === 'waiting'
      ? 'active'
      : 'done'

export function useNext(s: Schedule) {
  const [result, set] = useState<{ schedule: Schedule; next: number | null }>()
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    const refresh = () =>
      void preview(s)
        .catch(() => null)
        .then((next) => {
          if (!alive) return
          set({ schedule: s, next })
          if (next)
            timer = setTimeout(
              refresh,
              Math.min(2_147_483_647, Math.max(1000, next - Date.now() + 1))
            )
        })
    refresh()
    return () => {
      clearTimeout(timer)
      alive = false
    }
  }, [s])
  return result?.schedule === s ? result.next : undefined
}
