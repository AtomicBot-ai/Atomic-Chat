import { localStorageKey } from '@/constants/localStorage'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { useOnboardingStore } from '@/stores/onboarding-store'

const CANCEL_TTL_MS = 15000

const requestedCancellations = new Map<string, number>()

export function wasDownloadCancellationRequested(id: string): boolean {
  const requestedAt = requestedCancellations.get(id)
  if (!requestedAt) return false

  if (Date.now() - requestedAt > CANCEL_TTL_MS) {
    requestedCancellations.delete(id)
    return false
  }

  return true
}

export function clearDownloadCancellationRequested(id: string) {
  requestedCancellations.delete(id)
}

// Native install journals and checkpoint plans keep their partial files for an
// explicit retry. Remember which tasks the user removed from startup recovery.
const recoveryKey = (id: string) => localStorageKey.cancelledDownloadPrefix + id

// Stopping the current transfer must still work when storage is full or disabled.
const unsaved = new Map<string, boolean>()

function setRecoveryDismissed(id: string, dismissed: boolean) {
  try {
    if (dismissed) localStorage.setItem(recoveryKey(id), '1')
    else localStorage.removeItem(recoveryKey(id))
    unsaved.delete(id)
  } catch (error) {
    unsaved.set(id, dismissed)
    console.warn('[downloads] Could not save the recovery preference:', error)
  }
}

export function dismissDownloadRecovery(id: string) {
  setRecoveryDismissed(id, true)
}

export function isDownloadRecoveryDismissed(id: string) {
  try {
    return unsaved.get(id) ?? localStorage.getItem(recoveryKey(id)) !== null
  } catch {
    return false
  }
}

export function allowDownloadRecovery(id: string) {
  setRecoveryDismissed(id, false)
  clearDownloadCancellationRequested(id)
}

/** Forget the transfer before waiting for a transport that may already be stopped. */
export function prepareDownloadCancellation(id: string, name = id): boolean {
  const store = useDownloadStore.getState()
  const keys = new Set([id, name])
  const paused = [...keys].some((key) => store.pausedDownloads.has(key))
  for (const key of keys) {
    requestedCancellations.set(key, Date.now())
    store.markResumableDownload(key)
    store.clearPausedDownload(key)
    store.clearResumeParams(key)
    if (paused) {
      store.removeDownload(key)
      store.removeLocalDownloadingModel(key)
      store.clearDownloadOrigin(key)
    }
  }

  const onboarding = useOnboardingStore.getState()
  for (const job of onboarding.jobs) {
    if (job.taskId === id && job.phase !== 'done') onboarding.dequeue(job.key)
  }
  return paused
}
