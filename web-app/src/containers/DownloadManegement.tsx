import { useOnboardingStore } from '@/stores/onboarding-store'
import { AUDIO_ENGINE_ID } from '@/services/audio/types'
import { diffusionDownloadTaskId } from '@/lib/diffusion/models'
import { getProviderTitle } from '@/lib/utils'
import { showDownloadAccessError } from '@/lib/downloadAccessError'
import { isStrataTaskId } from '@/services/strata/install'
import { collectUnusedSplashDrafts, isSplashJobTask, listSplashJobs, splashJobIdFromTask, splashJobTask, type SplashJob } from '@/services/splash/install'
import { isFastFlowLmDownloadId } from '@/lib/fastflowlm/download-id'
import {
  useDownloadStore,
  type DownloadProgressProps,
  type DownloadStage,
  type SharedDraftProgress,
} from '@/hooks/useDownloadStore'
import { useProxyConfig } from '@/hooks/useProxyConfig'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useModelProvider } from '@/hooks/useModelProvider'
import { DownloadEvent, DownloadState, events } from '@janhq/core'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { toast } from 'sonner'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useNavigate } from '@tanstack/react-router'
import { listen } from '@tauri-apps/api/event'
import { route } from '@/constants/routes'
import { DownloadPanel } from '@/containers/downloads/DownloadPanel'
import type { DownloadRowProps } from '@/containers/downloads/DownloadProgressRow'
import {
  cancelDownload,
  clearDownloadCancellationRequested,
  isDownloadCancellationError,
  isDownloadShutdown,
  wasDownloadCancellationRequested,
} from '@/lib/downloadCancellation'
import {
  averageBytesPerSecond,
  classifyDownloadFailure,
  downloadKind,
  finalizeDownloadOnce,
  markModelDownloaded,
  normalizeModelId,
  parseHttpStatus,
  quantFromModelId,
  scrubPii,
  sizeBucket,
  takeDownloadDuration,
} from '@/lib/telemetry'
import { queuedCapture } from '@/lib/telemetry-queue'
import { captureHandledError } from '@/lib/sentry'
import { resumeDownload } from '@/lib/downloadResume'
import { useDownloadResultRows } from '@/containers/downloads/useDownloadResultRows'
import { ggufMatchIds, mlxMatchIds } from '@/lib/onboarding/jobs'
import { recordFailure, recordReady } from '@/hooks/useDownloadResults'
import { downloadActions, pauseDownload } from '@/lib/downloadControls'
import { engineDownloadLabel } from '@/lib/engineDownloadLabel'
import { bindInterruptedDownloads } from '@/lib/interrupted-downloads'
import {
  decisionDownloadTaskId,
  isDecisionDownloadTaskId,
} from '@/lib/decision/models'
import {
  embeddingDownloadTaskId,
  isEmbeddingDownloadTaskId,
} from '@/lib/embedding/models'
import { resolveAudioDownloadTaskId } from '@/lib/audio/models'
import { isManagedDownloadId } from '@/lib/managed-engine/download-id'
import { isFoundryLocalDownloadId } from '@/lib/foundry-local/download-id'
import { isLiteRtLmDownloadId } from '@/lib/litert-lm/download-id'
import { isGeniexDownloadId } from '@/lib/geniex/download-id'
import { useAudioGenerationStore } from '@/stores/audio-generation-store'
import { useDecisionStore } from '@/stores/decision-store'
import { useEmbeddingStore } from '@/stores/embedding-store'
import { useImageGenerationStore } from '@/stores/image-generation-store'
import { notifyUnlessWatching } from '@/lib/notifications'
import {
  describeDiffusionDownloadToast,
  describeFinishedDownload,
} from '@/lib/downloadNotification'
import type { AudioCatalog } from '@/services/audio-catalog-registry'
import type { DecisionCatalog } from '@/services/decision-catalog-registry'
import type { DiffusionCatalog } from '@/services/diffusion-catalog-registry'
import type { EmbeddingCatalog } from '@/services/embedding-catalog-registry'

/**
 * ATO-109: emit the terminal `model_download` event. Deduplicated so the two
 * success events don't double-count. PII contract: only ids/enums/buckets.
 */
function captureDownloadTerminal(
  status: 'completed' | 'failed' | 'cancelled',
  id: string,
  opts: {
    downloadType?: string
    error?: string
    totalBytes?: number
    /** The store's row, for handlers that remove it before reporting. */
    transfer?: DownloadProgressProps
  } = {}
): void {
  if (!finalizeDownloadOnce(id)) return

  // The extensions' terminal events carry no byte counts, so the size used to
  // come from `state.size` and was always missing: every terminal event of the
  // 30 days to 2026-09-29 read `size_bucket: 'unknown'`. The store's row has
  // the total, and what the run did on the way.
  const transfer = opts.transfer ?? useDownloadStore.getState().downloads[id]
  const totalBytes = opts.totalBytes || transfer?.total

  const kind = downloadKind(id, opts.downloadType)
  if (status === 'completed' && kind === 'model') {
    markModelDownloaded(id)
  }

  try {
    queuedCapture('model_download', {
      // NOT `status` — that name is globally typed numeric in PostHog by
      // `api_server_request.status` (an HTTP code), so string values read back
      // as null. See the same note in `switchModel.ts`.
      download_status: status,
      download_kind: kind,
      model_id: normalizeModelId(id),
      quant: quantFromModelId(id),
      size_bucket: sizeBucket(totalBytes),
      duration_ms: takeDownloadDuration(id),
      avg_bytes_per_second: averageBytesPerSecond(transfer),
      stall_count: transfer?.stalls ?? 0,
      retry_count: transfer?.retries ?? 0,
      failure_reason:
        status === 'completed'
          ? undefined
          : classifyDownloadFailure(opts.error),
      http_status: parseHttpStatus(opts.error),
    })
  } catch (telemetryError) {
    console.debug('model_download terminal telemetry failed:', telemetryError)
  }
}

type RowNameSources = {
  origins: Record<string, string>
  decisionCatalog: DecisionCatalog
  embeddingCatalog: EmbeddingCatalog
  audioCatalog: AudioCatalog
}

/**
 * What the panel calls a download. A managed model's id spells its repository
 * with `_`; the Hub's Download recorded the repository itself as the
 * download's origin. A decision, embedding or audio model's task id is its
 * catalog id behind a prefix: the row shows the model's name instead.
 */
function downloadRowName(
  id: string,
  { origins, decisionCatalog, embeddingCatalog, audioCatalog }: RowNameSources
): string {
  return (
    (isManagedDownloadId(id) && origins[id]) ||
    (isFoundryLocalDownloadId(id) && origins[id]) ||
    (isLiteRtLmDownloadId(id) && origins[id]) ||
    (isGeniexDownloadId(id) && origins[id]) ||
    ((isFastFlowLmDownloadId(id) || isStrataTaskId(id) || isSplashJobTask(id)) && origins[id]) ||
    (isEmbeddingDownloadTaskId(id) &&
      embeddingCatalog.models.find(
        (model) => embeddingDownloadTaskId(model.id) === id
      )?.name) ||
    (isDecisionDownloadTaskId(id) &&
      decisionCatalog.models.find(
        (model) => decisionDownloadTaskId(model.id) === id
      )?.name) ||
    resolveAudioDownloadTaskId(audioCatalog, id)?.model.name ||
    id
  )
}

/**
 * OS notification for a finished download. A model is announced whether or
 * not the window has focus: it is what the user was waiting for, wherever
 * they are, the setup screen (which draws no panel) included. An engine
 * install is a step of a setup that reports its own end, so a focused window
 * keeps just its toast.
 *
 * Once per download: both success events may arrive for one, and a success
 * for a transfer that never ran (every file already on disk) says nothing.
 * `inFlight` holds the downloads that reported progress, so one whose row is
 * already gone is still announced; the row covers one that has not reported
 * bytes yet. Must run before the row and its origin are removed, which name
 * the model.
 */
function notifyDownloadFinished(
  state: DownloadState,
  inFlight: Set<string>,
  catalog: DiffusionCatalog | null,
  t: (key: string, options?: Record<string, unknown>) => string
): void {
  const id = state.modelId
  const { downloads, localDownloadingModels, downloadOriginByModelId } =
    useDownloadStore.getState()
  const ran = inFlight.delete(id)
  if (!ran && !(id in downloads) && !localDownloadingModels.has(id)) return
  const downloadType = (state as unknown as { downloadType?: string })
    .downloadType
  if (downloadKind(id, downloadType) === 'model') {
    const origin = downloadOriginByModelId[id]
    const owner = origin?.includes('/') ? origin.split('/')[0] : undefined
    const store = useDownloadStore.getState()
    const ids = store.mlxDownloads?.has(id)
      ? mlxMatchIds(owner, id)
      : ggufMatchIds(owner, id)
    recordReady(id, ids[1])
  }
  const notification = describeFinishedDownload(
    id,
    downloadType,
    catalog,
    t,
    downloadRowName(id, {
      origins: downloadOriginByModelId,
      decisionCatalog: useDecisionStore.getState().catalog,
      embeddingCatalog: useEmbeddingStore.getState().catalog,
      audioCatalog: useAudioGenerationStore.getState().catalog,
    })
  )
  if (!notification) return
  notifyUnlessWatching(
    downloadKind(id, downloadType) === 'gpu_backend',
    notification.title,
    notification.body
  )
}

export function DownloadManagement({
  hidePanel = false,
}: {
  /**
   * Keep the listeners, draw no panel: the first-run screen shows the run's
   * downloads in its own strip.
   */
  hidePanel?: boolean
} = {}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { rows: resultRows, error: selectionError } = useDownloadResultRows()
  useEffect(() => {
    if (selectionError) toast.error(selectionError)
  }, [selectionError])
  useEffect(() => {
    if (typeof IS_TAURI === 'undefined' || !IS_TAURI) return
    const unlisten = listen<string>('atomic-modelscope-fallback', ({ payload }) => {
      toast.info(t('hub:modelscopeFallback'), { id: payload })
    })
    return () => { void unlisten.then((stop) => stop()).catch(console.warn) }
  }, [t])
  const prevDownloadCount = useRef(0)
  // ATO-462 verification: how long the panel actually stayed expanded while
  // something was downloading. Accumulated here (the panel owns the collapsed
  // flag but not the download lifecycle) and reported once per download run.
  const panelTiming = useRef({
    collapsed: false,
    since: 0,
    expandedMs: 0,
    collapsedMs: 0,
    peakDownloads: 0,
  })
  // The downloads that reported progress and have not ended yet, for
  // `notifyDownloadFinished`.
  const inFlight = useRef(new Set<string>())
  const splashDrafts = useRef(new Set<string>())
  const splashJobs = useRef(new Map<string, SplashJob>())
  const serviceHub = useServiceHub()
  const splashAvailable = useModelProvider((state) => state.providers.some(({ provider }) => provider === 'splash'))
  useEffect(() => {
    if (!splashAvailable) return
    let active = true
    const rememberJob = (job: SplashJob) => {
      const task = splashJobTask(job.id)
      splashJobs.current.set(task, job)
      if (job.phase !== 'transferring' || job.running === false)
        toast.dismiss(`model-validation-started-${task}`)
      const { draft_key } = job
      if (!draft_key || splashDrafts.current.has(draft_key)) return
      splashDrafts.current.add(draft_key)
      // Splash publishes the terminal event for the job UUID, while the
      // nested downloader identifies this validation by its draft key.
      toast.dismiss(`model-validation-started-${draft_key}`)
    }
    const refreshPublishedBindings = (jobs: SplashJob[]) => {
      const state = useModelProvider.getState()
      const bindings = state.providers.find(({ provider }) => provider === 'splash')?.models ?? []
      if (!jobs.some((job) => job.phase === 'installed' && !bindings.some(({ splash }) =>
        splash?.model_id === job.model_id && splash.variant_id === job.variant_id &&
        (!job.owner || (
          splash.owner.provider === job.owner.provider && splash.owner.model_id === job.owner.model_id &&
          splash.owner.variant_id === job.owner.variant_id
        ))
      ))) return
      void serviceHub.providers().getProviders().then((providers) => {
        if (active) state.setProviders(providers)
      }).catch(console.warn)
    }
    const changed = new Set<string>()
    const unlisten = Promise.allSettled([
      listen<SplashJob>('atomic-splash-job-changed', ({ payload }) => {
        if (!active) return
        changed.add(payload.id)
        rememberJob(payload)
        refreshPublishedBindings([payload])
      }),
      listen('atomic-splash-source-removal-recovered', () => {
        if (!active) return
        void serviceHub.providers().getProviders().then((providers) => {
          if (active) useModelProvider.getState().setProviders(providers)
        }).catch(console.warn)
      }),
      listen('atomic-splash-draft-idle', () => { if (active) collectUnusedSplashDrafts() }),
      listen<{ provider?: string }>('atomic-core://session:unloaded', ({ payload }) => {
        if (active && payload.provider === 'splash') collectUnusedSplashDrafts()
      }),
    ])
    void unlisten.then(() => active ? listSplashJobs() : []).then((jobs) => {
      if (!active) return
      const store = useDownloadStore.getState()
      for (const job of jobs) {
        if (changed.has(job.id)) continue
        rememberJob(job)
        if (job.running || job.phase === 'installed' || job.phase === 'cancelled') continue
        const id = splashJobTask(job.id)
        store.setDownloadOrigin(id, job.name)
        if (!store.downloads[id]) store.updateProgress(id, 0, job.name, 0, 0)
        if (job.phase === 'awaiting-confirmation') {
          store.updateStage(id, { kind: 'splash-confirmation', attempt: 0, maxAttempts: 0 })
        } else {
          store.markPausedDownload(id)
        }
        store.markResumableDownload(id)
      }
      refreshPublishedBindings(jobs)
      collectUnusedSplashDrafts()
    }).catch(console.warn)
    return () => {
      active = false
      void unlisten.then((listeners) => {
        for (const listener of listeners) {
          if (listener.status === 'fulfilled') listener.value()
        }
      })
    }
  }, [splashAvailable, serviceHub])
  const imageCatalog = useImageGenerationStore((state) => state.catalog)
  const {
    downloads,
    updateProgress,
    updateStage,
    localDownloadingModels,
    removeDownload,
    removeLocalDownloadingModel,
    markResumableDownload,
    clearResumableDownload,
    pausedDownloads,
    clearPausedDownload,
    clearResumeParams,
    clearDownloadOrigin,
    downloadOriginByModelId,
  } = useDownloadStore()
  const decisionCatalog = useDecisionStore((s) => s.catalog)
  const embeddingCatalog = useEmbeddingStore((s) => s.catalog)
  const audioCatalog = useAudioGenerationStore((s) => s.catalog)

  // A model download that Pause, a quit or a crash stopped comes back after a
  // relaunch, paused and with its Resume (`lib/interrupted-downloads`).
  useEffect(() => bindInterruptedDownloads(), [])

  const downloadProcesses = useMemo(() => {
    const rowName = (id: string) =>
      downloadRowName(id, {
        origins: downloadOriginByModelId,
        decisionCatalog,
        embeddingCatalog,
        audioCatalog,
      })
    // Get downloads with progress data
    const downloadsWithProgress = Object.entries(downloads).map(
      ([downloadKey, download]) => {
        // Early progress events can arrive before the backend fills `name` or
        // even the mirrored `id`. The store key is still the requested model,
        // so use it rather than rendering a nameless percentage-only row.
        const modelId = isSplashJobTask(downloadKey) ? downloadKey : download.id || download.name || downloadKey
        return {
          id: modelId,
          name: rowName(modelId),
          progress: download.progress,
          current: download.current,
          total: download.total,
          bytesPerSecond: download.speed?.bytesPerSecond ?? 0,
          stage: download.stage,
          sharedDraft: download.sharedDraft,
        }
      }
    )
    const progressIds = new Set(
      downloadsWithProgress.map((download) => download.id)
    )

    // Add local downloading models that don't have progress data yet
    const localDownloadsWithoutProgress = Array.from(localDownloadingModels)
      .filter((modelId) => !progressIds.has(modelId))
      .map((modelId) => ({
        id: modelId,
        name: rowName(modelId),
        progress: 0,
        current: 0,
        total: 0,
        bytesPerSecond: 0,
        stage: undefined,
      }))

    return [...downloadsWithProgress, ...localDownloadsWithoutProgress]
  }, [
    downloads,
    localDownloadingModels,
    downloadOriginByModelId,
    decisionCatalog,
    embeddingCatalog,
    audioCatalog,
  ])

  // The app update is not counted: its progress lives in the update banner
  // itself, the one place that offered it.
  const downloadCount = downloadProcesses.length

  // ATO-462: each download run starts expanded and stays present while active;
  // a deliberate collapse lasts for that run. Measure how much of the run the
  // user actually kept expanded, which is the number this redesign should move.
  const settlePanelTiming = useCallback(() => {
    const timing = panelTiming.current
    if (!timing.since) return
    const elapsed = Date.now() - timing.since
    if (timing.collapsed) timing.collapsedMs += elapsed
    else timing.expandedMs += elapsed
    timing.since = Date.now()
  }, [])

  const onPanelCollapsedChange = useCallback(
    (collapsed: boolean) => {
      settlePanelTiming()
      panelTiming.current.collapsed = collapsed
    },
    [settlePanelTiming]
  )

  useEffect(() => {
    const prev = prevDownloadCount.current
    prevDownloadCount.current = downloadCount

    const timing = panelTiming.current
    timing.peakDownloads = Math.max(timing.peakDownloads, downloadCount)

    if (downloadCount > 0 && prev === 0) {
      timing.since = Date.now()
      timing.expandedMs = 0
      timing.collapsedMs = 0
      timing.peakDownloads = downloadCount
      return
    }

    if (downloadCount === 0 && prev > 0) {
      settlePanelTiming()
      queuedCapture('download_panel_visibility', {
        expanded_ms: Math.round(timing.expandedMs),
        collapsed_ms: Math.round(timing.collapsedMs),
        collapsed_at_end: timing.collapsed,
        peak_downloads: timing.peakDownloads,
      })
      timing.since = 0
      timing.expandedMs = 0
      timing.collapsedMs = 0
      timing.peakDownloads = 0
    }
  }, [downloadCount, settlePanelTiming])

  const onFileDownloadUpdate = useCallback(
    async (state: DownloadState) => {
      inFlight.current.add(state.modelId)
      // The downloader also emits status-only updates while its retry ladders
      // run (`stage`), which carry no byte counts. Feeding those through
      // `updateProgress` would publish 0/0 and rewind the bar (#290).
      const { stage, sharedDraft } = state as DownloadState & {
        stage?: DownloadStage
        sharedDraft?: SharedDraftProgress | null
      }
      if (stage) {
        updateStage(state.modelId, stage)
        return
      }
      updateProgress(
        state.modelId,
        state.percent,
        state.modelId,
        state.size?.transferred,
        state.size?.total,
        sharedDraft
      )
      if (state.size?.total && state.size.transferred >= state.size.total && engineDownloadLabel(state.modelId)) {
        updateStage(state.modelId, { kind: 'installing', attempt: 0, maxAttempts: 0 })
      }
    },
    [updateProgress, updateStage]
  )

  const onFileDownloadError = useCallback(
    (state: DownloadState) => {
      console.debug('onFileDownloadError', state)

      const anyState = state as unknown as {
        error?: string
        downloadType?: string
      }
      const err = anyState?.error || ''
      // Read before the row is removed below; the terminal event reports it.
      const store = useDownloadStore.getState()
      const transfer = store.downloads[state.modelId]
      const params = store.resumeParams?.[state.modelId]

      // The Rust downloader opens the "verifying…" toast itself and never
      // closes it. A failure that lands after it (disk error while hashing, a
      // cancelled check) used to leave that toast spinning forever next to a
      // download that had already ended.
      toast.dismiss(`model-validation-started-${state.modelId}`)

      // Shutdown interrupts transfers without a user cancellation. Leave the
      // row and its resume parameters available to startup recovery.
      if (
        isDownloadShutdown(err) &&
        !wasDownloadCancellationRequested(state.modelId)
      ) {
        inFlight.current.delete(state.modelId)
        return
      }

      // Stopping a diffusion transfer for Pause rejects its in-flight
      // download promise. Keep the row and its last progress intact; a real
      // network/disk failure while paused still follows the normal path.
      if (
        useDownloadStore.getState().pausedDownloads.has(state.modelId) &&
        isDownloadCancellationError(err)
      ) {
        markResumableDownload(state.modelId)
        return
      }

      inFlight.current.delete(state.modelId)
      clearPausedDownload(state.modelId)
      clearResumeParams(state.modelId)
      removeDownload(state.modelId)
      removeLocalDownloadingModel(state.modelId)
      clearDownloadOrigin(state.modelId)

      const cancelled =
        wasDownloadCancellationRequested(state.modelId) ||
        isDownloadCancellationError(err)
      captureDownloadTerminal(
        cancelled ? 'cancelled' : 'failed',
        state.modelId,
        {
          downloadType: anyState?.downloadType,
          error: err,
          totalBytes: state.size?.total,
          transfer,
        }
      )

      if (cancelled) {
        markResumableDownload(state.modelId)
        toast.dismiss('download-failed')
        return
      }

      // Some extensions report errors only via the event. Keep the exact
      // request, excluding credentials, after the active transfer is removed.
      if (params) {
        const { modelPath, mmprojPath, skipVerification, provider, modelSha256,
          modelSize, mmprojSha256, mmprojSize } = params
        recordFailure(state.modelId, err, {
          kind: 'model', path: modelPath, projector: mmprojPath,
          origin: store.downloadOriginByModelId[state.modelId],
          resume: true, skipVerification: skipVerification ?? true,
          options: { provider, modelSha256, modelSize, mmprojSha256, mmprojSize },
        })
      }

      // ATO-113: report genuine download failures to Sentry with zero-PII tags
      // (classification enums + http status only; the raw error string carries
      // URLs/tokens and is scrubbed by beforeSend before leaving the device).
      captureHandledError(
        anyState?.error ? new Error(scrubPii(err)) : 'model_download failed',
        'error',
        {
          feature: 'model_download',
          failure_reason: classifyDownloadFailure(err),
          http_status: parseHttpStatus(err),
          download_kind: downloadKind(state.modelId, anyState?.downloadType),
          model_id: normalizeModelId(state.modelId),
          quant: quantFromModelId(state.modelId),
        }
      )

      const accessError = showDownloadAccessError(state.modelId, err, t)
      if (accessError) {
        if (accessError === 'mirror') markResumableDownload(state.modelId)
        else clearResumableDownload(state.modelId)
        return
      }

      if (err.includes('HTTP status 401')) {
        clearResumableDownload(state.modelId)
        toast.error('Hugging Face token required', {
          id: 'download-failed',
          description:
            'This model requires a Hugging Face access token. Add your token in Settings and retry.',
          action: {
            label: 'Open Settings',
            onClick: () => navigate({ to: route.settings.storage }),
          },
        })
        return
      }

      if (err.includes('HTTP status 429')) {
        markResumableDownload(state.modelId)
        toast.error('Rate limited by Hugging Face', {
          id: 'download-failed',
          description:
            'You have been rate-limited. Adding a token can increase rate limits. Please try again later.',
          action: {
            label: 'Open Settings',
            onClick: () => navigate({ to: route.settings.storage }),
          },
        })
        return
      }

      if (
        err.includes('Remote file changed:') ||
        err.includes('Server rejected the saved download offset')
      ) {
        markResumableDownload(state.modelId)
        toast.error(t('common:toast.downloadArtifactChanged.title'), {
          id: 'download-failed',
          description: t('common:toast.downloadArtifactChanged.description'),
          duration: 30000,
        })
        return
      }

      // ATO-467: a filesystem failure now says which one it was. The generic
      // "download failed" toast told 647 devices nothing they could act on,
      // and disk faults are the single largest failure cause.
      // A FAT32 drive cannot store a file of 4 GiB or more (`[disk_fs_limit]`);
      // matched on the tag itself so it never reads as a full disk. Moving the
      // data folder is the fix, so the toast offers it.
      if (err.includes('[disk_fs_limit]')) {
        markResumableDownload(state.modelId)
        toast.error(t('common:toast.downloadFsLimit.title'), {
          id: 'download-failed',
          description: t('common:toast.downloadFsLimit.descriptionFailed'),
          duration: 30000,
          action: {
            label: t('common:toast.downloadWontFit.changeFolder'),
            onClick: () => navigate({ to: route.settings.storage }),
          },
        })
        return
      }

      const diskReason = classifyDownloadFailure(err)
      const diskToastKey: Record<string, string> = {
        disk_full: 'common:toast.downloadDiskFull',
        disk_permission: 'common:toast.downloadDiskPermission',
        disk_file_locked: 'common:toast.downloadDiskLocked',
        disk_path_too_long: 'common:toast.downloadDiskPathTooLong',
        disk_device_lost: 'common:toast.downloadDiskDeviceLost',
      }
      const diskKey = diskToastKey[diskReason]
      if (diskKey) {
        markResumableDownload(state.modelId)
        const space =
          diskReason === 'disk_full' &&
          err.match(
            /(\d+(?:\.\d+)? [KMGT]?i?B) needed, (\d+(?:\.\d+)? [KMGT]?i?B) (?:free|available)\b/i
          )
        toast.error(t(`${diskKey}.title`), {
          id: 'download-failed',
          description: space
            ? t('hub:prismBlocker_insufficient_disk_space', {
                needed: space[1],
                free: space[2],
              })
            : t(`${diskKey}.description`),
          duration: 30000,
          ...(diskReason === 'disk_full' && {
            action: {
              label: t('common:toast.downloadWontFit.changeFolder'),
              onClick: () => navigate({ to: route.settings.storage }),
            },
          }),
        })
        return
      }

      // ATO — #290: a download that never reached the server is not a generic
      // failure, and when the user has a proxy configured it is overwhelmingly
      // the cause. Naming it (and offering the settings page) is the whole
      // difference between "it just doesn't work" and a one-click fix.
      if (diskReason === 'proxy' || diskReason === 'network') {
        markResumableDownload(state.modelId)
        const viaProxy =
          diskReason === 'proxy' ||
          (useProxyConfig.getState().proxyEnabled &&
            Boolean(useProxyConfig.getState().proxyUrl))
        if (viaProxy) {
          toast.error(t('common:toast.downloadProxyUnreachable.title'), {
            id: 'download-failed',
            description: t(
              'common:toast.downloadProxyUnreachable.description',
              {
                proxyUrl: useProxyConfig.getState().proxyUrl,
              }
            ),
            duration: 30000,
            action: {
              label: t('common:toast.downloadProxyUnreachable.action'),
              onClick: () => navigate({ to: route.settings.https_proxy }),
            },
          })
        } else {
          toast.error(t('common:toast.downloadNetworkUnreachable.title'), {
            id: 'download-failed',
            description: t(
              'common:toast.downloadNetworkUnreachable.description'
            ),
            duration: 30000,
          })
        }
        return
      }

      markResumableDownload(state.modelId)
      toast.error(t('common:toast.downloadFailed.title'), {
        id: 'download-failed',
        description: t('common:toast.downloadFailed.description', {
          item: state.modelId,
        }),
      })
    },
    [
      removeDownload,
      removeLocalDownloadingModel,
      markResumableDownload,
      clearResumableDownload,
      clearPausedDownload,
      clearResumeParams,
      clearDownloadOrigin,
      t,
      navigate,
    ]
  )

  const onModelValidationStarted = useCallback(
    (event: { modelId: string; downloadType: string }) => {
      if (splashDrafts.current.has(event.modelId)) return
      if (isSplashJobTask(event.modelId)) {
        const job = splashJobs.current.get(event.modelId)
        if (job && (job.phase !== 'transferring' || job.running === false)) return
        toast.loading(t('hub:splash.verifyingFiles'), {
          id: `model-validation-started-${event.modelId}`,
          description: t('hub:splash.verifyingFilesDescription'),
          duration: Infinity,
        })
        return
      }
      console.debug('onModelValidationStarted', event)
      if (useDownloadStore.getState().downloads[event.modelId]) {
        updateStage(event.modelId, { kind: 'installing', attempt: 0, maxAttempts: 0 })
      }

      const diffusion = describeDiffusionDownloadToast(
        event.modelId,
        imageCatalog,
        t
      )
      if (diffusion) {
        const description =
          diffusion.kind === 'model' ? (
            <span className="block">
              <span className="block">
                {t('images:download.checkingFiles')}
              </span>
              <span className="block whitespace-nowrap">
                {t('images:download.readyAfterCheck')}
              </span>
            </span>
          ) : (
            t('images:download.checkingFiles')
          )
        toast.loading(diffusion.finishing, {
          id: `model-validation-started-${event.modelId}`,
          description,
          duration: Infinity,
        })
        return
      }

      // Show validation in progress toast
      toast.info(t('common:toast.modelValidationStarted.title'), {
        id: `model-validation-started-${event.modelId}`,
        description: t('common:toast.modelValidationStarted.description', {
          modelId: event.modelId,
        }),
        duration: Infinity,
      })
    },
    [t, imageCatalog, updateStage]
  )

  const onModelValidationFailed = useCallback(
    (event: { modelId: string; error: string; reason: string }) => {
      console.debug('onModelValidationFailed', event)

      // Dismiss the validation started toast
      toast.dismiss(`model-validation-started-${event.modelId}`)

      captureDownloadTerminal('failed', event.modelId, {
        downloadType: 'Model',
        error: event.error || event.reason,
        // The only terminal site that reported no size, so every
        // validation failure landed in `size_bucket: 'unknown'` — and size is
        // exactly what a hash/size mismatch is about. The transfer finished
        // before validation ran, so the store still has the total.
        totalBytes: useDownloadStore.getState().downloads[event.modelId]?.total,
      })

      inFlight.current.delete(event.modelId)
      clearResumableDownload(event.modelId)
      clearPausedDownload(event.modelId)
      clearResumeParams(event.modelId)
      removeDownload(event.modelId)
      removeLocalDownloadingModel(event.modelId)
      clearDownloadOrigin(event.modelId)

      // Show specific toast for validation failure
      toast.error(t('common:toast.modelValidationFailed.title'), {
        description: t('common:toast.modelValidationFailed.description', {
          modelId: event.modelId,
        }),
        duration: 30000,
      })
    },
    [
      removeDownload,
      removeLocalDownloadingModel,
      clearResumableDownload,
      clearPausedDownload,
      clearResumeParams,
      clearDownloadOrigin,
      t,
    ]
  )

  const onFileDownloadStopped = useCallback(
    (state: DownloadState) => {
      console.debug('onFileDownloadStopped', state)

      toast.dismiss(`model-validation-started-${state.modelId}`)

      // ATO-154: a paused download stops the transfer but is not a terminal
      // event. Keep the `downloads[modelId]` entry (so the popover row survives
      // with its last progress + a Resume button) and skip the cancelled
      // telemetry/toast/cleanup. The partial file is kept on disk by the Rust
      // downloader, so resume continues from where it stopped. Read paused
      // state from the store directly (not the closure) so the async stop
      // event can't race a stale render of `pausedDownloads`.
      if (useDownloadStore.getState().pausedDownloads.has(state.modelId)) {
        markResumableDownload(state.modelId)
        return
      }

      captureDownloadTerminal('cancelled', state.modelId, {
        downloadType: (state as unknown as { downloadType?: string })
          ?.downloadType,
        totalBytes: state.size?.total,
      })
      inFlight.current.delete(state.modelId)
      clearPausedDownload(state.modelId)
      clearResumeParams(state.modelId)
      removeDownload(state.modelId)
      removeLocalDownloadingModel(state.modelId)
      clearDownloadOrigin(state.modelId)
      toast.dismiss('download-failed')

      markResumableDownload(state.modelId)
      if (wasDownloadCancellationRequested(state.modelId)) {
        toast.info(t('common:toast.downloadCancelled.title'), {
          id: 'cancel-download',
          description: t('common:toast.downloadCancelled.description'),
        })
        clearDownloadCancellationRequested(state.modelId)
      }
    },
    [
      removeDownload,
      removeLocalDownloadingModel,
      markResumableDownload,
      clearPausedDownload,
      clearResumeParams,
      clearDownloadOrigin,
      t,
    ]
  )

  const onFileDownloadSuccess = useCallback(
    async (state: DownloadState) => {
      console.debug('onFileDownloadSuccess', state)

      notifyDownloadFinished(state, inFlight.current, imageCatalog, t)
      captureDownloadTerminal('completed', state.modelId, {
        downloadType: (state as unknown as { downloadType?: string })
          ?.downloadType,
        totalBytes: state.size?.total,
      })

      // Dismiss any validation started toast when download completes successfully
      toast.dismiss(`model-validation-started-${state.modelId}`)

      clearDownloadCancellationRequested(state.modelId)
      clearResumableDownload(state.modelId)
      clearPausedDownload(state.modelId)
      clearResumeParams(state.modelId)
      removeDownload(state.modelId)
      removeLocalDownloadingModel(state.modelId)
      clearDownloadOrigin(state.modelId)
      const diffusion = describeDiffusionDownloadToast(
        state.modelId,
        imageCatalog,
        t
      )
      toast.success(
        diffusion ? diffusion.ready : t('common:toast.downloadComplete.title'),
        {
          id: 'download-complete',
          description: diffusion
            ? undefined
            : t('common:toast.downloadComplete.description', {
                item: state.modelId,
              }),
        }
      )
    },
    [
      removeDownload,
      removeLocalDownloadingModel,
      clearResumableDownload,
      clearPausedDownload,
      clearResumeParams,
      clearDownloadOrigin,
      imageCatalog,
      t,
    ]
  )

  const onFileDownloadAndVerificationSuccess = useCallback(
    async (state: DownloadState) => {
      console.debug('onFileDownloadAndVerificationSuccess', state)

      notifyDownloadFinished(state, inFlight.current, imageCatalog, t)
      captureDownloadTerminal('completed', state.modelId, {
        downloadType: (state as unknown as { downloadType?: string })
          ?.downloadType,
        totalBytes: state.size?.total,
      })

      // Dismiss any validation started toast when download and verification complete successfully
      toast.dismiss(`model-validation-started-${state.modelId}`)

      clearDownloadCancellationRequested(state.modelId)
      clearResumableDownload(state.modelId)
      clearPausedDownload(state.modelId)
      clearResumeParams(state.modelId)
      removeDownload(state.modelId)
      removeLocalDownloadingModel(state.modelId)
      clearDownloadOrigin(state.modelId)
      const diffusion = describeDiffusionDownloadToast(
        state.modelId,
        imageCatalog,
        t
      )
      toast.success(
        diffusion
          ? diffusion.ready
          : t('common:toast.downloadAndVerificationComplete.title'),
        {
          id: 'download-complete',
          description: diffusion
            ? undefined
            : t('common:toast.downloadAndVerificationComplete.description', {
                item: state.modelId,
              }),
        }
      )
    },
    [
      removeDownload,
      removeLocalDownloadingModel,
      clearResumableDownload,
      clearPausedDownload,
      clearResumeParams,
      clearDownloadOrigin,
      imageCatalog,
      t,
    ]
  )

  useEffect(() => {
    console.debug('DownloadListener: registering event listeners...')
    events.on(DownloadEvent.onFileDownloadUpdate, onFileDownloadUpdate)
    events.on(DownloadEvent.onFileDownloadError, onFileDownloadError)
    events.on(DownloadEvent.onFileDownloadSuccess, onFileDownloadSuccess)
    events.on(DownloadEvent.onFileDownloadStopped, onFileDownloadStopped)
    events.on(DownloadEvent.onModelValidationStarted, onModelValidationStarted)
    events.on(DownloadEvent.onModelValidationFailed, onModelValidationFailed)
    events.on(
      DownloadEvent.onFileDownloadAndVerificationSuccess,
      onFileDownloadAndVerificationSuccess
    )

    return () => {
      console.debug('DownloadListener: unregistering event listeners...')
      events.off(DownloadEvent.onFileDownloadUpdate, onFileDownloadUpdate)
      events.off(DownloadEvent.onFileDownloadError, onFileDownloadError)
      events.off(DownloadEvent.onFileDownloadSuccess, onFileDownloadSuccess)
      events.off(DownloadEvent.onFileDownloadStopped, onFileDownloadStopped)
      events.off(
        DownloadEvent.onModelValidationStarted,
        onModelValidationStarted
      )
      events.off(DownloadEvent.onModelValidationFailed, onModelValidationFailed)
      events.off(
        DownloadEvent.onFileDownloadAndVerificationSuccess,
        onFileDownloadAndVerificationSuccess
      )
    }
  }, [
    onFileDownloadUpdate,
    onFileDownloadError,
    onFileDownloadSuccess,
    onFileDownloadStopped,
    onModelValidationStarted,
    onModelValidationFailed,
    onFileDownloadAndVerificationSuccess,
  ])

  const handlePauseDownload = useCallback(
    (download: { id: string; name: string }) =>
      pauseDownload(download, serviceHub),
    [serviceHub]
  )

  const handleResumeDownload = useCallback(
    (download: { id: string; name: string }) =>
      resumeDownload(download, { serviceHub, t }),
    [serviceHub, t]
  )

  // Shared with the composer's reply widget, which offers the same Cancel on
  // the download it lists.
  const handleCancelDownload = useCallback(
    (download: { id: string; name: string }) =>
      cancelDownload(download, serviceHub),
    [serviceHub]
  )

  const engineSetup = useOnboardingStore((s) => s.engineSetup)
  const pending = useOnboardingStore((s) => s.choice?.pendingDownload)
  const installingAudio = useAudioGenerationStore((s) => s.engineInstall?.inFlight)
  const mediaJob = useOnboardingStore((s) =>
    s.jobs.find(
      (j) => j.kind !== 'chat' && (j.phase === 'queued' || j.phase === 'running')
    )
  )
  const panelItems = useMemo<DownloadRowProps[]>(() => {
    const rows: DownloadRowProps[] = []

    for (const download of downloadProcesses) {
      // An engine build reads as the engine and its release, not its task id.
      const engine = engineDownloadLabel(download.id)
      const splashJob = splashJobIdFromTask(download.id)
      const actions = downloadActions(download.id, download.stage?.kind)
      rows.push({
        ...download,
        ...(engine && {
          kind: 'engine' as const,
          name: engine.name,
          detail: engine.version,
        }),
        ...(splashJob && { onOpen: () => void navigate({
          to: route.hub.index,
          search: { provider: 'splash', splashJob },
        }) }),
        paused: pausedDownloads.has(download.id),
        pausable: actions.pausable,
        onPause: () => handlePauseDownload(download),
        onResume: () => handleResumeDownload(download),
        onCancel: actions.canCancel ? () => handleCancelDownload(download) : undefined,
      })
    }

    // The dependency can hold a model before its first transfer event.
    // These are view-only rows. Never register them as real downloads.
    const showEngine = (provider: string) => {
      const name = getProviderTitle(provider)
      if (!rows.some((r) => r.kind === 'engine' && r.name === name))
        rows.push({
          kind: 'engine',
          id: 'setup-engine-' + provider,
          name,
          progress: 0,
          current: 0,
          total: 0,
        })
    }
    const showQueued = (id: string, name: string) => {
      if (!rows.some((r) => r.id === id))
        rows.push({ id, name, queued: true, progress: 0, current: 0, total: 0 })
    }
    if (engineSetup?.status === 'running' && engineSetup.option.install) {
      showEngine(engineSetup.option.id)
      if (pending) showQueued(pending.taskId, pending.title)
    }
    if (mediaJob?.artifactId) {
      const id = diffusionDownloadTaskId(mediaJob.artifactId)
      if (mediaJob.taskId !== id) {
        showEngine('sd-cpp')
        if (mediaJob.modelTitle) showQueued(id, mediaJob.modelTitle)
      }
    }
    if (mediaJob?.kind === 'audio' && installingAudio) showEngine(AUDIO_ENGINE_ID)
    return rows
  }, [
    engineSetup,
    pending,
    mediaJob,
    installingAudio,
    downloadProcesses,
    pausedDownloads,
    handlePauseDownload,
    handleResumeDownload,
    handleCancelDownload,
    navigate,
  ])

  const visibleItems = hidePanel ? [] : [
    ...panelItems,
    ...resultRows.filter((result) => !panelItems.some((item) => item.id === result.id)),
  ]

  return (
    <DownloadPanel
      items={visibleItems}
      onViewAll={() => void navigate({ to: route.downloads })}
      onCollapsedChange={onPanelCollapsedChange}
    />
  )
}
