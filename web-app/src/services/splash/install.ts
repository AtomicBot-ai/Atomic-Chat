import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { DownloadEvent, events } from '@janhq/core'
import type {
  SplashBinding,
  SplashCheckResult,
  SplashMaintenance,
  SplashMaintenanceAuthorization,
  SplashVariantDescriptor,
  SplashOwnerKey,
} from '@atomic-chat/core/contracts'
import { useFavoriteModel } from '@/hooks/useFavoriteModel'
import { useDownloadStore, type DownloadStage, type SharedDraftProgress } from '@/hooks/useDownloadStore'
import {
  downloadProxyConfig,
  emitTransferError,
  emitTransferProgress,
  emitTransferSuccess,
} from '@/services/diffusion/transfer'
import type { SplashInstallPlan } from './install-plan'

export interface SplashJob {
  id: string
  name: string
  model_id: string
  variant_id: string
  owner?: SplashOwnerKey
  draft_key?: string | null
  running?: boolean
  retain_downloads?: boolean
  display?: {
    source_repo?: string | null
    quant?: string | null
    loop?: boolean
    fingerprint?: string | null
  }
  phase:
    | 'queued'
    | 'transferring'
    | 'paused'
    | 'preparing'
    | 'awaiting-confirmation'
    | 'publishing'
    | 'installed'
    | 'failed'
    | 'cancelled'
  preview?: SplashReplacementConfirmation | null
  error?: string | null
}

export type SplashReplacementConfirmation = Pick<SplashMaintenance, 'revision' | 'dependencies'>

export interface SplashRemovalPreview {
  source_version: string
  maintenance: SplashMaintenance
}

export function splashRemovalOwner(provider: string, modelId: string): SplashOwnerKey | undefined {
  switch (provider) {
    case 'llamacpp':
    case 'llamacpp-upstream':
    case 'atomic-prism':
    case 'mlx':
    case 'splash':
      return { provider, model_id: modelId, variant_id: 'model-removal' }
    default:
      return undefined
  }
}

export function previewSplashSourceRemoval(owner: SplashOwnerKey) {
  return invoke<SplashRemovalPreview>('atomic_splash_preview_source_removal', { owner })
}

export async function removeSplashSource(preview: SplashRemovalPreview) {
  await invoke<void>('atomic_splash_remove_source', { preview })
  collectUnusedSplashDrafts()
}

export function checkSplashPlan(plan: SplashInstallPlan) {
  return invoke<SplashCheckResult>('atomic_core_call', {
    method: 'POST',
    path: '/models/splash/check',
    body: {
      descriptor: {
        ...plan.descriptor,
        files: plan.files.map(({ group, role, relative_path, size, sha256, local_path }) => ({
          group, role, relative_path, size, sha256, ...(local_path ? { local_path } : {}),
        })),
      },
    },
  })
}

export function checkSplashBinding(binding: SplashBinding) {
  return invoke<SplashCheckResult>('atomic_core_call', {
    method: 'POST',
    path: '/models/splash/check',
    body: { model_id: binding.model_id, variant_id: binding.variant_id, owner: binding.owner },
  })
}

export async function planSplashRebind(binding: SplashBinding, folder: string, name: string) {
  const { descriptor, rebind_from } = await invoke<{
    descriptor: SplashVariantDescriptor
    rebind_from: string
  }>('atomic_core_call', {
    method: 'POST',
    path: '/models/splash/rebind-plan',
    body: { launch_id: binding.launch_id ?? binding.model_id, fingerprint: binding.fingerprint, folder },
  })
  const { files, ...identity } = descriptor
  const pins = files.map(({ group, role, relative_path, size, sha256, local_path }) => ({
    group, role, relative_path, size, sha256, local_path,
  }))
  return { name, descriptor: identity, files: pins, rebind_from } satisfies SplashInstallPlan
}

export function listSplashJobs() {
  return invoke<SplashJob[]>('atomic_splash_jobs')
}

export function splashJobPlan(jobId: string) {
  return invoke<SplashInstallPlan>('atomic_splash_job_plan', { jobId })
}

export function collectUnusedSplashDrafts() {
  void invoke<number>('atomic_splash_cleanup_drafts').catch(console.warn)
}

export async function detachSplashBinding(binding: SplashBinding) {
  const { model_id, variant_id, owner, fingerprint } = binding
  const post = <T>(path: string, body: unknown) =>
    invoke<T>('atomic_core_call', { method: 'POST', path, body })
  const root = '/models/splash/maintenance'
  const preview = await post<SplashMaintenance>(root, {
    action: 'detach',
    request_id: crypto.randomUUID(),
    owner,
    expected_version: fingerprint,
    binding: { model_id, variant_id },
  })
  const path = `${root}/${encodeURIComponent(preview.operation_id)}`
  const confirmed = await post<SplashMaintenanceAuthorization>(`${path}/confirm`, {
    revision: preview.revision,
    dependencies: preview.dependencies,
  })
  if (!confirmed.permit)
    throw new Error('The Splash binding changed before confirmation.')
  await post(`${path}/decide`, { permit: confirmed.permit, ready: true })
  await post(`${path}/finish`, { permit: confirmed.permit })
  if (binding.launch_id) useFavoriteModel.getState().removeFavorite(binding.launch_id)
  collectUnusedSplashDrafts()
}

const prefix = 'splash-'
export const splashJobTask = (id: string) => prefix + id
export const isSplashJobId = (id: string) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
export const splashJobIdFromTask = (task: string) => {
  const id = task.slice(prefix.length)
  return task.startsWith(prefix) && isSplashJobId(id) ? id : undefined
}
export const isSplashJobTask = (id: string) => splashJobIdFromTask(id) !== undefined

export function pauseSplashJob(taskId: string) {
  return invoke<void>('atomic_splash_pause', {
    jobId: taskId.slice(prefix.length),
  })
}

export async function cancelSplashJob(taskId: string) {
  const jobId = taskId.slice(prefix.length)
  await invoke<void>('atomic_splash_cancel', { jobId })
  const active = running.get(jobId)
  if (active) await active.catch(() => undefined)
  const job = (await listSplashJobs()).find(({ id }) => id === jobId)
  if (job?.phase !== 'cancelled') throw new Error(job?.error ?? 'Splash did not cancel the installation.')
  if (!active) {
    events.emit(DownloadEvent.onFileDownloadStopped, {
      modelId: taskId,
      downloadType: 'Model',
    })
  }
  collectUnusedSplashDrafts()
}

export function resumeSplashJob(taskId: string, token?: string) {
  return acquireSplashJob(taskId.slice(prefix.length), token)
}

const running = new Map<string, Promise<SplashJob>>()

export function acquireSplashJob(
  jobId: string,
  token?: string,
  plan?: SplashInstallPlan,
  confirmation?: SplashReplacementConfirmation
) {
  const pending = running.get(jobId)
  if (pending) return pending
  const task = splashJobTask(jobId)
  const promise = (async () => {
    const store = useDownloadStore.getState()
    let transferred = 0
    let total = 0
    let unlistenProgress: (() => void) | undefined
    let unlistenState: (() => void) | undefined
    try {
      unlistenState = await listen<SplashJob>(
        'atomic-splash-job-changed',
        ({ payload }) => {
          if (payload.id !== jobId) return
          store.setDownloadOrigin(task, payload.name)
          if (['queued', 'transferring', 'preparing', 'publishing'].includes(payload.phase)) {
            store.updateStage(task, {
              kind: 'splash-' + payload.phase,
              attempt: 0,
              maxAttempts: 0,
            })
          }
        }
      )
      unlistenProgress = await listen<{
        transferred: number
        total: number
        stage?: DownloadStage
        sharedDraft?: SharedDraftProgress
      }>(`download-${task}`, ({ payload }) => {
        if (payload.stage) {
          store.updateStage(task, payload.stage)
          return
        }
        transferred = Math.max(transferred, payload.transferred)
        total = Math.max(total, payload.total)
        emitTransferProgress(task, 'Model', transferred, total, payload.sharedDraft)
      })
      store.addLocalDownloadingModel(task)
      store.clearPausedDownload(task)
      if (plan) store.setDownloadOrigin(task, plan.name)
      emitTransferProgress(task, 'Model', 0, 0, null)
      store.updateStage(task, { kind: 'splash-queued', attempt: 0, maxAttempts: 0 })
      const installed = await invoke<SplashJob>('atomic_splash_acquire', {
        jobId,
        ...(plan ? { plan } : {}),
        ...(confirmation ? { confirmation } : {}),
        token,
        proxy: downloadProxyConfig(),
      })
      if (installed.phase === 'installed') {
        emitTransferSuccess(task, 'Model', total)
        collectUnusedSplashDrafts()
      } else if (installed.phase === 'awaiting-confirmation') {
        store.updateStage(task, { kind: 'splash-confirmation', attempt: 0, maxAttempts: 0 })
        store.markResumableDownload(task)
      }
      return installed
    } catch (error) {
      const summary = await listSplashJobs()
        .then((rows) => rows.find(({ id }) => id === jobId))
        .catch(() => undefined)
      if (summary?.phase === 'paused') {
        store.markPausedDownload(task)
        store.markResumableDownload(task)
      } else if (summary?.phase === 'cancelled') {
        events.emit(DownloadEvent.onFileDownloadStopped, {
          modelId: task,
          downloadType: 'Model',
        })
      } else {
        emitTransferError(task, 'Model', String(error))
      }
      throw error
    } finally {
      unlistenState?.()
      unlistenProgress?.()
    }
  })().finally(() => running.delete(jobId))
  running.set(jobId, promise)
  return promise
}
