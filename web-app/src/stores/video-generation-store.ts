import { create } from 'zustand'

import { route } from '@/constants/routes'
import { getServiceHub } from '@/hooks/useServiceHub'
import { i18n } from '@/i18n/react-i18next-compat'
import { toDiffusionError } from '@/lib/diffusion/errors'
import { shouldReportGenerateError } from '@/lib/diffusion/generation-stop'
import {
  CoreInstanceTracker,
  ENGINE_STOPPED_MESSAGE,
  lostJobError,
  noCoreWillReturn,
} from '@/lib/diffusion/lost-job'
import { parseArtifactId } from '@/lib/diffusion/models'
import {
  captureVideoGenerate,
  mediaTargetProps,
  videoEstimateProps,
} from '@/lib/diffusion/telemetry'
import { isPageOnScreen } from '@/lib/navigation'
import { notifyUnlessWatching } from '@/lib/notifications'
import { capturePosterForClip, PosterBackfillQueue } from '@/lib/video/poster'
import { validateVideoRequest } from '@/lib/video/validate'
import type {
  DiffusionError,
  DiffusionEvent,
  GalleryVideoItem,
  VideoGenerateRequest,
  VideoJob,
  VideoJobState,
} from '@/services/diffusion/types'
import { isMini } from '@/lib/video/magi2'
import { useImageGenerationStore } from '@/stores/image-generation-store'
import { useVideoGalleryStore } from '@/stores/video-gallery-store'

export type StartVideoGenerationOptions = {
  request: VideoGenerateRequest
  /** The seed typed by the user, or null to let the engine draw one. */
  seed: number | null
}

type VideoGenerationState = {
  bound: boolean
  currentJob: VideoJob | null
  /** True from `generateVideo` to the terminal job. One clip per Generate: no runs, no batches. */
  generating: boolean
  /** Stable clock origin for the viewer/gallery generation placeholder. */
  generationStartedAtMs: number | null
  stopRequested: boolean
  lastError: DiffusionError | null
  /** Clips whose poster could not be rendered in this session. */
  posterFailedIds: string[]

  bind: () => Promise<void>
  unbind: () => void
  handleEvent: (event: DiffusionEvent) => void

  startGeneration: (opts: StartVideoGenerationOptions) => Promise<void>
  stop: () => Promise<void>
  clearError: () => void
  /** Make the poster of a listed clip that has none, when its tile is seen. */
  requestPoster: (item: GalleryVideoItem) => void
  reset: () => void
}

const TERMINAL: ReadonlySet<VideoJobState> = new Set([
  'completed',
  'failed',
  'cancelled',
])

/** How often to ask the core directly while waiting for a terminal event. */
const FALLBACK_POLL_MS = 2000

const isTerminal = (job: VideoJob | null | undefined): boolean =>
  Boolean(job && TERMINAL.has(job.state))

/** Resolver for the job the page is waiting on, keyed by job id. Module state: a promise is not something to render. */
const waiters = new Map<string, (job: VideoJob) => void>()

let unsubscribe: (() => void) | null = null

/** Which core instance each local clip runs in (`lib/diffusion/lost-job.ts`). */
const instances = new CoreInstanceTracker()

const initial = {
  bound: false,
  currentJob: null as VideoJob | null,
  generating: false,
  generationStartedAtMs: null as number | null,
  stopRequested: false,
  lastError: null as DiffusionError | null,
  posterFailedIds: [] as string[],
}

export const useVideoGenerationStore = create<VideoGenerationState>()((
  set,
  get
) => {
  const diffusion = () => getServiceHub().diffusion()

  /**
   * Render the clip's first frame and hand it to the core, which stores it
   * as `<id>.thumb.png` and answers with the item carrying `posterPath`.
   */
  const makePoster = async (item: GalleryVideoItem) => {
    const png = await capturePosterForClip(item.path)
    const withPoster = await diffusion().setVideoPoster(item.id, png)
    useVideoGalleryStore.getState().patch(withPoster)
  }

  const posters = new PosterBackfillQueue({
    run: async (item) => {
      try {
        await makePoster(item)
      } catch (error) {
        set((state) => ({ posterFailedIds: [...state.posterFailedIds, item.id] }))
        throw error
      }
    },
  })

  const requestPoster = (item: GalleryVideoItem) => posters.request(item)

  /** The clip as it ends when its core is gone or no longer knows it. */
  const lostJob = (jobId: string, error: DiffusionError): VideoJob => ({
    ...(get().currentJob ?? placeholderJob(jobId)),
    id: jobId,
    state: 'failed',
    error,
  })

  /** Resolve when the job reaches a terminal state, by event or by polling. */
  const waitForTerminal = (jobId: string): Promise<VideoJob> =>
    new Promise((resolve) => {
      let settled = false
      let timer: ReturnType<typeof setInterval> | null = null
      const finish = (job: VideoJob) => {
        if (settled) return
        settled = true
        waiters.delete(jobId)
        instances.forget(jobId)
        if (timer) clearInterval(timer)
        resolve(job)
      }
      waiters.set(jobId, finish)
      // The event stream is the fast path; the poll is insurance against a
      // dropped event (the page reloaded, the listener re-bound mid-job).
      timer = setInterval(() => {
        void diffusion()
          .getVideoJob(jobId)
          .then(async (job) => {
            if (job === null) {
              // A new core answering means the engine stopped under the clip.
              instances.note(await diffusion().coreInstance?.())
              finish(
                lostJob(
                  jobId,
                  lostJobError(instances.instanceOf(jobId), instances.current)
                )
              )
              return
            }
            if (isTerminal(job)) finish(job)
            else if (get().currentJob?.id === jobId) set({ currentJob: job })
          })
          .catch((error) => {
            if (noCoreWillReturn(error) && instances.instanceOf(jobId)) {
              finish(
                lostJob(jobId, {
                  code: 'ENGINE_STOPPED',
                  message: ENGINE_STOPPED_MESSAGE,
                })
              )
            }
            // Otherwise transient, or a core too busy to answer: try again.
          })
      }, FALLBACK_POLL_MS)
    })

  const placeholderJob = (jobId: string): VideoJob => ({
    id: jobId,
    state: 'queued',
    modelId:
      useImageGenerationStore.getState().status?.model.loaded?.modelId ?? '',
    request: { prompt: '', width: 0, height: 0, steps: 0, cfgScale: 0 },
    createdAtMs: Date.now(),
    progress: null,
    outputs: [],
  })

  const reportJob = (job: VideoJob) => {
    // Targeted jobs do not use the resident model. Mini uses the local CUDA worker.
    const mini = isMini(job.request.target)
    const hasTarget = job.request.target !== undefined
    const loaded = hasTarget
      ? undefined
      : useImageGenerationStore.getState().status?.model.loaded
    const capabilities = hasTarget
      ? null
      : useImageGenerationStore.getState().videoCapabilities
    const parsed = hasTarget
      ? null
      : parseArtifactId(job.modelId || loaded?.modelId || '')
    const duration =
      job.finishedAtMs && job.startedAtMs
        ? job.finishedAtMs - job.startedAtMs
        : null
    captureVideoGenerate({
      generate_status:
        job.state === 'completed'
          ? 'completed'
          : job.state === 'cancelled'
            ? 'cancelled'
            : 'failed',
      model_family: mini ? 'magi2-mini' : parsed?.family ?? null,
      quant: mini ? 'w3a8-38e' : parsed?.quantId ?? null,
      engine: mini ? 'sd-cpp' : loaded?.engine ?? null,
      backend: mini ? 'cuda' : loaded?.backend ?? null,
      width: job.request.width,
      height: job.request.height,
      frames:
        job.request.frames ??
        job.outputs[0]?.frameCount ??
        capabilities?.frames.default ??
        0,
      fps: job.request.fps ?? job.outputs[0]?.fps ?? capabilities?.fps ?? 0,
      steps: job.request.steps,
      duration_ms: duration,
      error_code: job.error?.code ?? null,
      ...videoEstimateProps(job),
      ...mediaTargetProps(mini ? undefined : job.request.target),
    })
  }

  // The Videos page shows the clip: a user who is on it, in a focused window,
  // sees it land.
  const notifyReady = () =>
    notifyUnlessWatching(
      isPageOnScreen(route.videos.index),
      i18n.t('videos:notifications.readyTitle'),
      i18n.t('videos:notifications.readyBody')
    )

  /** A job ended: land its clip, report it, and settle the page. */
  const settle = (job: VideoJob) => {
    if (job.state === 'completed') {
      useVideoGalleryStore.getState().prepend(job.outputs)
      for (const item of job.outputs) {
        requestPoster(item)
      }
      notifyReady()
    } else if (
      job.error &&
      shouldReportGenerateError({
        code: job.error.code,
        stopRequested: get().stopRequested,
      })
    ) {
      set({ lastError: job.error })
    }
    reportJob(job)
    set({ currentJob: null, generating: false, generationStartedAtMs: null })
  }

  /** Take over a job that is already running in the core. */
  const adopt = (active: VideoJob) => {
    if (isTerminal(active) || get().generating) return
    if (!active.request.target || isMini(active.request.target)) instances.track(active.id)
    useVideoGalleryStore.getState().selectLive()
    set({
      currentJob: active,
      generating: true,
      generationStartedAtMs: active.startedAtMs ?? active.createdAtMs,
      stopRequested: false,
    })
    void waitForTerminal(active.id).then(settle)
  }

  return {
    ...initial,

    bind: async () => {
      if (get().bound) return
      set({ bound: true })
      const service = diffusion()
      if (!service.isSupported()) return

      unsubscribe?.()
      unsubscribe = service.subscribe((event) => get().handleEvent(event))

      // A clip that was being made before this page (or this window)
      // existed: show its progress instead of a blank form that lets the
      // user submit a second job on top.
      try {
        const status = await service.getStatus()
        if (status.activeVideoJob) {
          instances.note(await service.coreInstance?.().catch(() => null))
          adopt(status.activeVideoJob)
        }
      } catch (error) {
        console.error('[videos] status unavailable:', error)
      }
    },

    unbind: () => {
      unsubscribe?.()
      unsubscribe = null
      set({ bound: false })
    },

    handleEvent: (event) => {
      switch (event.type) {
        case 'video-progress': {
          const current = get().currentJob
          if (current && current.id === event.jobId) {
            set({
              currentJob: {
                ...current,
                state:
                  current.state === 'queued' ? 'generating' : current.state,
                progress: event.progress,
              },
            })
          }
          return
        }
        case 'video-job': {
          const current = get().currentJob
          if (!current || current.id === event.job.id) {
            if (!isTerminal(event.job)) set({ currentJob: event.job })
          }
          const waiter = waiters.get(event.job.id)
          if (waiter && isTerminal(event.job)) waiter(event.job)
          // A clip nobody here is waiting for — an outside client on
          // `/v1/videos`, or another window — still lands in the core's
          // gallery; show it, and give it a poster.
          if (!waiter && event.job.state === 'completed') {
            useVideoGalleryStore.getState().prepend(event.job.outputs)
            for (const item of event.job.outputs) requestPoster(item)
            if (current?.id === event.job.id) set({ currentJob: null })
          } else if (!waiter && isTerminal(event.job) && current?.id === event.job.id) {
            set({ currentJob: null })
          }
          return
        }
        case 'error': {
          const current = get().currentJob
          if (
            current &&
            current.id === event.jobId &&
            shouldReportGenerateError({
              code: event.code,
              stopRequested: get().stopRequested,
            })
          ) {
            set({
              lastError: {
                code: event.code,
                message: event.message,
                details: event.details,
              },
            })
          }
          return
        }
        case 'reset': {
          // The image store re-configures the core. A clip survives a
          // re-attach to the same core; a new instance has lost it, and the
          // page says the engine stopped instead of waiting for the poll.
          instances.note(event.instanceId)
          const running = get().currentJob
          if (running && !isTerminal(running) && instances.replaced(running.id)) {
            waiters.get(running.id)?.(
              lostJob(
                running.id,
                lostJobError(instances.instanceOf(running.id), instances.current)
              )
            )
          }
          return
        }
        default:
          return
      }
    },

    startGeneration: async ({ request, seed }) => {
      if (get().generating) return
      // A provider's model is checked by the core against its own descriptor, not the local caps.
      const capabilities = request.target
        ? null
        : useImageGenerationStore.getState().videoCapabilities
      if (capabilities) {
        const verdict = validateVideoRequest(request, capabilities)
        if (!verdict.ok) {
          set({ lastError: { code: verdict.code, message: verdict.message } })
          return
        }
      }
      useVideoGalleryStore.getState().selectLive()
      set({
        generating: true,
        generationStartedAtMs: Date.now(),
        stopRequested: false,
        lastError: null,
      })
      let jobId: string
      try {
        // A local clip is tied to the core it is submitted to (`lost-job.ts`).
        if ((!request.target || isMini(request.target)) && instances.current === null) {
          instances.note(await diffusion().coreInstance?.().catch(() => null))
        }
        const submitted = await diffusion().generateVideo({
          ...request,
          ...(seed === null ? {} : { seed }),
        })
        jobId = submitted.jobId
      } catch (error) {
        set({
          lastError: toDiffusionError(error),
          generating: false,
          generationStartedAtMs: null,
        })
        return
      }
      if (!request.target || isMini(request.target)) instances.track(jobId)
      set({ currentJob: placeholderJob(jobId) })
      const job = await waitForTerminal(jobId)
      settle(job)
    },

    stop: async () => {
      const job = get().currentJob
      set({ stopRequested: true })
      if (!job) return
      try {
        await diffusion().cancelVideoJob(job.id)
      } catch (error) {
        console.error('[videos] cancel failed:', error)
      }
    },

    clearError: () => set({ lastError: null }),

    requestPoster,

    reset: () => {
      waiters.clear()
      instances.clear()
      posters.clear()
      set({ ...initial })
    },
  }
})

/** Test seam: drop the waiters and the poster queue of a previous test. */
export function resetVideoGenerationForTests(): void {
  useVideoGenerationStore.getState().reset()
}
