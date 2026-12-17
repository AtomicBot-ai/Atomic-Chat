import { mlxDownloadOptions } from '@/lib/models/mlx-download'
import { EngineManager } from '@janhq/core'
import { toast } from 'sonner'

import {
  useDownloadStore,
  type DownloadRequestOrigin,
} from '@/hooks/useDownloadStore'
import {
  isDownloadCancellationError,
  wasDownloadCancellationRequested,
} from '@/lib/downloadCancellation'
import { sanitizeMlxId } from '@/lib/hub-installed'
import { isPrismGguf } from '@/lib/hub-model-engines'
import { downloadWithMlxEngine } from '@/lib/mlx-engine'
import { extractModelErrorMessage } from '@/lib/modelErrorMessage'
import { LOCAL_LLAMACPP_PROVIDER } from '@/lib/utils'
import type { ServiceHub } from '@/services'
import type { LocalModelCandidate } from '@/services/models/localScan'
import type {
  CatalogModel,
  DownloadRefusal,
  ModelQuant,
} from '@/services/models/types'
import { markSilentImport } from '@/utils/backgroundImports'

/**
 * The id an MLX catalog model is downloaded and registered under: the last
 * path segment, sanitized the MLX engine's way (dots survive).
 */
export function mlxModelId(catalog: CatalogModel): string {
  return sanitizeMlxId(
    catalog.model_name.split('/').pop() ?? catalog.model_name
  )
}

/**
 * Starts a Hub GGUF download — the quant, with its projector when the model
 * has one — the way the Hub card and the reply gate do. Returns the id the
 * download store and the panel track it by.
 */
export function startGgufCatalogDownload(
  catalog: CatalogModel,
  variant: ModelQuant,
  mmprojPath: string | undefined,
  {
    serviceHub,
    huggingfaceToken,
    requestOrigin = 'standalone',
    onRefused,
    provider,
  }: {
    serviceHub: ServiceHub
    huggingfaceToken?: string
    requestOrigin?: DownloadRequestOrigin
    provider?: string
    /** The pull refused to start (a full disk); the user was already told. */
    onRefused?: (refusal: DownloadRefusal) => void
  }
): string {
  const store = useDownloadStore.getState()
  const resume = store.resumableDownloads.has(variant.model_id)
  store.clearResumableDownload(variant.model_id)
  store.addLocalDownloadingModel(variant.model_id)
  store.setDownloadOrigin(variant.model_id, catalog.model_name, requestOrigin)
  void serviceHub
    .models()
    .pullModelWithMetadata(
      variant.model_id,
      variant.path,
      mmprojPath,
      huggingfaceToken,
      true,
      resume,
      provider ? { provider } : undefined
    )
    .then(
      (refusal) => {
        if (refusal) onRefused?.(refusal)
      },
      // The service emits the download error for DownloadManagement, including
      // an unavailable mirror. This fire-and-forget call has no second reporter.
      () => undefined
    )
  return variant.model_id
}

/**
 * Downloads an MLX catalog model through the MLX engine: the first
 * `.safetensors` file of the repository as the model, everything else beside
 * it. The same steps as `MlxModelDownloadAction`, for the setup surfaces.
 * Outside first run, a missing engine installs beside the model
 * (`downloadWithMlxEngine`).
 *
 * Resolves when both are over: `true` once the model is in and the engine
 * install, if one ran, has finished; `false` when either failed or was
 * cancelled. A failure that is not a cancellation is reported in a toast; an
 * engine that failed leaves the model downloaded, not resumable. Callers that
 * only start it `void` it.
 */
export async function startMlxCatalogDownload(
  catalog: CatalogModel,
  {
    serviceHub,
    huggingfaceToken,
    requestOrigin = 'standalone',
  }: {
    serviceHub: ServiceHub
    huggingfaceToken?: string
    requestOrigin?: DownloadRequestOrigin
  }
): Promise<boolean> {
  const store = useDownloadStore.getState()
  const mlxId = mlxModelId(catalog)
  const modelPath = `${catalog.developer}/${catalog.model_name.split('/').pop()}`
  const resume = store.resumableDownloads.has(mlxId)

  store.clearResumableDownload(mlxId)
  store.addLocalDownloadingModel(mlxId)
  store.setDownloadOrigin(mlxId, catalog.model_name, requestOrigin)

  const download = () =>
    importMlxRepository(mlxId, modelPath, resume, {
      serviceHub,
      huggingfaceToken,
      revision: catalog.revision,
    })
  return requestOrigin === 'onboarding'
    ? download()
    : downloadWithMlxEngine(download)
}

/** The model half of `startMlxCatalogDownload`: `true` once the model is in. */
async function importMlxRepository(
  mlxId: string,
  modelPath: string,
  resume: boolean,
  {
    serviceHub,
    huggingfaceToken,
    revision,
  }: { serviceHub: ServiceHub; huggingfaceToken?: string; revision?: string }
): Promise<boolean> {
  try {
    const engine = EngineManager.instance().get('mlx')
    if (!engine) throw new Error('MLX engine not found')
    const request = await mlxDownloadOptions(
      serviceHub.models(),
      mlxId,
      modelPath,
      resume,
      huggingfaceToken,
      revision
    )

    // `await` is load-bearing: without it the rejection escapes the catch and
    // the download fails with no toast and a row stuck in "downloading".
    await engine.import(mlxId, request)
    return true
  } catch (error) {
    console.error('Error downloading MLX model:', error)
    const after = useDownloadStore.getState()
    after.markResumableDownload(mlxId)
    after.removeLocalDownloadingModel(mlxId)
    after.clearDownloadOrigin(mlxId)
    if (
      wasDownloadCancellationRequested(mlxId) ||
      isDownloadCancellationError(error)
    ) {
      return false
    }
    toast.error('Failed to download MLX model', {
      description: extractModelErrorMessage(error),
    })
    return false
  }
}

/** The engine a model found on disk is imported into. */
export function providerForCandidate(
  candidate: Pick<LocalModelCandidate, 'format'> &
    Partial<Pick<LocalModelCandidate, 'id' | 'path'>>
): string {
  if (candidate.format === 'mlx') return 'mlx'
  return isPrismGguf(candidate.id ?? '', candidate.path ?? '')
    ? 'atomic-prism'
    : LOCAL_LLAMACPP_PROVIDER
}

/**
 * Adds models found on disk (LM Studio, Ollama, the Hugging Face cache) to the
 * library without loading or selecting any of them, then hands the refreshed
 * provider list to `onProviders` once every import settled — so they appear
 * even when the screen that started them has moved on.
 */
export function importCandidatesInBackground(
  candidates: readonly LocalModelCandidate[],
  {
    serviceHub,
    onProviders,
  }: {
    serviceHub: ServiceHub
    onProviders: (providers: ModelProvider[]) => void
  }
): void {
  const runnable = candidates.filter((candidate) => candidate.runnable)
  if (runnable.length === 0) return
  const imports = runnable.map((candidate) => {
    const engine = EngineManager.instance().get(providerForCandidate(candidate))
    if (!engine) return Promise.resolve()
    // Marked silent so DataProvider's import handler never auto-launches it.
    markSilentImport(candidate.id)
    return engine
      .import(candidate.id, {
        modelPath: candidate.path,
        mmprojPath: candidate.mmprojPath,
        source: candidate.source,
      })
      .catch(() => {})
  })
  void Promise.allSettled(imports).then(async () => {
    try {
      onProviders(await serviceHub.providers().getProviders())
    } catch {
      // Best-effort: a later provider refresh will surface them.
    }
  })
}
