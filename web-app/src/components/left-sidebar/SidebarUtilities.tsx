import { useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { CircleUserRound } from '@/components/icons/lucide'
import {
  CircleHelp,
  Download,
  Pause,
  Settings,
} from '@/components/icons/lucide'
import { useShallow } from 'zustand/react/shallow'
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
import { route } from '@/constants/routes'
import { AccountAvatar } from '@/containers/account/AccountAvatar'
import { engineDownloadLabel } from '@/lib/engineDownloadLabel'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { accountLabel } from '@/lib/account'
import { overallProgress, isStrataPreparation } from '@/lib/downloadFormat'
import { useAccountStore } from '@/stores/account-store'

/** Only this control subscribes to transfer progress, independently of the lists. */
export function DownloadStatus({ iconOnly = false }: { iconOnly?: boolean }) {
  const { t } = useTranslation()
  const { count, percent, paused, name, stage } = useDownloadStore(
    useShallow(({ downloads, localDownloadingModels, pausedDownloads }) => {
      const ids = [
        ...new Set([...Object.keys(downloads), ...localDownloadingModels]),
      ]
      const items = ids.map((id) => downloads[id])
      const known = items.every(
        (item) => item?.total > 0 && !isStrataPreparation(item.stage)
      )
      const progress = known ? overallProgress(items) : null
      return {
        name:
          ids.length === 1
            ? engineDownloadLabel(ids[0])?.name ||
              ids[0].split('/').pop()
            : undefined,
        stage: ids.length === 1 ? items[0]?.stage?.kind : undefined,
        count: ids.length,
        percent: progress === null ? null : Math.round(progress * 100),
        paused: ids.every((id) => pausedDownloads.has(id)),
      }
    })
  )
  if (!count) return null
  const status =
    stage === 'installing'
      ? t('downloads:queue.installing')
      : stage === 'offline' || stage === 'disk-full'
        ? t('common:retry')
        : paused
          ? t('common:downloadPanel.paused')
          : percent === null
            ? null
            : percent + '%'
  const label = [name ?? t('common:downloads') + ' (' + count + ')', status]
    .filter(Boolean)
    .join(' · ')
  const Icon = paused ? Pause : Download
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={() =>
            window.dispatchEvent(new Event('atomic-expand-downloads'))
          }
          className="sidebar-transfer-status"
          aria-label={label}
          data-testid="sidebar-transfer-status"
        >
          <Icon size={16} aria-hidden />
          {!iconOnly && (
            <span className="flex min-w-0">
              {count > 1 ? (
                <span className="truncate">{t('downloads:queue.count', { count })}</span>
              ) : (
                <>
                  <span className="truncate">{name}</span>
                  {status && <span className="shrink-0"> · {status}</span>}
                </>
              )}
            </span>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side={iconOnly ? 'right' : 'top'} sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

export function SidebarAccount({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const helpPending = useRef(false)
  const accountRef = useRef<HTMLButtonElement>(null)
  const hydrate = useAccountStore((state) => state.hydrate)
  const user = useAccountStore((state) =>
    state.status.signedIn ? state.status.user : null
  )
  useEffect(() => {
    void hydrate()
  }, [hydrate])

  const name = user && accountLabel(user)
  const label = t(
    user ? 'common:navigation.account' : 'common:navigation.signIn'
  )
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="sidebar-account-button"
              ref={accountRef}
              data-testid="rail-account"
              aria-label={label}
            >
              {user ? (
                <AccountAvatar
                  user={user}
                  className="size-5"
                  fallbackClassName="text-xs"
                />
              ) : (
                <CircleUserRound size={18} aria-hidden />
              )}
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        {!open && (
          <TooltipContent side="right" sideOffset={10}>
            {name ?? label}
          </TooltipContent>
        )}
      </Tooltip>
      <PopoverContent
        side="right"
        align="end"
        sideOffset={10}
        onCloseAutoFocus={(event) => {
          if (!helpPending.current) return
          helpPending.current = false
          event.preventDefault()
          const rect = accountRef.current?.getBoundingClientRect()
          if (rect)
            window.dispatchEvent(
              new CustomEvent('atomic:open-help', { detail: rect })
            )
        }}
        className="w-56 rounded-2xl p-1"
        aria-label={label}
      >
        {user && (
          <div className="px-2.5 py-2">
            <div className="truncate text-sm font-medium">{name}</div>
            {user.email !== name && (
              <div className="truncate text-xs text-muted-foreground">
                {user.email}
              </div>
            )}
          </div>
        )}
        <Link
          to={route.account.index}
          className="flex min-h-7 items-center gap-2 rounded-xl px-2.5 py-1 text-sm hover:bg-foreground/8 focus-visible:bg-foreground/8"
          onClick={(event) => {
            if (
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.altKey
            )
              return
            setOpen(false)
            onOpen()
          }}
        >
          <Settings size={16} aria-hidden />
          <span>{label}</span>
        </Link>
        <button
          type="button"
          className="flex min-h-7 w-full items-center gap-2 rounded-xl px-2.5 py-1 text-sm hover:bg-foreground/8"
          onClick={() => {
            helpPending.current = true
            setOpen(false)
          }}
        >
          <CircleHelp size={16} aria-hidden />
          {t('common:navigation.help')}
        </button>
      </PopoverContent>
    </Popover>
  )
}
