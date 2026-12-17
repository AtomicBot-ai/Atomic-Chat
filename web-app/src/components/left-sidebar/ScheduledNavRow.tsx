import { CalendarClock } from 'lucide-react'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { hasUnreadMessages, useSchedules } from '@/lib/scheduled/store'
import { useThreadReadStatus } from '@/stores/thread-read-store'
import { NavRow } from './NavRow'
import { UnreadThreadDot } from './ThreadStatusDot'

export function ScheduledNavRow({ active }: { active: boolean }) {
  const { t } = useTranslation()
  const tasks = useSchedules((state) => state.tasks)
  const unread = useThreadReadStatus((state) =>
    tasks.some((task) => hasUnreadMessages(task, state.unreadThreads))
  )
  return (
    <NavRow
      to="/scheduled"
      label={t('chat:scheduled.title')}
      icon={<CalendarClock size={16} />}
      active={active}
      trailing={unread && <UnreadThreadDot />}
    />
  )
}
