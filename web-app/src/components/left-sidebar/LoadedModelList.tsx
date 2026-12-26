import { memo, useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Loader2, Power } from '@/components/icons/lucide'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { modelStopKey, useAppState } from '@/hooks/useAppState'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { isLocalEngineProvider } from '@/lib/cloud-providers'
import { ModelMemoryValue } from './ModelMemoryValue'
import { getProviderTitle, withTimeout } from '@/lib/utils'

export type LoadedModelRef = { modelId: string; providerName: string }
type ModelRow = LoadedModelRef & { available: boolean }
export type ModelUnloadError = { key: string; name: string } | null

/** Read each engine once per opening/state change, never on the RAM poll. */
export const LoadedModelList = memo(function LoadedModelList({
  busyKey,
  error,
  onUnload,
}: {
  busyKey: string | null
  error: ModelUnloadError
  onUnload: (model: LoadedModelRef, name: string) => void
}) {
  const { t } = useTranslation()
  const serviceHub = useServiceHub()
  const { activeModels, loadingModel } = useAppState(
    useShallow((s) => ({
      activeModels: s.activeModels,
      loadingModel: s.loadingModel,
    }))
  )
  const providers = useModelProvider((s) => s.providers)
  const [scan, setScan] = useState<{
    providers: typeof providers
    activeModels: string[]
    rows: ModelRow[]
  } | null>(null)

  useEffect(() => {
    let cancelled = false
    const localProviders = providers.filter(isLocalEngineProvider)
    void Promise.allSettled(
      localProviders.map(async (provider) =>
        withTimeout(
          serviceHub.models().getActiveModels(provider.provider),
          5000,
          'Engine unavailable'
        )
      )
    ).then((results) => {
      if (cancelled) return
      const rows: ModelRow[] = []
      results.forEach((result, index) => {
        const providerName = localProviders[index].provider
        if (result.status === 'fulfilled') {
          for (const modelId of new Set(result.value ?? []))
            rows.push({ modelId, providerName, available: true })
        } else {
          // A failed engine query must never make an active model look unloaded.
          for (const modelId of activeModels) {
            if (
              localProviders[index].models.some((model) => model.id === modelId)
            )
              rows.push({ modelId, providerName, available: false })
          }
        }
      })
      for (const modelId of activeModels) {
        if (
          !rows.some((row) => row.modelId === modelId) &&
          !providers.some((provider) =>
            provider.models.some((model) => model.id === modelId)
          )
        )
          rows.push({ modelId, providerName: '', available: false })
      }
      setScan({ providers, activeModels, rows })
    })
    return () => {
      cancelled = true
    }
  }, [providers, activeModels, serviceHub])

  const rows =
    scan?.providers === providers && scan.activeModels === activeModels
      ? scan.rows
      : null
  return (
    <div className="resource-detail-section">
      <h3 className="text-xs font-medium text-muted-foreground">
        {t('common:resources.loadedModels')}
      </h3>
      {rows === null ? (
        <p className="text-sm text-muted-foreground">
          {t('common:resources.checkingModels')}
        </p>
      ) : rows.length ? (
        <ul className="resource-model-list max-h-48 space-y-2 overflow-y-auto text-sm">
          {rows.map((row) => {
            const key = modelStopKey(row.providerName, row.modelId)
            const provider = providers.find(
              (candidate) => candidate.provider === row.providerName
            )
            const name =
              provider?.models.find((model) => model.id === row.modelId)
                ?.name || row.modelId
            const unloading = busyKey === key
            const disabled =
              Boolean(busyKey) || Boolean(loadingModel) || !row.available
            const label = unloading
              ? t('common:resources.unloadingModel', { model: name })
              : t('common:resources.unloadModel', { model: name })
            const hint = unloading
              ? label
              : !row.available
                ? t('common:resources.engineUnavailable')
                : loadingModel
                  ? t('common:resources.waitForLoad')
                  : label
            const duplicated = rows.some(
              (other) =>
                other.modelId === row.modelId &&
                other.providerName !== row.providerName
            )
            return (
              <li
                key={key}
                className="resource-model-row"
                data-loaded-model={key}
              >
                <div className="min-w-0 flex-1">
                  <span
                    className="line-clamp-2 [overflow-wrap:anywhere]"
                    title={name}
                  >
                    {name}
                  </span>
                  {duplicated && (
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {getProviderTitle(row.providerName)}
                    </span>
                  )}
                </div>
                <ModelMemoryValue modelKey={key} />
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      className="inline-flex shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      tabIndex={disabled ? 0 : undefined}
                      aria-label={disabled ? hint : undefined}
                    >
                      <button
                        type="button"
                        className="resource-model-unload"
                        disabled={disabled}
                        aria-label={label}
                        aria-busy={unloading || undefined}
                        onClick={() => onUnload(row, name)}
                      >
                        {unloading ? (
                          <Loader2
                            size={15}
                            aria-hidden
                            className="animate-spin"
                          />
                        ) : (
                          <Power size={15} aria-hidden />
                        )}
                      </button>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top">{hint}</TooltipContent>
                </Tooltip>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t(
            loadingModel
              ? 'common:resources.loadingModel'
              : 'common:resources.noModels'
          )}
        </p>
      )}
      {loadingModel && Boolean(rows?.length) && (
        <p className="text-xs text-muted-foreground">
          {t('common:resources.loadingModel')}
        </p>
      )}
      {error &&
        rows?.some(
          (row) => modelStopKey(row.providerName, row.modelId) === error.key
        ) && (
          <p
            role="alert"
            className="text-xs leading-relaxed text-destructive [overflow-wrap:anywhere]"
          >
            {t('common:resources.unloadFailed', { model: error.name })}
          </p>
        )}
    </div>
  )
})
