import { useTranslation } from '@/i18n/react-i18next-compat'
import { cn } from '@/lib/utils'

type ThreadStatusDotProps = {
  pulsing?: boolean
  label?: string
}

export function ThreadStatusDot({
  pulsing = false,
  label,
}: ThreadStatusDotProps) {
  return (
    <span
      className={cn(
        'size-1.5 shrink-0 rounded-full bg-primary',
        pulsing && 'animate-pulse'
      )}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  )
}

export function UnreadThreadDot() {
  const { t } = useTranslation()
  return <ThreadStatusDot label={t('common:unreadMessages')} />
}
