import { Check, Download, Pause, Play } from '@/components/icons/setup'
import { Progress } from '@/components/ui/progress'

import { useDownloadStore } from '@/hooks/useDownloadStore'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { isPausableDownload } from '@/lib/downloadControls'
import {
  formatDownloadStatusLine,
  formatProgressPair,
} from '@/lib/downloadFormat'
import { cn } from '@/lib/utils'
import {
  pauseOnboardingJob,
  resumeOnboardingJob,
  retryOnboardingJob,
} from '@/lib/onboarding/job-controls'
import { findChatModel, jobView } from '@/lib/onboarding/jobs'
import { useOnboardingStore } from '@/stores/onboarding-store'

/**
 * The run's downloads, one line: the job in flight with its progress and
 * Pause/Resume (Retry once interrupted, its progress kept), how many wait
 * behind it, or the chat model ready once it is. Shown during setup and
 * in the panel after the handoff.
 */
export function DownloadStrip() {
  const { t } = useTranslation()
  const serviceHub = useServiceHub()
  const jobs = useOnboardingStore((state) => state.jobs)
  const choice = useOnboardingStore((state) => state.choice)
  const downloads = useDownloadStore((state) => state.downloads)
  const pausedDownloads = useDownloadStore((state) => state.pausedDownloads)
  const providers = useModelProvider((state) => state.providers)

  const installing = useOnboardingStore(
    (state) => state.engineSetup?.status === 'running'
  )
  const active = jobs.find((job) => job.phase !== 'done')
  const ready = findChatModel(choice, providers)
  if (!active && !ready) return null

  if (!active) {
    return (
      <section
        className="ob-download"
        aria-label={t('onboarding:download.label')}
      >
        {/* Its own key: the line mounts afresh, and slides in, when the
            download it replaces lands. */}
        <div className="ob-download-row is-ready" key="ready">
          <span className="ob-download-icon">
            <Check size={18} aria-hidden="true" />
          </span>
          <div>
            <strong>
              {installing
                ? choice?.title
                : t('onboarding:download.ready', { name: choice?.title ?? '' })}
            </strong>
            <span>{t('onboarding:download.onDevice')}</span>
          </div>
        </div>
      </section>
    )
  }

  const view = jobView(active, { downloads, pausedDownloads })
  const download = downloads[active.taskId]
  // The jobs waiting behind this one; a job queued for a retry is this one.
  const queued = jobs.filter(
    (job) => job.phase === 'queued' && job !== active
  ).length
  // Interrupted, the line keeps how far the transfer got, as the percent
  // beside it does; the running readout adds the estimate.
  const readout =
    view.state === 'queued'
      ? t('onboarding:download.queued')
      : view.state === 'interrupted'
        ? [
            t('onboarding:download.interrupted'),
            formatProgressPair(view.currentBytes, view.totalBytes),
          ]
            .filter(Boolean)
            .join(' · ')
        : formatDownloadStatusLine(t, {
            current: view.currentBytes,
            total: view.totalBytes,
            bytesPerSecond: download?.speed?.bytesPerSecond ?? 0,
            stage: download?.stage,
            paused: view.state === 'paused',
          })
  const line =
    queued > 0
      ? t('onboarding:download.withQueued', { readout, count: queued })
      : readout
  const canPause =
    isPausableDownload(active.taskId) &&
    (view.state === 'downloading' || view.state === 'preparing')

  return (
    <section
      className={cn('ob-download', view.state === 'interrupted' && 'has-error')}
      aria-label={t('onboarding:download.label')}
    >
      <div className="ob-download-row">
        <span className="ob-download-icon">
          <Download size={18} aria-hidden="true" />
        </span>
        <div>
          <strong>{active.title}</strong>
          <span title={line}>{line}</span>
        </div>
        <b>{view.percent}%</b>
        {canPause && (
          <button
            type="button"
            className="ob-icon"
            aria-label={t('onboarding:download.pause')}
            onClick={() => pauseOnboardingJob(active, serviceHub)}
          >
            <Pause size={16} aria-hidden="true" />
          </button>
        )}
        {view.state === 'paused' && (
          <button
            type="button"
            className="ob-icon"
            aria-label={t('onboarding:download.resume')}
            onClick={() => resumeOnboardingJob(active, { serviceHub, t })}
          >
            <Play size={16} aria-hidden="true" />
          </button>
        )}
        {view.state === 'interrupted' && (
          <button
            type="button"
            className="ob-text"
            aria-label={t('onboarding-handoff:retryLabel')}
            onClick={() => retryOnboardingJob(active, { serviceHub, t })}
          >
            {t('onboarding-handoff:retry')}
          </button>
        )}
      </div>
      <Progress
        value={view.percent}
        className="h-[3px] bg-[var(--ob-progress-track)]"
        aria-label={t('onboarding:download.progress', { name: active.title })}
        indicatorClassName={cn(
          'ob-progress-fill rounded-full',
          view.state === 'interrupted'
            ? 'bg-[var(--ob-warn)]'
            : 'bg-[var(--ob-progress)]'
        )}
      />
    </section>
  )
}
