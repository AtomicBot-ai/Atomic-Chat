import { EngineManager } from '@janhq/core'
import { toast } from 'sonner'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import {
  dismissResult,
  recordFailure,
  type RetryTarget,
} from '@/hooks/useDownloadResults'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import {
  isDownloadCancellationError,
  wasDownloadCancellationRequested,
} from '@/lib/downloadCancellation'
import { downloadWithMlxEngine } from '@/lib/mlx-engine'
import type { ServiceHub } from '@/services'
import { mlxDownloadOptions } from './mlx-download'

/** Retry the same revision and file tree even after its Hub card unmounts. */
export function startMlxDownload(
  serviceHub: ServiceHub,
  id: string,
  target: Extract<RetryTarget, { kind: 'mlx' }>
) {
  return downloadWithMlxEngine(async () => {
    const store = useDownloadStore.getState()
    dismissResult(id)
    store.clearResumableDownload(id)
    store.addLocalDownloadingModel(id)
    store.setDownloadOrigin(id, target.repo, 'standalone', 'mlx')
    let resume = target.resume
    try {
      const engine = EngineManager.instance().get('mlx')
      if (!engine) throw new Error('MLX engine not found')
      const request = await mlxDownloadOptions(
        serviceHub.models(),
        id,
        target.repo,
        resume,
        useGeneralSetting.getState().huggingfaceToken,
        target.revision
      )
      // Only a prepared request has an immutable tree to resume.
      resume = true
      await engine.import(id, request)
      return true
    } catch (error) {
      if (resume) store.markResumableDownload(id)
      store.removeLocalDownloadingModel(id)
      store.clearDownloadOrigin(id)
      if (
        wasDownloadCancellationRequested(id) ||
        isDownloadCancellationError(error)
      )
        return false
      const message = error instanceof Error ? error.message : String(error)
      recordFailure(id, message, { ...target, resume })
      toast.error('Failed to download MLX model', { description: message })
      return false
    }
  })
}
