import { IconFile, IconListCheck } from '@/components/icons/tabler'
import type { ReactNode } from 'react'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { formatBytes } from '@/lib/utils'

import { WorkspaceFilename } from './WorkspacePath'

type TaskCardProps = {
  name: string
  source: 'attached' | 'created' | 'updated' | 'saved' | 'plan'
  size?: number
  summary?: string
  path?: string
  open: () => void
  label?: string
  actions?: ReactNode
}

export function TaskCard({
  name,
  source,
  size,
  summary,
  path,
  open,
  label,
  actions,
}: TaskCardProps) {
  const { t } = useTranslation('chat')
  const plan = source === 'plan'
  const Icon = plan ? IconListCheck : IconFile
  const status = plan ? t('pi.planMode') : t('pi.' + source)
  return (
    <div className="relative w-full min-w-0 rounded-2xl bg-muted/70 p-3 hover:bg-accent">
      <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-start after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
          aria-label={label}
          title={path ?? name}
          onClick={open}
        >
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          {plan ? (
            <span className="min-w-0 truncate">{name}</span>
          ) : (
            <WorkspaceFilename name={name} />
          )}
          <span className="ml-auto max-w-[55%] shrink-0 truncate text-xs font-normal text-muted-foreground">
            {status}
            {size !== undefined && ' · ' + (formatBytes(size) || '0 B')}
          </span>
        </button>
        {actions}
      </div>
      {summary && (
        <p className="mt-1 line-clamp-3 pl-6 text-sm text-muted-foreground wrap-anywhere">
          {summary}
        </p>
      )}
    </div>
  )
}
