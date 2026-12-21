import { piStatus } from '@/services/pi-agent/tauri'
import { currentDesktopPlatform } from '@/constants/integrations'
import { createFileRoute } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Card, CardItem } from '@/containers/Card'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useAppUpdater, type UpdateCheckOutcome } from '@/hooks/useAppUpdater'
import { useEffect, useState, useCallback } from 'react'
import { FactoryResetDialog } from '@/containers/dialogs'
import { useServiceHub } from '@/hooks/useServiceHub'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { useHardware } from '@/hooks/useHardware'
import { isRootDir } from '@/utils/path'

/** The Check for Updates row: nothing asked yet, asking, or what was found. */
type UpdateCheckState =
  | { phase: 'idle' }
  | { phase: 'checking' }
  | { phase: 'done'; outcome: UpdateCheckOutcome; checkedAt: Date }

/** The line the row shows, and announces, for each state. */
function describeUpdateCheck(
  check: UpdateCheckState,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  if (check.phase === 'idle') return t('settings:general.checkForUpdatesDesc')
  if (check.phase === 'checking') {
    return t('settings:general.checkingForUpdates')
  }
  const time = check.checkedAt.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })
  const { outcome } = check
  switch (outcome.status) {
    case 'available':
      return t('settings:general.updateCheckAvailable', {
        version: outcome.update.version,
      })
    case 'up-to-date':
      return t('settings:general.updateCheckUpToDate', {
        version: VERSION,
        time,
      })
    case 'failed':
      return t('settings:general.updateCheckFailed', { time })
    case 'not-checked':
      if (outcome.reason === 'development') {
        return t('settings:general.updateCheckDevelopment')
      }
      return outcome.reason === 'package-managed'
        ? t('settings:general.updatesByPackageManager')
        : t('settings:general.updatesDisabled')
  }
}

export const Route = createFileRoute('/settings/about')({ component: About })

function About() {
  const { t } = useTranslation()
  const serviceHub = useServiceHub()
  const { checkForUpdateNow, packageManaged } = useAppUpdater()
  const { pausePolling } = useHardware()
  const [janDataFolder, setJanDataFolder] = useState<string | undefined>()
  // The result stays on the row until the next check: a toast was easy to
  // miss, and a check that failed read the same as one that found nothing.
  const [updateCheck, setUpdateCheck] = useState<UpdateCheckState>({
    phase: 'idle',
  })
  const isCheckingUpdate = updateCheck.phase === 'checking'
  const updateCheckFailed =
    updateCheck.phase === 'done' && updateCheck.outcome.status === 'failed'
  const [piVersion, setPiVersion] = useState<string>()
  useEffect(() => {
    let active = true
    if (currentDesktopPlatform())
      void piStatus()
        .then((s) => {
          if (active && s.available) setPiVersion(s.version)
        })
        .catch(() => {})
    return () => {
      active = false
    }
  }, [])
  const [coreVersion, setCoreVersion] = useState<string | undefined>()
  useEffect(() => {
    const fetchDataFolder = async () => {
      const path = await serviceHub.app().getJanDataFolder()
      setJanDataFolder(path)
    }

    fetchDataFolder()
  }, [serviceHub])

  useEffect(() => {
    let cancelled = false
    serviceHub
      .app()
      .getCoreVersion()
      .then((version) => {
        if (!cancelled) setCoreVersion(version)
      })
    return () => {
      cancelled = true
    }
  }, [serviceHub])
  const resetApp = async () => {
    // Prevent resetting if data folder is root directory
    if (isRootDir(janDataFolder ?? '/')) {
      toast.error(t('settings:general.couldNotResetRootDirectory'))
      return
    }
    pausePolling()
    // TODO: Loading indicator
    await serviceHub.app().factoryReset()
  }
  const handleCheckForUpdate = useCallback(async () => {
    setUpdateCheck({ phase: 'checking' })
    let outcome: UpdateCheckOutcome
    try {
      outcome = await checkForUpdateNow()
    } catch (error) {
      console.error('Failed to check for updates:', error)
      outcome = { status: 'failed' }
    }
    setUpdateCheck({ phase: 'done', outcome, checkedAt: new Date() })
  }, [checkForUpdateNow])

  const handleOpenContactLink = useCallback(
    async (target: string) => {
      try {
        await serviceHub.opener().open(target)
      } catch (error) {
        console.error('Failed to open contact link:', error)
        window.open(target, '_blank')
      }
    },
    [serviceHub]
  )
  return (
    <>
      <Card>
        <CardItem
          title={t('settings:general.appVersion')}
          actions={
            <span className="text-foreground font-medium">v{VERSION}</span>
          }
        />
        {coreVersion && (
          <CardItem
            title={t('settings:general.coreVersion')}
            actions={
              <span className="text-foreground font-medium">
                v{coreVersion}
              </span>
            }
          />
        )}
        {piVersion && (
          <CardItem
            title={t('chat:pi.version')}
            actions={
              <span className="text-foreground font-medium">v{piVersion}</span>
            }
          />
        )}
        {packageManaged && (
          <CardItem
            title={t('settings:general.updates')}
            description={t('settings:general.updatesByPackageManager')}
          />
        )}
        {AUTO_UPDATER_DISABLED && !packageManaged && (
          <CardItem
            title={t('settings:general.updates')}
            description={t('settings:general.updatesDisabled')}
          />
        )}
        {!AUTO_UPDATER_DISABLED && !packageManaged && (
          <CardItem
            title={t('settings:general.checkForUpdates')}
            description={
              // Always mounted, so the result is announced when it
              // replaces the description.
              <span
                role="status"
                className={cn('block', updateCheckFailed && 'text-destructive')}
              >
                {describeUpdateCheck(updateCheck, t)}
              </span>
            }
            className="items-center flex-row gap-y-2"
            actions={
              <Button
                variant="secondary"
                size="sm"
                onClick={handleCheckForUpdate}
                disabled={isCheckingUpdate}
              >
                {updateCheckFailed
                  ? t('settings:general.updateCheckRetry')
                  : t('settings:general.checkForUpdates')}
              </Button>
            }
          />
        )}
      </Card>
      <Card title={t('settings:general.contactTitle')}>
        <CardItem
          title={t('settings:general.contactEmail')}
          description={t('settings:general.contactEmailDesc')}
          actions={
            <a
              href="mailto:support@atomic.chat"
              onClick={(event) => {
                event.preventDefault()
                void handleOpenContactLink('mailto:support@atomic.chat')
              }}
              className="text-foreground font-medium hover:underline"
            >
              support@atomic.chat
            </a>
          }
        />
        <CardItem
          title="X"
          description={t('settings:general.contactXDesc')}
          actions={
            <a
              href="https://x.com/atomic_chat_hq"
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                event.preventDefault()
                void handleOpenContactLink('https://x.com/atomic_chat_hq')
              }}
              className="text-foreground font-medium hover:underline"
            >
              @atomic_chat_hq
            </a>
          }
        />
        <CardItem
          title="GitHub"
          description={t('settings:general.contactGithubDesc')}
          actions={
            <a
              href="https://github.com/AtomicBot-ai/Atomic-Chat"
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                event.preventDefault()
                void handleOpenContactLink(
                  'https://github.com/AtomicBot-ai/Atomic-Chat'
                )
              }}
              className="text-foreground font-medium hover:underline"
            >
              AtomicBot-ai/Atomic-Chat
            </a>
          }
        />
      </Card>
      {/* Advanced - Desktop only */}
      <Card title={t('settings:general.advanced')}>
        <CardItem
          title={t('settings:others.resetFactory', {
            ns: 'settings',
          })}
          description={t('settings:others.resetFactoryDesc', {
            ns: 'settings',
          })}
          actions={
            <FactoryResetDialog onReset={resetApp}>
              <Button variant="destructive" size="sm">
                {t('common:reset')}
              </Button>
            </FactoryResetDialog>
          }
        />
      </Card>
    </>
  )
}
