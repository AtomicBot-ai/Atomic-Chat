import { Button } from '@/components/ui/button'
import { route } from '@/constants/routes'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n'
import { DeleteModelAction } from '@/containers/hub/DeleteModelAction'
import { LargeModelWarningDialog } from '@/containers/hub/LargeModelWarningDialog'
import { cancelModelFileDownload } from '@/lib/downloadCancellation'
import {
  findInstalledLocalModel,
  MLX_PROVIDER,
  mlxModelIds,
} from '@/lib/hub-installed'
import { CatalogModel } from '@/services/models/types'
import { cn } from '@/lib/utils'
import { startMlxDownload } from '@/lib/models/start-mlx-download'
import { useMlxEngineInstallStore } from '@/services/engine-builds/mlx'
import { switchToModel } from '@/utils/switchModel'
import { IconLoader2, IconX } from '@/components/icons/tabler'
import { DownloadEvent, events } from '@janhq/core'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'

export const MlxModelDownloadAction = memo(
  ({
    model,
    deletable = false,
    warnTooLarge = false,
  }: {
    model: CatalogModel
    // Offer a trash button next to "New chat" once the repo is on disk.
    deletable?: boolean
    // The hardware-fit estimate calls this repo too large for the device:
    // Download asks first instead of starting (see LargeModelWarningDialog).
    warnTooLarge?: boolean
  }) => {
    const serviceHub = useServiceHub()
    const { t } = useTranslation()

    const navigate = useNavigate()

    // `justDownloaded` is set by the download-success event: the provider list
    // is only re-listed a moment later, and the button must flip immediately.
    const [justDownloaded, setDownloaded] = useState(false)
    const [warningOpen, setWarningOpen] = useState(false)

    const { downloads, localDownloadingModels, resumableDownloads } =
      useDownloadStore()

    // Construct the model ID - use just the sanitized model name if developer is same as org
    // e.g., "mlx-community/Qwen3-VL-2B-Thinking-4bit" -> "Qwen3-VL-2B-Thinking-4bit"
    const modelName = model.model_name.split('/').pop() ?? model.model_name
    const modelId = sanitizeModelId(modelName)

    const downloadProcesses = useMemo(
      () =>
        Object.values(downloads).map((download) => ({
          id: download.name,
          name: download.name,
          progress: download.progress,
          current: download.current,
          total: download.total,
        })),
      [downloads]
    )

    const isDownloading =
      localDownloadingModels.has(modelId) ||
      downloadProcesses.some((e) => e.id === modelId)

    const downloadProgress =
      downloadProcesses.find((e) => e.id === modelId)?.progress || 0

    // Read the MLX provider reactively so the row reflects a download or a
    // deletion that happened elsewhere in the app.
    const providers = useModelProvider((state) => state.providers)
    const installed = useMemo(
      () =>
        findInstalledLocalModel(providers, mlxModelIds(model), [MLX_PROVIDER]),
      [providers, model]
    )
    const isDownloaded = installed !== null || justDownloaded
    // The engine the model runs on is still installing: a chat started now
    // would only fail to load it.
    const engineInstalling = useMlxEngineInstallStore(
      (state) => state.installing
    )

    // The id the engine registered (with or without the developer prefix).
    const downloadedModelId = installed?.modelId ?? modelId

    // Listen for download success
    useEffect(() => {
      const onDownloadSuccess = (state: { modelId: string }) => {
        if (state.modelId === modelId) {
          setDownloaded(true)
        }
      }
      events.on(
        DownloadEvent.onFileDownloadAndVerificationSuccess,
        onDownloadSuccess
      )
      return () => {
        events.off(
          DownloadEvent.onFileDownloadAndVerificationSuccess,
          onDownloadSuccess
        )
      }
    }, [modelId])

    const handleUseModel = useCallback(() => {
      useModelProvider.getState().selectModelProvider('mlx', downloadedModelId)
      switchToModel({
        modelId: downloadedModelId,
        providerName: 'mlx',
        serviceHub,
      }).catch((error) => {
        console.error('[MlxModelDownloadAction] switchToModel failed:', error)
      })
      navigate({
        to: route.home,
        params: {},
        search: {
          threadModel: {
            id: downloadedModelId,
            provider: 'mlx',
          },
        },
      })
    }, [navigate, downloadedModelId, serviceHub])

    const handleDownloadMlxModel = useCallback(
      () =>
        startMlxDownload(serviceHub, modelId, {
          kind: 'mlx',
          repo: model.developer
            ? `${model.developer}/${modelName}`
            : model.model_name,
          revision: model.revision,
          resume: resumableDownloads.has(modelId),
        }),
      [serviceHub, model, modelId, modelName, resumableDownloads]
    )

    const requestDownload = useCallback(() => {
      if (warnTooLarge) {
        setWarningOpen(true)
        return
      }
      void handleDownloadMlxModel()
    }, [warnTooLarge, handleDownloadMlxModel])

    const handleCancelDownload = useCallback(() => {
      cancelModelFileDownload(modelId, serviceHub)
    }, [modelId, serviceHub])

    return (
      <div className="flex items-center">
        {isDownloading && !isDownloaded && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleCancelDownload}
            title={t('common:cancelDownload')}
            aria-label={t('common:cancelDownload')}
            className="group relative w-24 justify-center overflow-hidden font-semibold"
          >
            <span
              aria-hidden
              className="absolute inset-y-0 left-0 z-0 bg-primary/20 transition-[width] duration-200"
              style={{ width: `${Math.round(downloadProgress * 100)}%` }}
            />
            <span className="relative z-1 tabular-nums transition-opacity group-hover:opacity-0">
              {Math.round(downloadProgress * 100)}%
            </span>
            <span className="absolute inset-0 z-1 flex items-center justify-center opacity-0 transition-opacity group-hover:opacity-100">
              <IconX size={14} />
            </span>
          </Button>
        )}
        {isDownloaded ? (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="default"
              size="sm"
              onClick={handleUseModel}
              disabled={engineInstalling}
              aria-busy={engineInstalling}
              title={
                engineInstalling
                  ? t('settings:mlxEngine.installingEngine')
                  : undefined
              }
              className="relative"
              data-test-id={`hub-model-${modelId}`}
            >
              {/* Transparent while the engine installs: the label keeps the
                  button's width and its name. */}
              <span className={cn(engineInstalling && 'opacity-0')}>
                {t('hub:newChat')}
              </span>
              {engineInstalling && (
                <span className="absolute inset-0 flex items-center justify-center">
                  <IconLoader2 size={14} className="animate-spin" aria-hidden />
                </span>
              )}
            </Button>
            {deletable && installed && (
              <DeleteModelAction
                modelId={installed.modelId}
                provider={installed.provider}
                onDeleted={() => setDownloaded(false)}
              />
            )}
          </div>
        ) : (
          <Button
            data-test-id={`hub-model-${modelId}`}
            variant="default"
            size="sm"
            onClick={requestDownload}
            className={cn(isDownloading && 'hidden')}
          >
            {t('hub:download')}
          </Button>
        )}
        <LargeModelWarningDialog
          open={warningOpen}
          onOpenChange={setWarningOpen}
          onConfirm={() => {
            setWarningOpen(false)
            void handleDownloadMlxModel()
          }}
        />
      </div>
    )
  }
)

// Helper function to sanitize model ID
function sanitizeModelId(id: string): string {
  return id.replace(/\s+/g, '-').replace(/[^a-zA-Z0-9\-_./]/g, '')
}
