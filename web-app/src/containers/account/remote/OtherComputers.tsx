import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import { Loader2, RefreshCw } from '@/components/icons/lucide'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardItem } from '@/containers/Card'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { accountErrorMessage, platformLabel } from '@/lib/account'
import { syncAccountRemoteProviders } from '@/lib/account-remote-providers'
import { formatTimeAgo } from '@/lib/model-card'
import { cn } from '@/lib/utils'
import { toAccountError } from '@/services/account/errors'
import type {
  RemoteConnectionView,
  RemoteHostInfo,
} from '@/services/account/remote-types'
import type { AccountError } from '@/services/account/types'
import { useAccountRemoteStore } from '@/stores/account-remote-store'
import { DeviceIcon } from './ShareThisComputer'

/** Codes the pairing field explains better than the generic message. */
const PAIR_ERRORS: Record<string, string> = {
  invalid_code: 'account:remote.use.invalidCode',
  own_host: 'account:remote.use.ownHost',
  limit_reached: 'account:remote.use.limitReached',
}

function ConnectionState({ connection }: { connection: RemoteConnectionView }) {
  const { t } = useTranslation()
  if (connection.status === 'pending') {
    return (
      <span data-testid="connection-waiting">
        {connection.checkCode
          ? t('account:remote.use.confirmOnHost', {
              code: connection.checkCode,
              name: connection.hostName,
            })
          : t('account:remote.use.waiting')}
      </span>
    )
  }
  if (!connection.ready)
    return <span>{t('account:remote.use.connecting')}</span>
  if (connection.offline)
    return (
      <span className="text-muted-foreground" data-testid="connection-offline">
        {t('account:remote.use.hostOffline')}
      </span>
    )
  return (
    <span className="text-emerald-700 dark:text-emerald-300">
      {connection.via === 'lan'
        ? t('account:remote.use.connectedLan')
        : t('account:remote.use.connectedInternet')}
    </span>
  )
}

/**
 * "Use models from your other computers": the account's hosts, each with a
 * way to connect (a request the host allows) or to stop, plus a field for a
 * code shown on a host. A connected computer becomes a provider by itself.
 */
export function OtherComputers() {
  const { t, i18n } = useTranslation()
  const hub = useServiceHub()
  const account = hub.account()
  const connections = useAccountRemoteStore((state) => state.status.connections)
  const setStatus = useAccountRemoteStore((state) => state.setStatus)

  const [hosts, setHosts] = useState<RemoteHostInfo[] | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [loadError, setLoadError] = useState<AccountError | null>(null)
  const [busyHost, setBusyHost] = useState<string | null>(null)
  const [actionError, setActionError] = useState<AccountError | null>(null)
  const [code, setCode] = useState('')
  const [codeMissing, setCodeMissing] = useState(false)
  const codeId = useId()
  const codeInput = useRef<HTMLInputElement>(null)
  const [pairing, setPairing] = useState(false)
  const [pairError, setPairError] = useState<AccountError | null>(null)

  const load = useCallback(async () => {
    try {
      setHosts((await account.remoteHosts()).filter((h) => !h.isSelf))
      setLoadError(null)
    } catch (raw) {
      setLoadError(toAccountError(raw))
    }
  }, [account])

  // Again whenever a connection appears, ends or changes state.
  const connectionKey = connections
    .map((c) => `${c.hostId}:${c.status}:${c.ready}`)
    .join(',')
  useEffect(() => {
    void load()
  }, [load, connectionKey])

  /** The computers, and the models of every connected one, listed again. */
  const refresh = async () => {
    setRefreshing(true)
    try {
      await load()
      const ready = await account.remoteConnections()
      await syncAccountRemoteProviders(ready, hub, { refreshModels: true })
    } catch (error) {
      console.warn('[remote] could not refresh the remote models:', error)
    } finally {
      setRefreshing(false)
    }
  }

  const run = async (hostId: string, action: () => Promise<unknown>) => {
    setBusyHost(hostId)
    setActionError(null)
    try {
      await action()
      setStatus(await account.remoteStatus())
    } catch (raw) {
      setActionError(toAccountError(raw))
    } finally {
      setBusyHost(null)
    }
  }

  const pair = async (event: FormEvent) => {
    event.preventDefault()
    if (!code.trim()) {
      setCodeMissing(true)
      codeInput.current?.focus()
      return
    }
    setPairing(true)
    setPairError(null)
    try {
      await account.remotePair(code.trim())
      setCode('')
      setStatus(await account.remoteStatus())
    } catch (raw) {
      setPairError(toAccountError(raw))
    } finally {
      setPairing(false)
    }
  }

  const details = (host: RemoteHostInfo) =>
    [
      platformLabel(host.platform),
      host.online
        ? t('account:remote.use.online')
        : host.lastSeenAt
          ? t('account:remote.use.lastSeen', {
              time: formatTimeAgo(host.lastSeenAt, i18n?.language) ?? '',
            })
          : t('account:remote.use.offline'),
    ]
      .filter(Boolean)
      .join(' · ')

  const pairMessage = codeMissing
    ? t('account:remote.use.codeMissing')
    : pairError && accountErrorMessage(t, pairError, PAIR_ERRORS)

  return (
    <Card grouped title={t('account:remote.use.title')}>
      <CardItem
        description={t('account:remote.use.description')}
        actions={
          <Button
            variant="ghost"
            size="icon-sm"
            className="shrink-0"
            aria-label={t('account:remote.use.refresh')}
            aria-busy={refreshing}
            title={t('account:remote.use.refresh')}
            disabled={refreshing}
            onClick={() => void refresh()}
            data-testid="remote-refresh"
          >
            <RefreshCw size={14} className={cn(refreshing && 'animate-spin')} />
          </Button>
        }
      />

      {loadError && (
        <p role="alert" className="mb-3 text-destructive">
          {accountErrorMessage(t, loadError)}
        </p>
      )}

      {hosts === null && !loadError && (
        <div className="flex h-12 items-center" aria-hidden>
          <Loader2 className="animate-spin" />
        </div>
      )}

      {hosts && hosts.length === 0 && (
        <p className="mb-3" data-testid="no-hosts">
          {t('account:remote.use.noHosts')}
        </p>
      )}

      {hosts && hosts.length > 0 && (
        <ul className="flex flex-col" data-testid="remote-hosts">
          {hosts.map((host) => {
            const connection = connections.find((c) => c.hostId === host.id)
            const busy = busyHost === host.id
            return (
              <li
                key={host.id}
                className="account-device-row"
                data-testid="remote-host"
              >
                <DeviceIcon
                  clientType={host.clientType}
                  platform={host.platform}
                />
                <div className="min-w-0 flex-1">
                  <div className="account-device-label font-medium text-foreground">
                    {host.name}
                  </div>
                  <div className="account-device-detail">
                    {connection ? (
                      <ConnectionState connection={connection} />
                    ) : (
                      details(host)
                    )}
                  </div>
                </div>
                <div className="account-device-actions flex shrink-0 gap-2">
                  {connection ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busyHost !== null}
                      onClick={() =>
                        void run(host.id, () =>
                          account.remoteDisconnect(host.id)
                        )
                      }
                    >
                      {busy && <Loader2 className="animate-spin" />}
                      {connection.status === 'pending'
                        ? t('account:remote.use.cancel')
                        : t('account:remote.use.disconnect')}
                    </Button>
                  ) : (
                    <>
                      {!host.online && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyHost !== null}
                          aria-label={t('account:remote.use.removeHost', {
                            name: host.name,
                          })}
                          onClick={() =>
                            void run(host.id, () =>
                              account.remoteRemoveHost(host.id)
                            )
                          }
                        >
                          {t('account:remote.use.remove')}
                        </Button>
                      )}
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busyHost !== null}
                        onClick={() =>
                          void run(host.id, () =>
                            account.remoteRequest(host.id)
                          )
                        }
                      >
                        {busy && <Loader2 className="animate-spin" />}
                        {t('account:remote.use.connect')}
                      </Button>
                    </>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {actionError && (
        <p role="alert" className="mb-3 text-destructive">
          {accountErrorMessage(t, actionError)}
        </p>
      )}

      <form
        className="account-pair-form space-y-2"
        onSubmit={(event) => void pair(event)}
      >
        <label
          htmlFor={codeId}
          className="block text-xs font-medium text-muted-foreground"
        >
          {t('account:remote.use.codeLabel')}
        </label>
        <div className="account-inline-form">
          <Input
            ref={codeInput}
            id={codeId}
            value={code}
            onChange={(event) => {
              setCode(event.target.value)
              setCodeMissing(false)
              setPairError(null)
            }}
            placeholder={t('account:remote.use.codePlaceholder')}
            aria-invalid={codeMissing || !!pairError || undefined}
            aria-describedby={pairMessage ? `${codeId}-error` : undefined}
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1"
            data-testid="pair-code-input"
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={pairing}
          >
            {pairing && <Loader2 className="motion-safe:animate-spin" />}
            {t('account:remote.use.pair')}
          </Button>
        </div>
        {pairMessage && (
          <p id={`${codeId}-error`} role="alert" className="text-destructive">
            {pairMessage}
          </p>
        )}
      </form>
    </Card>
  )
}
