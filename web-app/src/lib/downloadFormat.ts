/**
 * ATO-462: one place that formats download progress.
 *
 * The panel and the onboarding screen each grew their own byte formatter, and
 * the two drifted — the same transfer read differently depending on which
 * screen you were looking at. Everything that renders a download reads its
 * strings from here.
 */

const KB = 1024
const MB = KB * 1024
const GB = MB * 1024

/**
 * Size for the `current / total` readout.
 *
 * The unit is chosen from the *total*, not from each value, so the pair stays
 * comparable: `0.42 / 15.0 GB`, never `430 MB / 15 GB` where the numbers no
 * longer line up as the download progresses.
 */
export function formatBytes(bytes: number, unitFrom = bytes): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0'
  return unitFrom >= GB
    ? (bytes / GB).toFixed(2)
    : Math.round(bytes / MB).toString()
}

/** Unit label matching `formatBytes` for a given total. */
export function bytesUnit(total: number): string {
  return total >= GB ? 'GB' : 'MB'
}

/** `287 MB / 15.00 GB` — the whole readout, units resolved once. */
export function formatProgressPair(current: number, total: number): string {
  if (!(total > 0)) return ''
  const unit = bytesUnit(total)
  return `${formatBytes(current, total)} / ${formatBytes(total, total)} ${unit}`
}

/** `18.4 MB/s`. Returns null below a usable sample so the UI can omit it. */
export function formatSpeed(bytesPerSecond?: number | null): string | null {
  if (
    !bytesPerSecond ||
    !Number.isFinite(bytesPerSecond) ||
    bytesPerSecond <= 0
  )
    return null
  if (bytesPerSecond >= MB) return `${(bytesPerSecond / MB).toFixed(1)} MB/s`
  if (bytesPerSecond >= KB) return `${Math.round(bytesPerSecond / KB)} KB/s`
  return `${Math.round(bytesPerSecond)} B/s`
}

/**
 * `12m 56s left` / `1h 04m left`.
 *
 * Returns null when there is nothing honest to say — no speed sample yet, an
 * unknown total, or an estimate so long it would only mislead. A wrong ETA is
 * worse than none: the cancel rate on big models (23.8%, ATO-467) is the
 * number this readout exists to move.
 */
export function formatEta(
  remainingBytes: number,
  bytesPerSecond?: number | null
): string | null {
  if (!bytesPerSecond || bytesPerSecond <= 0) return null
  if (!Number.isFinite(remainingBytes) || remainingBytes <= 0) return null

  const seconds = Math.round(remainingBytes / bytesPerSecond)
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  // Past a day the estimate says nothing useful about a stalled transfer.
  if (seconds > 24 * 60 * 60) return null

  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60)
    return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`
}

/**
 * The status word of a transfer: `42%`, `Paused`, or — before the first byte,
 * when the transfer has no meaningful numbers at all — what the downloader is
 * doing, since "0%" there reads as a stalled download rather than a starting
 * one. The panel's row and the composer's reply widget both read it from
 * here, so the same transfer never reads differently between the two.
 */
export function downloadStatusLabel(
  t: (key: string, vars?: Record<string, unknown>) => string,
  {
    progress,
    total,
    stage,
    paused,
  }: {
    progress: number
    total: number
    stage?: { kind: string; attempt: number; maxAttempts: number }
    paused?: boolean
  }
): string {
  if (paused) return t('common:downloadPanel.paused')
  if (stage?.kind === 'installing') return t('downloads:queue.installing')
  if (isStrataPreparation(stage)) return t('hub:strata.preparing')
  if (stage?.kind === 'splash-queued') return t('hub:splash.phase.queued')
  if (stage?.kind === 'splash-preparing') return t('hub:splash.phase.preparing')
  if (stage?.kind === 'splash-publishing') return t('hub:splash.phase.publishing')
  if (stage?.kind === 'splash-shared-draft') return t('hub:splash.phase.sharedDraft')
  if (stage?.kind === 'splash-confirmation') return t('hub:splash.confirmReplacement')
  if (total > 0) return `${Math.round(progress * 100)}%`
  return downloadStageLabel(t, stage) ?? t('common:downloadPanel.preparing')
}

export function isStrataPreparation(stage?: { kind: string }): boolean {
  return stage?.kind === 'strata-preparing'
}

/**
 * What the downloader is doing instead of moving bytes — reconnecting after a
 * failure, or waiting on a connection that went quiet — or null when it is
 * simply downloading (or still connecting, which reads as "Starting…").
 */
export function downloadStageLabel(
  t: (key: string, vars?: Record<string, unknown>) => string,
  stage?: { kind: string; attempt: number; maxAttempts: number }
): string | null {
  if (stage?.kind === 'installing') return t('downloads:queue.installing')
  if (isStrataPreparation(stage)) return t('hub:strata.preparing')
  if (stage?.kind === 'splash-queued') return t('hub:splash.phase.queued')
  if (stage?.kind === 'splash-preparing') return t('hub:splash.phase.preparing')
  if (stage?.kind === 'splash-publishing') return t('hub:splash.phase.publishing')
  if (stage?.kind === 'splash-shared-draft') return t('hub:splash.phase.sharedDraft')
  if (stage?.kind === 'splash-confirmation') return t('hub:splash.confirmReplacement')
  if (stage?.kind === 'stalled') return t('common:downloadPanel.stalled')
  if (stage?.kind === 'retrying')
    return t('common:downloadPanel.retrying', {
      attempt: stage.attempt,
      maxAttempts: stage.maxAttempts,
    })
  return null
}

/**
 * A transfer's readout on one line: `42% · 4.20 / 12.40 GB · 7m 36s left`,
 * `Paused · 4.20 / 12.40 GB`, `42% · Stalled, reconnecting… · 4.20 / 12.40 GB`,
 * or what the downloader is doing before the first byte.
 *
 * The parts are ordered by how much they matter, so a line that has to be
 * cut loses the estimate at its end and never the size. The speed is not one
 * of them: it is what pushed the panel's row past its width, and the estimate
 * already folds it in. A transfer that is stalled or reconnecting has no
 * estimate at all — the last one described a connection that is gone. The
 * reply gate quotes a running download the same way.
 */
export function formatDownloadReadout(
  t: (key: string, vars?: Record<string, unknown>) => string,
  download: {
    progress: number
    current: number
    total: number
    bytesPerSecond?: number | null
    stage?: { kind: string; attempt: number; maxAttempts: number }
    paused?: boolean
  }
): string {
  if (!download.paused && isStrataPreparation(download.stage))
    return t('hub:strata.preparingWithHint')
  // Before the first byte the status word already is the stage.
  const stageNote =
    download.paused || download.stage?.kind === 'installing' || !(download.total > 0)
      ? null
      : downloadStageLabel(t, download.stage)
  const eta =
    download.paused || stageNote
      ? null
      : formatEta(download.total - download.current, download.bytesPerSecond)
  return [
    downloadStatusLabel(t, download),
    stageNote,
    download.total > 0 && formatProgressPair(download.current, download.total),
    eta && t('common:downloadPanel.left', { eta }),
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * The first-run strip's line, for a row that shows its percent apart:
 * `Downloading · 4.20 / 12.40 GB · 7m 36s left`, `Paused · 4.20 / 12.40 GB`,
 * `Stalled, reconnecting… · 4.20 / 12.40 GB`, or what the downloader is doing
 * before the first byte. The same parts as `formatDownloadReadout`, with a
 * word for the state where that one puts the percent. `runningWord: false`
 * leaves "Downloading" out of a transfer that is simply running, for a row
 * too narrow to keep the estimate otherwise; the other states keep theirs.
 */
export function formatDownloadStatusLine(
  t: (key: string, vars?: Record<string, unknown>) => string,
  download: {
    current: number
    total: number
    bytesPerSecond?: number | null
    stage?: { kind: string; attempt: number; maxAttempts: number }
    paused?: boolean
  },
  { runningWord = true }: { runningWord?: boolean } = {}
): string {
  if (!download.paused && isStrataPreparation(download.stage))
    return t('hub:strata.preparingWithHint')
  const stageNote = download.paused
    ? null
    : downloadStageLabel(t, download.stage)
  const state = download.paused
    ? t('common:downloadPanel.paused')
    : (stageNote ??
      (download.total > 0
        ? runningWord && t('common:downloading')
        : t('common:downloadPanel.preparing')))
  const eta =
    download.paused || stageNote
      ? null
      : formatEta(download.total - download.current, download.bytesPerSecond)
  return [
    state,
    download.total > 0 && formatProgressPair(download.current, download.total),
    eta && t('common:downloadPanel.left', { eta }),
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * Strip the HuggingFace org prefix for display: `unsloth/Qwen3-4B-GGUF` reads
 * as `Qwen3-4B-GGUF`. The full id stays in the `title` attribute.
 */
export function shortModelName(id: string): string {
  const slash = id.lastIndexOf('/')
  return slash >= 0 && slash < id.length - 1 ? id.slice(slash + 1) : id
}

// ===== Speed sampling =====

/**
 * Rolling speed estimate for one transfer.
 *
 * `bytesPerSecond` is exponentially smoothed: raw deltas between progress
 * events swing wildly (the downloader emits every 10 MB, so the interval is
 * whatever the connection happened to do), and an ETA computed from the raw
 * delta jumps around enough to read as broken.
 */
export type SpeedSample = {
  bytesPerSecond: number
  /** Byte count at the last accepted sample. */
  atBytes: number
  /** `Date.now()` of the last accepted sample. */
  atTime: number
}

/** Ignore intervals shorter than this — they divide by near-zero elapsed time. */
const MIN_SAMPLE_MS = 400
/** Weight of the newest observation. Low enough to ride out a stalled chunk. */
const SMOOTHING = 0.3

export function newSpeedSample(bytes = 0, now = Date.now()): SpeedSample {
  return { bytesPerSecond: 0, atBytes: bytes, atTime: now }
}

/**
 * Fold a new byte count into a speed estimate.
 *
 * Returns the previous sample unchanged when the observation is not usable
 * yet, so callers can store the result unconditionally.
 */
export function advanceSpeedSample(
  previous: SpeedSample | undefined,
  bytes: number,
  now = Date.now()
): SpeedSample {
  if (!previous) return newSpeedSample(bytes, now)

  // A restarted or resumed transfer resets the byte counter. Carrying the old
  // baseline forward would report a huge negative-turned-positive delta.
  if (bytes < previous.atBytes) return newSpeedSample(bytes, now)

  const elapsed = now - previous.atTime
  if (elapsed < MIN_SAMPLE_MS || bytes <= previous.atBytes) return previous

  const instant = ((bytes - previous.atBytes) * 1000) / elapsed
  const bytesPerSecond =
    previous.bytesPerSecond > 0
      ? previous.bytesPerSecond * (1 - SMOOTHING) + instant * SMOOTHING
      : instant

  return { bytesPerSecond, atBytes: bytes, atTime: now }
}

/** Bytes done over bytes known, across the rows that know their size. */
export function overallProgress(items: ReadonlyArray<{
  current: number
  total: number
  stage?: { kind: string }
  sharedDraft?: { key: string; current: number; total: number }
}>): number | null {
  let current = 0
  let total = 0
  const drafts = new Map<string, { current: number; total: number }>()
  for (const item of items) {
    if (item.total <= 0 || isStrataPreparation(item.stage)) continue
    const shared = item.sharedDraft
    current += Math.max(0, Math.min(item.current, item.total) - (shared?.current ?? 0))
    total += Math.max(0, item.total - (shared?.total ?? 0))
    if (shared) {
      const prior = drafts.get(shared.key)
      drafts.set(shared.key, {
        current: Math.max(prior?.current ?? 0, Math.min(shared.current, shared.total)),
        total: Math.max(prior?.total ?? 0, shared.total),
      })
    }
  }
  for (const draft of drafts.values()) {
    current += draft.current
    total += draft.total
  }
  return total > 0 ? current / total : null
}
