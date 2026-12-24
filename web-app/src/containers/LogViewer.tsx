import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { ArrowLeft } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { route } from '@/constants/routes'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { formatLogTime } from '@/lib/log-time'
import type { UnifiedLogEntry } from '@/services/app/types'

type Props = {
  source: 'app' | 'server'
  logs: UnifiedLogEntry[]
  children?: ReactNode
}

function levelColor(level: string) {
  switch (level) {
    case 'ERROR':
      return 'text-destructive'
    case 'WARN':
      return 'text-amber-700 dark:text-amber-400'
    case 'INFO':
      return 'text-blue-600 dark:text-blue-400'
    default:
      return 'text-muted-foreground'
  }
}

export function LogViewer({ source, logs, children }: Props) {
  const { t } = useTranslation()
  const viewport = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const server = source === 'server'
  const back = () => {
    if (
      document.referrer &&
      new URL(document.referrer).origin === location.origin &&
      history.length > 1
    ) {
      history.back()
    } else {
      location.replace(server ? route.api.activity : route.settings.storage)
    }
  }

  useLayoutEffect(() => {
    const element = viewport.current
    if (element && follow.current) element.scrollTop = element.scrollHeight
  }, [logs])

  return (
    <div className="flex h-full flex-col bg-background">
      <header className="flex flex-wrap items-center gap-2 p-4">
        {!IS_TAURI && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t('common:back')}
            onClick={back}
          >
            <ArrowLeft />
          </Button>
        )}
        <h1 className="mr-auto text-lg font-semibold tracking-tight">
          {t(
            server
              ? 'settings:localApiServer.serverLogs'
              : 'settings:dataFolder.appLogs'
          )}
        </h1>
        {children}
      </header>
      <div
        ref={viewport}
        data-chat-selectable
        className="mx-4 mb-4 min-h-0 flex-1 overflow-auto rounded-xl bg-muted/50"
        onScroll={(event) => {
          const el = event.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 16
        }}
      >
        {!logs.length ? (
          <p className="grid h-full place-items-center text-sm text-muted-foreground">
            {t('logs:noLogs')}
          </p>
        ) : (
          <div className="space-y-2 p-3 font-mono text-xs leading-5">
            {logs.map((entry, index) => {
              const level = entry.level.toUpperCase()
              return (
                <div
                  key={index}
                  data-testid="log-entry"
                  className="flex flex-wrap items-start gap-x-2"
                >
                  <span className="text-muted-foreground">
                    [{formatLogTime(entry.timestamp)}]
                  </span>
                  <span className="rounded bg-secondary px-1 text-secondary-foreground">
                    {t(
                      entry.source === 'core'
                        ? 'logs:sourceCore'
                        : 'logs:sourceApp'
                    )}
                  </span>
                  <strong className={levelColor(level)}>{level}</strong>
                  <span
                    className="max-w-56 truncate text-muted-foreground"
                    title={entry.target}
                  >
                    {entry.target}
                  </span>
                  <span className="min-w-0 flex-[1_1_16rem] whitespace-pre-wrap wrap-anywhere">
                    {entry.message}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
