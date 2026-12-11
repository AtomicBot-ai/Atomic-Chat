/**
 * File transfer for diffusion downloads — backend archives and checkpoints.
 *
 * Both go through the ordinary `download-extension` pipeline so the standard
 * download panel, the proxy setting and the Rust size/sha256 verification all
 * apply unchanged. What differs from a chat-model download is only the task id
 * and the save path, which is why this is a thin wrapper and not an engine.
 */

import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import {
  DownloadEvent,
  events,
  atomicDownloadFiles,
  prepareAtomicDownload,
  type AtomicDownloadSource,
} from '@janhq/core'

import { useProxyConfig } from '@/hooks/useProxyConfig'
import type { SharedDraftProgress } from '@/hooks/useDownloadStore'

/** What the Rust `download_files` command accepts per file. */
export type TransferItem = {
  url: string
  save_path: string
  proxy?: Record<string, string | string[] | boolean>
  sha256?: string
  size?: number
  /** Surfaces in the validation toasts; keep it equal to the panel's row id. */
  model_id?: string
  /**
   * What a partial file is matched against on resume, in place of `url`: a
   * fresh signed link to the same file keeps the bytes already on disk.
   */
  resume_key?: string
  source?: AtomicDownloadSource
  purpose?: string
}

export type TransferProgress = (transferred: number, total: number) => void

type DownloadManagerLike = {
  downloadFiles?: (
    items: TransferItem[],
    taskId: string,
    onProgress?: TransferProgress,
    resume?: boolean
  ) => Promise<void>
  cancelDownload?: (taskId: string) => Promise<void>
}

export const DOWNLOAD_EXTENSION_NAME = '@janhq/download-extension'

// Hosts that may receive the Hugging Face access token. Mirrors
// `HF_AUTH_HOSTS` in extensions/download-extension: sending the token to any
// other host makes that host answer 401.
const HF_AUTH_HOSTS: readonly string[] = ['huggingface.co', 'hf.co']

export function isHfHost(url: string): boolean {
  try {
    const host = new URL(url).host.toLowerCase()
    return HF_AUTH_HOSTS.some(
      (allowed) => host === allowed || host.endsWith(`.${allowed}`)
    )
  } catch {
    return false
  }
}

/**
 * The task id is embedded in a Tauri event name (`download-${taskId}`), and
 * Tauri accepts only `[A-Za-z0-9_/:-]` there. Family ids carry dots
 * (`flux.1`), release tags carry dots and hashes; collapse everything else.
 */
export function sanitizeTaskId(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '_')
}

export function getDownloadManager(): DownloadManagerLike | undefined {
  return window.core?.extensionManager?.getByName(DOWNLOAD_EXTENSION_NAME) as
    | DownloadManagerLike
    | undefined
}

/**
 * The proxy the Rust downloader should route through (Settings → Proxy),
 * in the shape `download_files` expects. Mirrors `getProxyConfig` in the
 * llama.cpp extensions, which the web app cannot import.
 */
export function downloadProxyConfig():
  | Record<string, string | string[] | boolean>
  | undefined {
  const state = useProxyConfig.getState()
  if (!state.proxyEnabled || !state.proxyUrl) return undefined
  const proxy: Record<string, string | string[] | boolean> = {
    url: state.proxyUrl,
  }
  if (state.proxyUsername && state.proxyPassword) {
    proxy.username = state.proxyUsername
    proxy.password = state.proxyPassword
  }
  const noProxy = state.noProxy
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
  if (noProxy.length > 0) proxy.no_proxy = noProxy
  proxy.ignore_ssl = state.proxyIgnoreSSL
  proxy.verify_proxy_ssl = state.verifyProxySSL
  proxy.verify_proxy_host_ssl = state.verifyProxyHostSSL
  proxy.verify_peer_ssl = state.verifyPeerSSL
  proxy.verify_host_ssl = state.verifyHostSSL
  return proxy
}

/** Progress payload the download panel and `useDownloadStore` consume. */
export function emitTransferProgress(
  id: string,
  downloadType: 'Model' | 'Backend',
  transferred: number,
  total: number,
  sharedDraft?: SharedDraftProgress | null
): void {
  events.emit(DownloadEvent.onFileDownloadUpdate, {
    modelId: id,
    percent: total > 0 ? transferred / total : 0,
    size: { transferred, total },
    downloadType,
    ...(sharedDraft !== undefined && { sharedDraft }),
  })
}

export function emitTransferSuccess(
  id: string,
  downloadType: 'Model' | 'Backend',
  totalBytes: number
): void {
  events.emit(DownloadEvent.onFileDownloadSuccess, {
    modelId: id,
    downloadType,
    size: { transferred: totalBytes, total: totalBytes },
  })
}

export function emitTransferError(
  id: string,
  downloadType: 'Model' | 'Backend',
  error: unknown
): void {
  events.emit(DownloadEvent.onFileDownloadError, {
    modelId: id,
    downloadType,
    error: error instanceof Error ? error.message : String(error),
  })
}

/**
 * The Rust downloader's own wording for a file that arrived but failed its
 * size/sha256 check (`validate_downloaded_file`). Same list the llama.cpp
 * extensions match on.
 */
export function isTransferValidationError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return (
    message.includes('Hash verification failed') ||
    message.includes('Size verification failed') ||
    message.includes('Failed to verify file')
  )
}

/**
 * A validation failure is its own terminal event, not a transfer error: the
 * panel's handler for it closes the "verifying…" toast the Rust side opened
 * and tells the user the file was removed, which the generic error path does
 * neither of.
 */
export function emitTransferValidationFailed(id: string, error: unknown): void {
  events.emit(DownloadEvent.onModelValidationFailed, {
    modelId: id,
    downloadType: 'Model',
    error: error instanceof Error ? error.message : String(error),
    reason: 'validation_failed',
  })
}

export type TransferOptions = {
  onProgress?: TransferProgress
  resume?: boolean
  /**
   * Explicit Hugging Face token. When given, the transfer bypasses the
   * extension's own token setting and attaches this one — only if every URL
   * in the batch is a Hugging Face host, exactly like the extension does.
   */
  hfToken?: string
}

const preparingTransfers = new Map<string, AbortController>()

/** Resolve the complete model before splitting execution around shared files. */
export async function prepareTransferFiles(
  items: TransferItem[],
  taskId: string,
  token?: string
) {
  const controller = new AbortController()
  preparingTransfers.set(taskId, controller)
  try {
    const plan = await prepareAtomicDownload(items, {
      token,
      signal: controller.signal,
    })
    controller.signal.throwIfAborted()
    return plan
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Download cancelled')
    throw error
  } finally {
    preparingTransfers.delete(taskId)
  }
}

async function rawTransfer(
  items: TransferItem[],
  taskId: string,
  headers: Record<string, string>,
  options: TransferOptions
): Promise<void> {
  const controller = new AbortController()
  preparingTransfers.set(taskId, controller)
  let unlisten: (() => void) | undefined
  try {
    items = await atomicDownloadFiles(taskId, items, options.resume ?? false, {
      token: options.hfToken,
      signal: controller.signal,
    })
    unlisten = await listen<{ transferred: number; total: number }>(
      `download-${taskId}`,
      (event) =>
        options.onProgress?.(event.payload.transferred, event.payload.total)
    )
    controller.signal.throwIfAborted()
    await invoke<void>('download_files', {
      items,
      taskId,
      headers,
      resume: options.resume ?? false,
    })
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Download cancelled')
    throw error
  } finally {
    unlisten?.()
    preparingTransfers.delete(taskId)
  }
}

/** Download `items` under `taskId`; resolves once every file is on disk and verified. */
export async function transferFiles(
  items: TransferItem[],
  taskId: string,
  options: TransferOptions = {}
): Promise<void> {
  if (options.hfToken) {
    const allHf = items.every((item) => isHfHost(item.url))
    const headers: Record<string, string> = allHf
      ? { Authorization: `Bearer ${options.hfToken}` }
      : {}
    await rawTransfer(items, taskId, headers, options)
    return
  }
  const manager = getDownloadManager()
  if (manager?.downloadFiles) {
    await manager.downloadFiles(
      items,
      taskId,
      options.onProgress,
      options.resume ?? false
    )
    return
  }
  await rawTransfer(items, taskId, {}, options)
}

export async function cancelTransfer(taskId: string): Promise<void> {
  preparingTransfers.get(taskId)?.abort()
  const manager = getDownloadManager()
  if (manager?.cancelDownload) {
    await manager.cancelDownload(taskId)
    return
  }
  await invoke<void>('cancel_download_task', { taskId })
}
