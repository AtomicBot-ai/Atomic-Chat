import { useCallback, useMemo } from 'react'
import { toast } from 'sonner'
import { readAtomicDownloadPlan } from '@janhq/core'

import {
  isVoiceModel,
  voiceModelDownloadBytes,
  voiceModelSources,
  VOICE_MODEL_ID,
  VOICE_PROVIDER,
} from '@/constants/voice'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  isDownloadCancellationError,
  cancelModelFileDownload,
  wasDownloadCancellationRequested,
} from '@/lib/downloadCancellation'
import { deleteLocalModel } from '@/lib/model-deletion'
import { releaseVoiceEngine } from '@/lib/voice/engine'
import { markSilentImport } from '@/utils/backgroundImports'

export type VoiceModelState = {
  installed: boolean
  downloading: boolean
  /** 0..1 */
  progress: number
  /** Bytes transferred so far, when the download reports them. */
  currentBytes: number
  totalBytes: number
  download: () => Promise<void>
  cancelDownload: () => void
  remove: () => Promise<void>
}

/**
 * Everything the UI needs to know about the voice model.
 *
 * Purely derived — the model list lives in `useModelProvider` and progress in
 * `useDownloadStore`, so this hook owns no state of its own and both the setup
 * dialog and the settings panel stay in sync for free.
 */
export function useVoiceModel(): VoiceModelState {
  const { t } = useTranslation()
  const serviceHub = useServiceHub()

  const providers = useModelProvider((state) => state.providers)
  const downloads = useDownloadStore((state) => state.downloads)
  const localDownloadingModels = useDownloadStore(
    (state) => state.localDownloadingModels
  )
  const resumableDownloads = useDownloadStore(
    (state) => state.resumableDownloads
  )
  const addLocalDownloadingModel = useDownloadStore(
    (state) => state.addLocalDownloadingModel
  )
  const removeLocalDownloadingModel = useDownloadStore(
    (state) => state.removeLocalDownloadingModel
  )
  const clearResumableDownload = useDownloadStore(
    (state) => state.clearResumableDownload
  )
  const clearDeletedModel = useModelProvider((state) => state.clearDeletedModel)
  const markResumableDownload = useDownloadStore(
    (state) => state.markResumableDownload
  )
  const huggingfaceToken = useGeneralSetting((state) => state.huggingfaceToken)

  const installed = useMemo(
    () =>
      providers.some(
        (provider) =>
          provider.provider === VOICE_PROVIDER &&
          provider.models.some((model) => isVoiceModel(model))
      ),
    [providers]
  )

  const progressEntry = downloads[VOICE_MODEL_ID]
  const downloading =
    localDownloadingModels.has(VOICE_MODEL_ID) || Boolean(progressEntry)

  const download = useCallback(async () => {
    // A previous removal tombstoned this id — lift it, or the finished
    // download never re-registers the model in the provider list.
    clearDeletedModel(VOICE_MODEL_ID)
    clearResumableDownload(VOICE_MODEL_ID)
    addLocalDownloadingModel(VOICE_MODEL_ID)
    // Without this, `DataProvider`'s onModelImported handler would switch the
    // active chat model to Voxtral the moment the download lands.
    markSilentImport(VOICE_MODEL_ID)

    try {
      const resume = resumableDownloads.has(VOICE_MODEL_ID)
      const saved = resume
        ? readAtomicDownloadPlan(`request:${VOICE_PROVIDER}/${VOICE_MODEL_ID}`)
        : undefined
      if (resume && !saved)
        throw new Error(
          'This download has no recorded model plan. Start a new download; partial files were kept.'
        )
      const sources = saved ? undefined : voiceModelSources()
      const modelPath = saved?.files[0]?.url ?? sources!.model.url
      const projectorPath = saved
        ? saved.files.find((file) => file.purpose === 'projector')?.url
        : sources!.projector.url
      await serviceHub
        .models()
        .pullModelWithMetadata(
          VOICE_MODEL_ID,
          modelPath,
          projectorPath,
          huggingfaceToken,
          false,
          resume,
          { provider: VOICE_PROVIDER }
        )
    } catch (error) {
      // If the pull rejects before any DownloadEvent fires, the global listener
      // never clears `localDownloadingModels` and the button sticks.
      removeLocalDownloadingModel(VOICE_MODEL_ID)
      markResumableDownload(VOICE_MODEL_ID)
      // Cancel rejects the pull too ("Download cancelled"). The download
      // listener has already said "Download cancelled" by then, so a failure
      // toast on top read as if the cancel had broken something. The request
      // flag alone is not enough: that listener clears it before the rejection
      // gets here, so the error text is checked as well.
      if (
        wasDownloadCancellationRequested(VOICE_MODEL_ID) ||
        isDownloadCancellationError(error)
      ) {
        return
      }
      console.error('[voice] voice model download failed:', error)
      toast.error(t('common:voiceInput.setup.model.failed'), {
        description: error instanceof Error ? error.message : String(error),
      })
    }
  }, [
    addLocalDownloadingModel,
    clearDeletedModel,
    clearResumableDownload,
    huggingfaceToken,
    markResumableDownload,
    removeLocalDownloadingModel,
    resumableDownloads,
    serviceHub,
    t,
  ])

  const cancelDownload = useCallback(() => {
    cancelModelFileDownload(VOICE_MODEL_ID, serviceHub)
  }, [serviceHub])

  const remove = useCallback(async () => {
    // An imported voice model is registered under its own id; delete the entry
    // dictation actually found, falling back to the downloaded one.
    const modelId =
      providers
        .find((provider) => provider.provider === VOICE_PROVIDER)
        ?.models.find((model) => isVoiceModel(model))?.id ?? VOICE_MODEL_ID
    // Stop the server before deleting the files it has mmapped.
    await releaseVoiceEngine()
    // Not `models().deleteModel()`: that erases the files but leaves the model
    // in the provider list, so `installed` stayed true and both the settings
    // card and the setup dialog kept showing "Installed" after a removal.
    await deleteLocalModel(serviceHub, modelId, VOICE_PROVIDER)
  }, [providers, serviceHub])

  return {
    installed,
    downloading,
    progress: progressEntry?.progress ?? 0,
    currentBytes: progressEntry?.current ?? 0,
    totalBytes: progressEntry?.total || voiceModelDownloadBytes(),
    download,
    cancelDownload,
    remove,
  }
}
