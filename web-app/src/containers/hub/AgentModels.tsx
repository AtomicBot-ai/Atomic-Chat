import { lazy, Suspense, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import { AddCloudProviderDialog } from '@/containers/dialogs/AddCloudProviderDialog'
import { RecommendedDownloadRow } from '@/containers/RecommendedDownloadRow'
import { useAgentModelSelection } from '@/hooks/useAgentModelSelection'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useRecommendedListDownloads } from '@/hooks/useRecommendedDownloads'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { DownloadProgressRow } from '@/containers/downloads/DownloadProgressRow'
import { useRetryDownload } from '@/containers/downloads/useDownloadResultRows'
import { dismissResult, useDownloadResults } from '@/hooks/useDownloadResults'
import { useServiceHub } from '@/hooks/useServiceHub'
import { cancelDownload } from '@/lib/downloadCancellation'
import { downloadActions, pauseDownload } from '@/lib/downloadControls'
import { resumeDownload } from '@/lib/downloadResume'
import { hubSupportsTools } from '@/lib/hub-model-facts'
import { LLAMACPP_PROVIDERS, quantModelIds } from '@/lib/hub-installed'
import { agentChoices } from '@/lib/pi/agent-model'
import { getProviderTitle } from '@/lib/utils'
import { AgentCatalogContext } from './AgentCatalogContext'

const Catalog = lazy(() =>
  import('@/routes/hub').then(({ EmbeddedHub }) => ({ default: EmbeddedHub }))
)

function LocalOptions({ providers }: { providers: ModelProvider[] }) {
  const { t } = useTranslation()
  const { items } = useRecommendedListDownloads()
  const { downloads, pausedDownloads, downloadOriginByModelId } =
    useDownloadStore()
  const results = useDownloadResults((state) => state.results)
  const serviceHub = useServiceHub()
  const retry = useRetryDownload()
  const installed = new Set(
    providers
      .filter((p) => LLAMACPP_PROVIDERS.some((name) => name === p.provider))
      .flatMap((p) =>
        (p.models ?? []).filter((m) => !m.missing).map((m) => m.id)
      )
  )
  const options = items
    .filter(
      (item) =>
        hubSupportsTools({ model: item.model, pick: item }) &&
        !quantModelIds(item.model, item.variant.model_id).some((id) =>
          installed.has(id)
        )
    )
    .slice(0, 3)
  return options.map((item) => {
    const id = item.variant.model_id
    const origin = downloadOriginByModelId[id]
    const download = (!origin || origin === item.repo) && downloads[id]
    const failure = results.find((result) => result.id === id)?.failure
    const request = { id, name: id }
    if (download) {
      const actions = downloadActions(id, download.stage?.kind)
      return (
        <ul
          key={item.repo}
          className="dl-panel shrink-0 overflow-hidden rounded-xl"
        >
          <DownloadProgressRow
            {...download}
            id={id}
            name={item.title}
            bytesPerSecond={download.speed?.bytesPerSecond}
            paused={pausedDownloads.has(id)}
            pausable={actions.pausable}
            onPause={() => pauseDownload(request, serviceHub)}
            onResume={() => resumeDownload(request, { serviceHub, t })}
            onCancel={
              actions.canCancel
                ? () => cancelDownload(request, serviceHub)
                : undefined
            }
          />
        </ul>
      )
    }
    if (
      failure?.target.kind === 'model' &&
      failure.target.origin === item.repo
    ) {
      return (
        <ul
          key={item.repo}
          className="dl-panel shrink-0 overflow-hidden rounded-xl"
        >
          <DownloadProgressRow
            id={id}
            name={item.title}
            progress={0}
            current={0}
            total={0}
            failure={failure.reason}
            onRetry={() => void retry(id, failure.target)}
            onCancel={() => dismissResult(id)}
          />
        </ul>
      )
    }
    return (
      <RecommendedDownloadRow
        key={item.repo}
        item={item}
        hero={false}
        disabled={item.fit === 'wont_load'}
        onDownload={() => item.start()}
      />
    )
  })
}

export default function AgentModels({
  onClose,
  onChat,
}: {
  onClose: () => void
  onChat?: () => void
}) {
  const { t } = useTranslation()
  const providers = useModelProvider((s) => s.providers)
  const selected = useModelProvider((s) => s.selectedModel)
  const preferred = useModelProvider((s) => s.selectedProvider)
  const [cloud, setCloud] = useState(false)
  const [catalog, setCatalog] = useState(false)
  const [quants] = useState(() => new Map<string, string>())
  const { busy, error, select } = useAgentModelSelection()
  const choices = agentChoices(providers, preferred)

  function renderUseButton(provider: string, modelId: string) {
    return (
      <Button
        size="sm"
        disabled={busy}
        onClick={async () => {
          if (await select(provider, modelId)) onClose()
        }}
      >
        {t('hub:agent.use')}
      </Button>
    )
  }

  function installedAction(ids: readonly string[], engines: readonly string[]) {
    const match = choices.find(
      ({ provider, model }) =>
        engines.includes(provider.provider) && ids.includes(model.id)
    )
    if (match) return renderUseButton(match.provider.provider, match.model.id)
    const installed = providers.some(
      (provider) =>
        engines.includes(provider.provider) &&
        provider.models.some(
          (model) => !model.missing && ids.includes(model.id)
        )
    )
    return installed ? (
      <span role="status" className="text-xs text-muted-foreground">
        {t('hub:agent.unavailable')}
      </span>
    ) : null
  }

  if (cloud)
    return (
      <AddCloudProviderDialog
        open
        onOpenChange={setCloud}
        onKeySaved={() => setCloud(false)}
        duringOnboarding={false}
      />
    )

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className={
          'grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-3 overflow-hidden rounded-2xl border-0 ' +
          (catalog
            ? 'h-[85dvh] sm:max-w-5xl lg:max-w-5xl xl:max-w-5xl'
            : 'sm:max-w-xl lg:max-w-xl xl:max-w-xl')
        }
      >
        <DialogTitle className="pr-6">{t('hub:agent.title')}</DialogTitle>
        <DialogDescription className="min-w-0 break-words">
          {selected &&
            !selected.capabilities?.includes('tools') &&
            t('hub:agent.unsupported', { name: selected.name || selected.id }) +
              ' '}
          {t('hub:agent.draft')}
        </DialogDescription>
        {catalog ? (
          <div className="min-h-0 min-w-0 [&>div]:h-full">
            <Suspense fallback={<p role="status">{t('common:loading')}</p>}>
              <AgentCatalogContext.Provider value={{ quants, installedAction }}>
                <Catalog agent />
              </AgentCatalogContext.Provider>
            </Suspense>
          </div>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-col gap-2 overflow-auto p-1 text-sm">
            {choices.length > 0 && (
              <h3 className="font-medium">{t('hub:agent.ready')}</h3>
            )}
            {choices.map(({ model, provider, remote }) => (
              <div
                key={JSON.stringify([provider.provider, model.id])}
                className="flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-4 py-2.5"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium" title={model.id}>
                    {model.name || model.id}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {remote ? t('hub:agent.remote') : t('hub:agent.local')} ·{' '}
                    {getProviderTitle(provider.provider)}
                  </p>
                </div>
                {renderUseButton(provider.provider, model.id)}
              </div>
            ))}
            <h3 className="mt-1 font-medium">{t('hub:agent.download')}</h3>
            <LocalOptions providers={providers} />
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setCatalog(true)}
            >
              {t('hub:agent.browse')}
            </Button>
            <div className="flex items-center gap-3 rounded-xl bg-muted/50 px-4 py-2.5">
              <div className="min-w-0">
                <p className="font-medium">{t('hub:agent.cloud')}</p>
                <p className="text-xs text-muted-foreground">
                  {t('hub:agent.privacy')}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => setCloud(true)}
              >
                {t('hub:agent.connect')}
              </Button>
            </div>
          </div>
        )}
        <div>
          {busy && (
            <p role="status" className="mb-2 text-sm">
              {t('common:loading')}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="mb-2 max-h-20 overflow-auto break-words text-sm text-destructive"
            >
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {catalog ? (
              <Button variant="secondary" onClick={() => setCatalog(false)}>
                {t('common:back')}
              </Button>
            ) : (
              <>
                {onChat && (
                  <Button variant="ghost" disabled={busy} onClick={onChat}>
                    {t('hub:agent.chat')}
                  </Button>
                )}
                <Button variant="secondary" onClick={onClose}>
                  {t('common:cancel')}
                </Button>
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
