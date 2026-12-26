import { pauseStrata, isStrataTaskId } from '@/services/strata/install'
import { isSplashJobTask, pauseSplashJob } from '@/services/splash/install'
import { pauseFastFlowLmDownload } from '@/services/fastflowlm/install'
import { isFastFlowLmDownloadId } from '@/lib/fastflowlm/download-id'
import type { ServiceHub } from '@/services'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { isAudioDownloadTaskId } from '@/lib/audio/models'
import { isDecisionDownloadTaskId } from '@/lib/decision/models'
import { isDiffusionModelDownloadTaskId } from '@/lib/diffusion/models'
import { isEmbeddingDownloadTaskId } from '@/lib/embedding/models'
import { isFoundryLocalDownloadId } from '@/lib/foundry-local/download-id'
import { isLiteRtLmDownloadId } from '@/lib/litert-lm/download-id'
import { isGeniexDownloadId } from '@/lib/geniex/download-id'
import { isManagedDownloadId } from '@/lib/managed-engine/download-id'
import { isDiffusionEngineTaskId } from '@/services/diffusion/engine'
import { cancelTransfer } from '@/services/diffusion/transfer'
import { isEngineBuildTaskId } from '@/services/engine-builds/install'
import { isEngineUpdateTaskId } from '@/services/engines/update'

/**
 * Whether a download can be paused and resumed later. Shared by the download
 * panel and the first-run flow, so both offer Pause on the same rows.
 *
 * ATO-154: pause/resume is only offered for resumable model (GGUF) downloads.
 * Backend-binary downloads (`llamacpp*`) and MLX repos (`mlx-community/*`,
 * which start with `mlx`) get cancel-only, matching Jan's gating.
 * Decision and embedding models resume from their Hub or settings card,
 * not from here, and audio models from their row in the Audios model list.
 * Engine updates (`engine-update-*`) are the core's to stop, cancel-only.
 * Managed models are cancel-only too: Download again in the Hub resumes
 * from the files on disk (change add-tensorrt-llm-model-hub, design D6);
 * so are Foundry Local variants (change add-foundry-local), LiteRT-LM ones
 * (change add-litert-lm-runtime) and GenieX models (change add-geniex-runtime).
 */
export function isSplashTransferStage(stage?: string): boolean {
  return !stage || !['splash-queued', 'splash-preparing', 'splash-publishing', 'splash-confirmation'].includes(stage)
}

export function downloadActions(id: string, stage?: string) {
  const canCancel = stage !== 'splash-publishing' && stage !== 'installing'
  return { canCancel, pausable: canCancel && stage !== 'splash-confirmation' && isPausableDownload(id) }
}

export function isPausableDownload(id: string): boolean {
  if (useDownloadStore.getState().mlxDownloads?.has(id)) return false
  if (isSplashJobTask(id)) {
    const stage = useDownloadStore.getState().downloads[id]?.stage?.kind
    return isSplashTransferStage(stage)
  }
  return (
    !id.startsWith('lora:') &&
    !id.startsWith('dspark:') &&
    !id.startsWith('llamacpp') &&
    !isDiffusionEngineTaskId(id) &&
    !isEngineBuildTaskId(id) &&
    !isEngineUpdateTaskId(id) &&
    !id.startsWith('mlx') &&
    !isDecisionDownloadTaskId(id) &&
    !isEmbeddingDownloadTaskId(id) &&
    !isAudioDownloadTaskId(id) &&
    !isManagedDownloadId(id) &&
    !isFoundryLocalDownloadId(id) &&
    !isLiteRtLmDownloadId(id) &&
    !isGeniexDownloadId(id)
  )
}

/**
 * Stops a download so that it can be resumed: the row stays, marked paused
 * and resumable, and the transfer is aborted. `resumeDownload`
 * (`lib/downloadResume`) picks it up again.
 */
export function pauseDownload(
  download: { id: string; name: string },
  serviceHub: ServiceHub
): void {
  if (isSplashJobTask(download.id)) {
    void pauseSplashJob(download.id).catch(console.warn)
    return
  }
  const { markPausedDownload, markResumableDownload } =
    useDownloadStore.getState()
  markPausedDownload(download.id)
  markResumableDownload(download.id)
  if (download.id !== download.name) {
    markPausedDownload(download.name)
    markResumableDownload(download.name)
  }
  if (isStrataTaskId(download.id)) {
    void pauseStrata(download.id).catch(console.warn)
  } else if (isFastFlowLmDownloadId(download.id)) {
    void pauseFastFlowLmDownload(download.id).catch(console.warn)
  } else if (isDiffusionModelDownloadTaskId(download.id)) {
    void cancelTransfer(download.id)
  } else {
    void serviceHub.models().abortDownload(download.name)
  }
}
