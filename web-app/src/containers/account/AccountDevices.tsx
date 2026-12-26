import { useCallback, useEffect, useState } from 'react'
import { Laptop, Loader2, Server, Smartphone } from '@/components/icons/lucide'

import { Button } from '@/components/ui/button'
import { Card } from '@/containers/Card'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { accountErrorMessage, platformLabel } from '@/lib/account'
import { formatTimeAgo } from '@/lib/model-card'
import { toAccountError } from '@/services/account/errors'
import type { AccountError, AccountSession } from '@/services/account/types'
import { useAccountStore } from '@/stores/account-store'

const MOBILE_PLATFORMS = new Set(['ios', 'android'])

/** This device first, then the most recently used. */
function sortSessions(sessions: AccountSession[]): AccountSession[] {
  return [...sessions].sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1
    return Date.parse(b.lastUsedAt) - Date.parse(a.lastUsedAt)
  })
}

/** Every device the account is signed in on, with a way to sign each out. */
export function AccountDevices() {
  const { t, i18n } = useTranslation()
  const account = useServiceHub().account()

  const userId = useAccountStore((state) =>
    state.status.signedIn ? (state.status.user?.id ?? null) : null
  )
  const setDevices = useAccountStore((state) => state.setDevices)
  // The list from the last visit, shown while it is refreshed in place.
  const [sessions, setSessions] = useState<AccountSession[] | null>(() => {
    const cached = useAccountStore.getState().devices
    return cached && cached.userId === userId ? cached.sessions : null
  })
  const [loadError, setLoadError] = useState<AccountError | null>(null)
  const [revoking, setRevoking] = useState<string | null>(null)
  const [revokeError, setRevokeError] = useState<AccountError | null>(null)

  const load = useCallback(async () => {
    try {
      const list = sortSessions(await account.sessions())
      setSessions(list)
      setLoadError(null)
      if (userId) setDevices(userId, list)
    } catch (raw) {
      setLoadError(toAccountError(raw))
    }
  }, [account, userId, setDevices])

  useEffect(() => {
    void load()
  }, [load])

  const revoke = async (session: AccountSession) => {
    setRevoking(session.id)
    setRevokeError(null)
    try {
      await account.revokeSession(session.id)
      await load()
    } catch (raw) {
      setRevokeError(toAccountError(raw))
    } finally {
      setRevoking(null)
    }
  }

  const deviceName = (session: AccountSession) => {
    if (session.deviceName?.trim()) return session.deviceName.trim()
    const platform = platformLabel(session.platform)
    return platform
      ? t('account:devices.platformDevice', { platform })
      : t('account:devices.unknownDevice')
  }

  const details = (session: AccountSession) =>
    [
      platformLabel(session.platform),
      session.appVersion &&
        t(
          session.clientType === 'server'
            ? 'account:devices.serverVersion'
            : 'account:devices.appVersion',
          { version: session.appVersion }
        ),
      t('account:devices.lastUsed', {
        time:
          formatTimeAgo(session.lastUsedAt, i18n?.language) ??
          session.lastUsedAt,
      }),
    ]
      .filter(Boolean)
      .join(' · ')

  return (
    <Card grouped title={t('account:devices.title')}>
      <p className="account-section-description">
        {t('account:devices.description')}
      </p>

      {sessions === null && !loadError && (
        // One row shaped like a device row (this device is always listed),
        // with the same type, so the card keeps its height when it loads.
        <div
          className="account-device-row"
          data-testid="account-devices-loading"
          aria-hidden
        >
          <span className="account-device-icon animate-pulse" />
          <div className="min-w-0 flex-1">
            <div className="account-device-name flex items-center">
              <span className="h-2.5 w-40 max-w-full animate-pulse rounded bg-foreground/8" />
            </div>
            <div className="account-device-detail flex items-center">
              <span className="h-2.5 w-56 max-w-full animate-pulse rounded bg-foreground/8" />
            </div>
          </div>
        </div>
      )}

      {loadError && (
        <div className="flex min-w-0 items-center justify-between gap-3">
          <span role="alert" className="min-w-0 text-destructive">
            {accountErrorMessage(t, loadError)}
          </span>
          <Button
            variant="secondary"
            size="sm"
            className="shrink-0"
            onClick={() => void load()}
          >
            {t('account:devices.retry')}
          </Button>
        </div>
      )}

      {sessions && !loadError && (
        <ul className="flex flex-col" data-testid="account-devices">
          {sessions.map((session) => {
            const Icon =
              session.clientType === 'server'
                ? Server
                : session.clientType === 'mobile' ||
                    MOBILE_PLATFORMS.has((session.platform ?? '').toLowerCase())
                  ? Smartphone
                  : Laptop
            return (
              <li
                key={session.id}
                className="account-device-row"
                data-testid="account-device"
              >
                <span className="account-device-icon">
                  <Icon size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="account-device-name flex min-w-0 items-center gap-2">
                    <span className="account-device-label font-medium text-foreground">
                      {deviceName(session)}
                    </span>
                    {session.current && (
                      <span className="shrink-0 rounded-full bg-foreground/6 px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground">
                        {t('account:devices.thisDevice')}
                      </span>
                    )}
                  </div>
                  <div className="account-device-detail">
                    {details(session)}
                  </div>
                </div>
                {/* One action column: rows keep their width either way. */}
                <div className="account-device-actions flex w-24 shrink-0 justify-end">
                  {!session.current && (
                    <Button
                      variant="secondary"
                      size="sm"
                      className="min-w-20"
                      disabled={revoking !== null}
                      onClick={() => void revoke(session)}
                      aria-label={t('account:devices.signOutDevice', {
                        name: deviceName(session),
                      })}
                    >
                      {revoking === session.id && (
                        <Loader2 className="animate-spin" />
                      )}
                      {t('account:devices.signOut')}
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {revokeError && (
        <p role="alert" className="mt-2 text-destructive">
          {accountErrorMessage(t, revokeError)}
        </p>
      )}
    </Card>
  )
}
