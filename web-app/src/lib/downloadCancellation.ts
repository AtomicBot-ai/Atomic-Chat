import { cancelStrata, isStrataTaskId } from '@/services/strata/install'
import { cancelSplashJob, isSplashJobTask } from '@/services/splash/install'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { cancelFastFlowLmDownload } from '@/services/fastflowlm/install'
import { isFastFlowLmDownloadId } from '@/lib/fastflowlm/download-id'
import type { ServiceHub } from '@/services'
import { isAudioDownloadTaskId } from '@/lib/audio/models'
import { isDecisionDownloadTaskId } from '@/lib/decision/models'
import { isEmbeddingDownloadTaskId } from '@/lib/embedding/models'
import {
  cancelCheckpointDownload,
  isDiffusionModelDownloadTaskId,
} from '@/lib/diffusion/models'
import { isManagedDownloadId } from '@/lib/managed-engine/download-id'
import { isFoundryLocalDownloadId } from '@/lib/foundry-local/download-id'
import { isLiteRtLmDownloadId } from '@/lib/litert-lm/download-id'
import { isGeniexDownloadId } from '@/lib/geniex/download-id'
import { isDiffusionEngineTaskId } from '@/services/diffusion/engine'
import { cancelTransfer } from '@/services/diffusion/transfer'
import { cancelEngineBuildDownload } from '@/services/engine-builds/core'
import { isEngineBuildTaskId } from '@/services/engine-builds/install'
import { isEngineUpdateTaskId } from '@/services/engines/update'

export {
  clearDownloadCancellationRequested,
  wasDownloadCancellationRequested,
} from '@/lib/downloadRecovery'
import {
  dismissDownloadRecovery,
  prepareDownloadCancellation,
} from '@/lib/downloadRecovery'

/** The supervisor refuses further core calls once desktop shutdown begins. */
export function isDownloadShutdown(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /^(?:Error: )?Atomic Chat is shutting down\.(?: \[CORE_NOT_RUNNING\])?$/.test(message)
}

/** Backend and extension transports do not share one cancellation error type. */
export function isDownloadCancellationError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return (
    isDownloadShutdown(message) ||
    /abort|aborted|cancel|cancelled|canceled|stop|stopped|interrupt/i.test(
      message
    )
  )
}

export function cancelModelFileDownload(id: string, serviceHub: ServiceHub) {
  dismissDownloadRecovery(id)
  prepareDownloadCancellation(id)
  void serviceHub.models().abortDownload(id)
}

/**
 * Stop a download the way the bottom-right panel does.
 *
 * One place for the branching, so a Cancel offered anywhere else (the
 * composer's reply widget) stops the same transfer the panel would: backend
 * binaries (`llamacpp*`), MLX repos (`mlx*`) and diffusion artifacts run
 * through the download extension and are cancelled there; chat-model files
 * go through the model service's abort; managed models (`managed-*`, TensorRT-LLM and vLLM),
 * Foundry Local variants (`foundry-local-*`), LiteRT-LM variants (`litert-lm-*`),
 * GenieX models (`geniex-*`, a bundle's unpacking under the same id included),
 * decision models (`decision-*`), embedding models (`embedding-*`) and audio
 * models (`audio-model-*`) are a plain transfer of their files, stopped by task
 * id. The media engine
 * (`diffusion-backend-*`) is downloaded by the core, which stops it by task id
 * too, as are the other engine builds it installs (`engine-build-*`, MLX) and
 * every engine update it applies (`engine-update-*`).
 * The store is marked first so the row
 * can offer a resume, and so the stop event that follows is read as a cancel,
 * not a failure.
 *
 * `id` and `name` are the same string for a model download; the panel keeps
 * both because the app update row does not.
 */
export function cancelDownload(
  download: { id: string; name: string },
  serviceHub: ServiceHub
): void {
  if (isSplashJobTask(download.id)) {
    void cancelSplashJob(download.id).then(() => {
      const store = useDownloadStore.getState()
      store.removeDownload(download.id)
      store.clearPausedDownload(download.id)
      store.clearResumableDownload(download.id)
      store.removeLocalDownloadingModel(download.id)
    }).catch(console.warn)
    return
  }
  if (isDiffusionModelDownloadTaskId(download.id)) {
    void cancelCheckpointDownload(download.id, download.name).catch(
      console.warn
    )
    return
  }
  if (isStrataTaskId(download.id)) {
    void cancelStrata(download.id, download.name).catch(console.warn)
    return
  }
  if (isFastFlowLmDownloadId(download.id)) {
    void cancelFastFlowLmDownload(download.id, download.name).catch(
      console.warn
    )
    return
  }
  prepareDownloadCancellation(download.id, download.name)
  if (
    download.id.startsWith('lora:') ||
    download.id.startsWith('dspark:') ||
    isDiffusionEngineTaskId(download.id) ||
    isEngineBuildTaskId(download.id) ||
    isEngineUpdateTaskId(download.id)
  ) {
    void cancelEngineBuildDownload(download.id)
  } else if (
    isDecisionDownloadTaskId(download.id) ||
    isEmbeddingDownloadTaskId(download.id) ||
    isAudioDownloadTaskId(download.id) ||
    isManagedDownloadId(download.id) ||
    isFoundryLocalDownloadId(download.id) ||
    isLiteRtLmDownloadId(download.id) ||
    isGeniexDownloadId(download.id)
  ) {
    void cancelTransfer(download.id)
  } else if (
    download.id.startsWith('llamacpp') ||
    download.id.startsWith('mlx')
  ) {
    const downloadManager = window.core.extensionManager.getByName(
      '@janhq/download-extension'
    )
    downloadManager.cancelDownload(download.id)
  } else {
    dismissDownloadRecovery(download.id)
    void serviceHub.models().abortDownload(download.name)
  }
}
