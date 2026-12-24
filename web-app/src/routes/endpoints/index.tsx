import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createFileRoute, useNavigate, useSearch } from '@tanstack/react-router'
import cloneDeep from 'lodash/cloneDeep'
import { Network, Plus } from '@/components/icons/providers'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { openAIProviderSettings } from '@/constants/providers'
import { route } from '@/constants/routes'
import HeaderPage from '@/containers/HeaderPage'
import { CloudMediaModelsCard } from '@/containers/cloud/CloudMediaModelsCard'
import { CloudModelsCard } from '@/containers/cloud/CloudModelsCard'
import { EndpointCard } from '@/containers/endpoints/EndpointCard'
import {
  EndpointDialog,
  type EndpointDraft,
  type EndpointSaveRefusal,
} from '@/containers/endpoints/EndpointDialog'
import { useConnectMediaServer } from '@/hooks/useConnectMediaServer'
import { canDeleteProvider, useDeleteProvider } from '@/hooks/useDeleteProvider'
import { isAccountManagedProvider } from '@/lib/account-remote-providers'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { groupCloudProviders } from '@/lib/cloud-providers'
import { isOnboardingPending } from '@/lib/onboarding'
import { buildApiKeyUpdate, saveProviderApiKey } from '@/lib/provider-api-key'
import { buildBaseUrlUpdate } from '@/lib/provider-base-url'
import { refreshProviderModels } from '@/lib/refresh-provider-models'
import { useLocalApiServer } from '@/hooks/useLocalApiServer'
import { ownLocalApiServerUrl } from '@/lib/local-api-self-reference'
import {
  checkProviderKey,
  classifyKeyCheck,
  recordKeyCheck,
  savedAnyway,
  type KeyCheckOutcome,
} from '@/lib/provider-key-check'
import { cn, getProviderTitle } from '@/lib/utils'
import type { EndpointCheckResult } from '@/services/providers/types'
import { useEndpointCheckStore } from '@/stores/endpoint-check-store'
import { useProviderKeyStatusStore } from '@/stores/provider-key-status-store'
import { useMediaCatalog } from '@/stores/media-catalog-store'
import {
  isKnownProvider,
  useProviderRegistryStore,
} from '@/stores/provider-registry-store'
import { registerRemoteProvider } from '@/utils/registerRemoteProvider'

type EndpointsSearch = {
  /** The endpoint whose models are open. In the URL so links can open it. */
  provider?: string
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.endpoints.index as any)({
  component: EndpointsPage,
  validateSearch: (search: Record<string, unknown>): EndpointsSearch => {
    const provider = search?.provider
    return typeof provider === 'string' && provider.length > 0
      ? { provider }
      : {}
  },
})

type EndpointDialogState = { provider?: string } | null

/**
 * Custom Endpoint — the servers that are the user's own: Ollama, a
 * `llama-server`, a media server, any OpenAI-compatible endpoint they add.
 * They are providers like the cloud ones (`groupCloudProviders().selfHosted`),
 * reached through the same proxy; this page only shows them apart.
 */
export function EndpointsPage() {
  const { t } = useTranslation()
  const serviceHub = useServiceHub()
  const navigate = useNavigate()
  const search = useSearch({ from: Route.id }) as EndpointsSearch
  const { providers, addProvider, updateProvider, setProviders } =
    useModelProvider()
  const deleteProvider = useDeleteProvider()

  // A provider the registry does not ship is one the user added, so the
  // grouping changes once the registry has loaded.
  const registryReady = useProviderRegistryStore((s) => s.hasInitialized)
  const endpoints = useMemo(
    () => groupCloudProviders(providers).selfHosted,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [providers, registryReady]
  )

  const mediaAvailable = useMediaCatalog((state) => state.available)
  useEffect(() => {
    void useMediaCatalog.getState().load()
  }, [])

  const opener = useRef<HTMLButtonElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  function returnFocus(event: Event) {
    const target = opener.current?.isConnected ? opener.current : addButton.current
    if (target) {
      event.preventDefault()
      target.focus({ preventScroll: true })
    }
  }
  function showAdd() {
    opener.current = addButton.current
    setDialog({})
  }
  const [dialog, setDialog] = useState<EndpointDialogState>(null)
  const [removing, setRemoving] = useState<ProviderObject | null>(null)
  const [refreshing, setRefreshing] = useState<Record<string, boolean>>({})

  const editing = dialog?.provider
    ? endpoints.find((p) => p.provider === dialog.provider)
    : undefined

  const setExpanded = useCallback(
    (providerName: string | undefined) => {
      navigate({
        to: route.endpoints.index,
        search: providerName ? { provider: providerName } : {},
        replace: true,
      })
    },
    [navigate]
  )

  const refreshModels = useCallback(
    async (providerName: string) => {
      const provider = useModelProvider
        .getState()
        .getProviderByName(providerName)
      if (!provider) return
      setRefreshing((state) => ({ ...state, [providerName]: true }))
      try {
        await refreshProviderModels({
          provider,
          serviceHub,
          setProviders,
          updateProvider,
          t,
        })
      } finally {
        setRefreshing((state) => {
          const next = { ...state }
          delete next[providerName]
          return next
        })
      }
    },
    [serviceHub, setProviders, updateProvider, t]
  )

  const ping = useCallback(
    async (provider: ProviderObject) => {
      const checks = useEndpointCheckStore.getState()
      checks.setChecking(provider.provider)
      let result: EndpointCheckResult
      try {
        result = await serviceHub.providers().checkProviderEndpoint(provider)
      } catch (error) {
        result = {
          ok: false,
          latencyMs: 0,
          modelCount: 0,
          message: error instanceof Error ? error.message : String(error),
        }
      }
      useEndpointCheckStore.getState().setResult(provider.provider, result)
      // A ping asks with the saved key, so it settles what is known about it:
      // listed models clear a stale verdict, a refusal records one.
      const apiKey = provider.api_key?.trim() ?? ''
      const outcome = classifyKeyCheck(result)
      if (outcome.kind === 'verified') {
        useProviderKeyStatusStore.getState().clear(provider.provider)
      } else if (outcome.kind === 'refused' && apiKey) {
        useProviderKeyStatusStore
          .getState()
          .setStatus(provider.provider, apiKey, 'rejected', outcome.message)
      }
    },
    [serviceHub]
  )

  /**
   * The Local API Server's URL when `baseUrl` is one of this machine's LAN
   * addresses on its port while it listens on every interface. Loopback
   * addresses are refused by the dialog itself, without asking anything.
   */
  const ownServerOnLan = async (baseUrl: string) => {
    if (useLocalApiServer.getState().serverHost !== '0.0.0.0') return undefined
    try {
      const addresses = await serviceHub.app().getLanAddresses()
      return ownLocalApiServerUrl(baseUrl, addresses)
    } catch {
      return undefined
    }
  }

  /**
   * Check what the dialog holds, write it, then make the endpoint usable
   * right away: tell the proxy about it and ask it for its models. A media
   * server lists its models from its own Connect button instead.
   *
   * Resolves to why it was not saved: the address is the app's own server, or
   * the server refused the key. A server that could not be asked is saved, and
   * a key saved that way reads as "not verified".
   */
  const save = async (
    draft: EndpointDraft
  ): Promise<EndpointSaveRefusal | undefined> => {
    const existing = editing
    const name = existing?.provider ?? draft.name

    const ownServer = await ownServerOnLan(draft.baseUrl)
    if (ownServer) {
      return { message: t('endpoints:dialog.ownServer', { url: ownServer }) }
    }

    let outcome: KeyCheckOutcome | undefined
    if (!existing?.media_only) {
      const candidate = {
        ...(existing ?? {
          provider: name,
          active: true,
          models: [],
          settings: [],
        }),
        base_url: draft.baseUrl,
      } as ModelProvider
      outcome = await checkProviderKey(candidate, draft.apiKey, serviceHub)
      if (outcome.kind === 'refused' && outcome.reason === 'ownServer') {
        return {
          message: t('endpoints:dialog.ownServer', {
            url: outcome.serverUrl ?? '',
          }),
        }
      }
      if (outcome.kind === 'refused') {
        const reason = [
          t('endpoints:dialog.keyRejected', { name: getProviderTitle(name) }),
          outcome.message,
        ]
          .filter(Boolean)
          .join(' ')
        // The user says the server is wrong about the key: keep it, as
        // "configured, not verified", with what the server said.
        if (!draft.saveAnyway) return { message: reason, canSaveAnyway: true }
        outcome = savedAnyway(reason)
      }
    }

    if (!existing) {
      // OpenAI's form, the user's address: never seed api.openai.com into a
      // provider that is someone's own server.
      const settings = (
        cloneDeep(openAIProviderSettings) as ProviderSetting[]
      ).map((setting) =>
        setting.key === 'base-url'
          ? {
              ...setting,
              controller_props: {
                ...setting.controller_props,
                value: draft.baseUrl,
              },
            }
          : setting
      )
      addProvider({
        provider: name,
        custom_endpoint: true,
        active: true,
        models: [],
        settings,
        api_key: '',
        base_url: draft.baseUrl,
      })
    } else if (draft.baseUrl !== (existing.base_url ?? '')) {
      const update = buildBaseUrlUpdate(existing, draft.baseUrl)
      updateProvider(name, update)
      void Promise.resolve(
        serviceHub.providers().updateSettings(name, update.settings)
      ).catch((error) => {
        console.warn('[endpoints] updateSettings failed:', error)
      })
    }

    // The key goes on the provider as stored now, address included.
    const current = useModelProvider.getState().getProviderByName(name)
    if (current && draft.apiKey !== (current.api_key ?? '')) {
      if (draft.apiKey) {
        saveProviderApiKey({
          provider: current,
          apiKey: draft.apiKey,
          duringOnboarding: isOnboardingPending(providers),
          updateProvider,
          serviceHub,
        })
      } else {
        updateProvider(name, buildApiKeyUpdate(current, ''))
      }
    }
    if (outcome) recordKeyCheck(name, draft.apiKey, outcome)

    // A ping of the old address says nothing about the new one.
    useEndpointCheckStore.getState().clear(name)
    setDialog(null)
    setExpanded(name)

    void (async () => {
      const saved = useModelProvider.getState().getProviderByName(name)
      if (!saved) return
      try {
        await registerRemoteProvider(saved)
      } catch (error) {
        console.warn(`[endpoints] could not register ${name}:`, error)
      }
      if (!saved.media_only) await refreshModels(name)
    })()
    return undefined
  }

  const confirmRemove = () => {
    if (!removing) return
    deleteProvider(removing)
    useEndpointCheckStore.getState().clear(removing.provider)
    useProviderKeyStatusStore.getState().clear(removing.provider)
    if (search.provider === removing.provider) setExpanded(undefined)
    setRemoving(null)
  }

  return (
    <div className="management-page provider-page remote-providers flex h-svh w-full min-w-0 flex-col">
      <HeaderPage>
        <div
          className={cn(
            'flex w-full min-w-0 items-center justify-between gap-3',
            !IS_MACOS && 'pr-30'
          )}
        >
          <h1 className="management-title">{t('endpoints:title')}</h1>
          {endpoints.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="shrink-0"
              ref={addButton} onClick={showAdd}
            >
              <Plus size={14} aria-hidden />
              {t('endpoints:add')}
            </Button>
          )}
        </div>
      </HeaderPage>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 [scrollbar-gutter:stable]">
        <p className="mb-5 text-sm text-muted-foreground">
          {t('endpoints:description')}
        </p>
        {endpoints.length === 0 ? (
          <div className="flex min-h-80 flex-col items-center justify-center rounded-xl bg-muted/50 px-4 text-center">
            <Network
              size={32}
              className="mb-4 text-muted-foreground"
              aria-hidden
            />
            <h2 className="text-lg font-medium">
              {t('endpoints:empty.title')}
            </h2>
            <p className="my-3 text-sm text-muted-foreground">
              {t('endpoints:empty.description')}
            </p>
            <Button ref={addButton} onClick={showAdd}>
              <Plus size={15} aria-hidden />
              {t('endpoints:add')}
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            {endpoints.map((provider) => (
              <EndpointListItem
                key={provider.provider}
                provider={provider}
                expanded={search.provider === provider.provider}
                onToggleExpanded={() =>
                  setExpanded(
                    search.provider === provider.provider
                      ? undefined
                      : provider.provider
                  )
                }
                onPing={() => void ping(provider)}
                onConfigure={
                  isAccountManagedProvider(provider)
                    ? undefined
                    : (event) => {
                      opener.current = event.currentTarget
                      setDialog({ provider: provider.provider })
                    }
                }
                onRemove={
                  canDeleteProvider(provider)
                    ? (event) => {
                        opener.current = event.currentTarget
                        setRemoving(provider)
                      }
                    : undefined
                }
                updateProvider={updateProvider}
                mediaAvailable={mediaAvailable}
                refreshing={Boolean(refreshing[provider.provider])}
                onRefreshModels={() => void refreshModels(provider.provider)}
              />
            ))}
          </div>
        )}
      </div>

      <EndpointDialog
        open={dialog !== null}
        onCloseAutoFocus={returnFocus}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
        provider={editing}
        takenNames={providers.map((p) => p.provider)}
        onSave={save}
      />

      <Dialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null)
        }}
      >
        <DialogContent className="provider-dialog" onCloseAutoFocus={returnFocus}>
          <DialogHeader>
            <DialogTitle>
              {t('endpoints:remove.title', {
                name: removing ? getProviderTitle(removing.provider) : '',
              })}
            </DialogTitle>
            <DialogDescription>
              {t('endpoints:remove.description')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRemoving(null)}>
              {t('endpoints:remove.cancel')}
            </Button>
            <Button variant="destructive" onClick={confirmRemove}>
              {t('endpoints:remove.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** One row with its own media-connect state and its model cards. */
function EndpointListItem({
  provider,
  updateProvider,
  mediaAvailable,
  refreshing,
  onRefreshModels,
  ...card
}: {
  provider: ProviderObject
  expanded: boolean
  onToggleExpanded: () => void
  onPing: () => void
  onConfigure?: React.MouseEventHandler<HTMLButtonElement>
  onRemove?: React.MouseEventHandler<HTMLButtonElement>
  updateProvider: (providerName: string, data: Partial<ModelProvider>) => void
  mediaAvailable: boolean
  refreshing: boolean
  onRefreshModels: () => void
}) {
  const { connecting, connect } = useConnectMediaServer(updateProvider)
  const mediaServer = provider.media_only === true
  // A media server's only models are media ones, which need the core's catalog.
  const models =
    mediaServer && !mediaAvailable ? undefined : (
      <>
        {!mediaServer && (
          <CloudModelsCard
            provider={provider}
            refreshing={refreshing}
            onRefresh={onRefreshModels}
          />
        )}
        {mediaAvailable && (
          <CloudMediaModelsCard
            provider={provider}
            custom={!isKnownProvider(provider.provider)}
            onChange={(media) => updateProvider(provider.provider, { media })}
          />
        )}
      </>
    )

  return (
    <EndpointCard
      provider={provider}
      connectingMedia={connecting}
      onConnectMedia={() => void connect(provider)}
      {...card}
    >
      {models}
    </EndpointCard>
  )
}
