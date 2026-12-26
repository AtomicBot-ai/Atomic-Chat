import { useTranslation } from '@/i18n/react-i18next-compat'
import { Button } from '@/components/ui/button'
import { Pause, Play, X } from '@/components/icons/downloads'
import { RotateCw } from '@/components/icons/lucide'
import type { DownloadRowProps } from './DownloadProgressRow'

type Actions = Pick<
  DownloadRowProps,
  | 'pausable'
  | 'paused'
  | 'ready'
  | 'onUse'
  | 'onPause'
  | 'onResume'
  | 'onCancel'
  | 'onRetry'
>

/** The same controls and keyboard order in Downloads and the floating queue. */
export function DownloadActions({
  pausable,
  paused,
  ready,
  onUse,
  onPause,
  onResume,
  onCancel,
  onRetry,
}: Actions) {
  const { t } = useTranslation()
  const toggle = paused ? onResume : onPause
  const label = t(paused ? 'common:resumeDownload' : 'common:pauseDownload')
  const cancelLabel =
    ready || onRetry ? t('downloads:queue.dismiss') : t('common:cancelDownload')
  const Icon = paused ? Play : Pause
  const next = (button: HTMLButtonElement, run: () => void) => {
    const scope = button.closest('[data-corner-panel],table')
    if (!scope || !button.matches(':focus-visible')) return run()
    const rows = [...scope.querySelectorAll('[data-transfer-actions]')]
    const i = rows.findIndex((row) => row.contains(button))
    const fallback =
      scope.querySelector('button') ??
      scope.closest('main')?.querySelector('input')
    const sibling = (rows[i + 1] ?? rows[i - 1])?.querySelector('button')
    const search = scope.closest('main')?.querySelector('input')
    run()
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return
      if (sibling?.isConnected) sibling.focus()
      else if (search?.isConnected) search.focus()
      else if (fallback?.isConnected) fallback.focus()
      else
        document.querySelector<HTMLElement>('[data-sidebar="trigger"]')?.focus()
    })
  }
  return (
    <div
      data-transfer-actions
      className="inline-flex shrink-0 items-center gap-1 align-middle"
    >
      {onUse && (
        <Button type="button" size="sm" variant="ghost" onClick={onUse}>
          {t('hub:agent.use')}
        </Button>
      )}
      {onRetry ? (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t('common:retry')}
          title={t('common:retry')}
          onClick={(event) => next(event.currentTarget, onRetry)}
        >
          <RotateCw size={15} aria-hidden />
        </Button>
      ) : (
        pausable && (
          <Button
            disabled={!toggle}
            type="button"
            size="icon-sm"
            variant="ghost"
            title={label}
            aria-label={label}
            onClick={toggle}
          >
            <Icon size={15} aria-hidden />
          </Button>
        )
      )}
      {onCancel && (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          title={cancelLabel}
          aria-label={cancelLabel}
          onClick={(event) => next(event.currentTarget, onCancel)}
        >
          <X size={15} aria-hidden />
        </Button>
      )}
    </div>
  )
}
