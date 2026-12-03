/**
 * Diffusion checkpoints on disk: planning, downloading, listing, deleting,
 * and turning a catalog entry into the plugin's load request.
 *
 * An *artifact* is one family + one quant (`z-image:q4_k_m`). Its transformer
 * lives under `<modelsRoot>/<family>/`, its side files (VAE, text encoders)
 * under `<modelsRoot>/shared/<owner>--<repo>/`, so the 8 GB Qwen3 text encoder
 * that Z-Image and FLUX.2 Klein both use is downloaded once and shared.
 *
 * Downloads go through the ordinary download pipeline (`services/diffusion/
 * transfer.ts`), never through the plugin, which is only ever handed the
 * resolved absolute paths at load time. The planning functions are pure so
 * the de-duplication and the "already on disk" logic can be tested directly.
 */

import { allowDownloadRecovery, dismissDownloadRecovery, isDownloadRecoveryDismissed, prepareDownloadCancellation } from '@/lib/downloadRecovery'
import { readAtomicDownloadPlan, saveAtomicDownloadPlan } from '@janhq/core'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { BASELINE_DIFFUSION_CATALOG } from '@/services/diffusion-catalog-baseline'
import { getServiceHub } from '@/hooks/useServiceHub'
import {
  DIFFUSION_SHARED_DIR,
  getDiffusionPaths,
  joinDiffusionPath,
} from '@/lib/diffusion/config'
import {
  DIFFUSION_FAMILY_IDS,
  findQuant,
  sanitizeDiffusionFamily,
  type DiffusionCatalog,
  type DiffusionCatalogFamily,
  type DiffusionCatalogFile,
  type DiffusionCatalogQuant,
} from '@/services/diffusion-catalog-registry'
import {
  cancelTransfer,
  downloadProxyConfig,
  emitTransferError,
  emitTransferProgress,
  emitTransferSuccess,
  emitTransferValidationFailed,
  isTransferValidationError,
  sanitizeTaskId,
  transferFiles,
  prepareTransferFiles,
  type TransferItem,
} from '@/services/diffusion/transfer'
import type {
  DiffusionEngineId,
  DiffusionFamilyDefaults,
  DiffusionFamilyId,
  DiffusionFamilyRanges,
  DiffusionModelFile,
  DiffusionModelFiles,
  DiffusionOffloadPolicy,
  ImageWorkflowId,
  LoadDiffusionModelRequest,
} from '@/services/diffusion/types'

export type DiffusionArtifactEntryKind =
  | 'transformer'
  | 'vae'
  | 'audio_vae'
  | 'text_encoder'

export type DiffusionArtifactEntry = {
  kind: DiffusionArtifactEntryKind
  repo: string
  /** Path inside the repo, as the catalog spells it. */
  filename: string
  url: string
  bytes: number
  sha256?: string
  /** Text encoders only. */
  field?: DiffusionCatalogFile['field']
  /** `/`-separated path below the models root; what `DiffusionModelFile.relativePath` reports. */
  relativePath: string
  /** Absolute save path below `modelsRoot`. */
  savePath: string
  /** Whether this file is needed for the workflow this plan was built for. */
  required: boolean
  /** A listed file with the same relative path and the same byte count. */
  present: boolean
}

export type DiffusionArtifactPlan = {
  artifactId: string
  family: DiffusionFamilyId
  quantId: string
  entries: DiffusionArtifactEntry[]
  totalBytes: number
  missingBytes: number
}

export type InstalledArtifact = {
  id: string
  family: DiffusionFamilyId
  quantId: string
  /** Total on-disk footprint the artifact needs, shared files included. */
  bytes: number
  complete: boolean
  /** Relative paths still missing; empty when `complete`. */
  missing: string[]
}

const TASK_ID_PREFIX = 'diffusion-model-'

export function artifactId(family: string, quantId: string): string {
  return `${family}:${quantId}`
}

export function parseArtifactId(
  id: string
): { family: DiffusionFamilyId; quantId: string } | null {
  const separator = id.indexOf(':')
  if (separator <= 0 || separator === id.length - 1) return null
  const family = id.slice(0, separator)
  const quantId = id.slice(separator + 1)
  if (!(DIFFUSION_FAMILY_IDS as readonly string[]).includes(family)) return null
  return { family: family as DiffusionFamilyId, quantId }
}

/** Download-panel row id; dots and colons collapse to `_` for Tauri's event alphabet. */
export function diffusionDownloadTaskId(artifact: string): string {
  return `${TASK_ID_PREFIX}${sanitizeTaskId(artifact)}`
}

export function isDiffusionModelDownloadTaskId(id: string): boolean {
  return id.startsWith(TASK_ID_PREFIX)
}

export type ResolvedDiffusionDownloadTask = {
  artifactId: string
  family: DiffusionCatalogFamily
  quant: DiffusionCatalogQuant
}

/**
 * Resolve the sanitized task id shown by the global download panel back to
 * the catalog entry that created it.
 *
 * This deliberately regenerates ids instead of trying to split the task id:
 * both `.` and `:` become `_`, and family and quant ids may already contain
 * underscores. If a malformed catalog makes two entries collapse to the same
 * task id, returning null is safer than resuming the wrong checkpoint.
 */
export function resolveDiffusionDownloadTaskId(
  catalog: DiffusionCatalog,
  taskId: string
): ResolvedDiffusionDownloadTask | null {
  if (!isDiffusionModelDownloadTaskId(taskId)) return null

  let resolved: ResolvedDiffusionDownloadTask | null = null
  for (const family of catalog.families) {
    for (const quant of family.transformer.quants) {
      const id = artifactId(family.id, quant.id)
      if (diffusionDownloadTaskId(id) !== taskId) continue
      if (resolved) return null
      resolved = { artifactId: id, family, quant }
    }
  }
  return resolved
}

/** `unsloth/Z-Image-Turbo-ComfyUI` → `unsloth--Z-Image-Turbo-ComfyUI`. */
export function sharedRepoDir(repo: string): string {
  return repo.replace(/\//g, '--')
}

export function hfResolveUrl(
  repo: string,
  filename: string,
  revision = 'main'
): string {
  return `https://huggingface.co/${repo}/resolve/${encodeURIComponent(revision)}/${filename}`
}

const fileIdentity = (file: DiffusionCatalogFile) =>
  `${file.repo}/${file.filename}:${file.bytes}:${file.sha256}`

// Older remote catalogs and caches have hashes and sizes but no revision.
// Use a bundled pin only for the exact same artifact; never apply an old
// revision to a publisher's new size/hash pair.
const bundledRevisions = new Map(
  BASELINE_DIFFUSION_CATALOG.families
    .flatMap((family) => [
      ...family.transformer.quants.map((quant) => ({
        ...quant,
        repo: family.transformer.repo,
        revision: quant.revision ?? family.transformer.revision,
      })),
      ...(family.vae ? [family.vae] : []),
      ...(family.audio_vae ? [family.audio_vae] : []),
      ...family.text_encoders,
    ])
    .filter((file) => file.revision && file.sha256)
    .map((file) => [fileIdentity(file), file.revision!] as const)
)

const basenameOf = (filename: string): string =>
  filename
    .split('/')
    .filter((s) => s.length > 0)
    .pop() ?? filename

const normalizeRelative = (path: string): string =>
  path.replace(/\\/g, '/').replace(/^\/+/, '')

/** Qwen-Image-2.1 only needs its VLM projector for reference-conditioned work. */
export const workflowNeedsLlmVision = (workflow: ImageWorkflowId): boolean =>
  workflow === 'reference' || workflow === 'edit'

const isPresent = (
  files: DiffusionModelFile[],
  relativePath: string,
  savePath: string,
  bytes: number
): boolean =>
  files.some(
    (file) =>
      file.bytes === bytes &&
      (normalizeRelative(file.relativePath) === relativePath ||
        file.path === savePath)
  )

/**
 * Everything one artifact needs on disk, with what is already there marked.
 * Pure. Throws for a quant the family does not list.
 */
export function planArtifactDownload(
  family: DiffusionCatalogFamily,
  quantId: string,
  files: DiffusionModelFile[],
  modelsRoot: string,
  opts: { workflow?: ImageWorkflowId } = {}
): DiffusionArtifactPlan {
  const quant = findQuant(family, quantId)
  if (!quant) {
    throw new Error(`Family ${family.id} has no quant "${quantId}"`)
  }

  const entries: DiffusionArtifactEntry[] = []
  const seen = new Set<string>()
  const workflow = opts.workflow ?? 'create'
  const push = (
    kind: DiffusionArtifactEntryKind,
    file: DiffusionCatalogFile,
    relativePath: string
  ) => {
    // The same repo file listed twice within one family is one download.
    if (seen.has(relativePath)) return
    seen.add(relativePath)
    const savePath = joinDiffusionPath(modelsRoot, relativePath)
    entries.push({
      kind,
      repo: file.repo,
      filename: file.filename,
      url: hfResolveUrl(
        file.repo,
        file.filename,
        file.revision ?? bundledRevisions.get(fileIdentity(file))
      ),
      bytes: file.bytes,
      ...(file.sha256 ? { sha256: file.sha256 } : {}),
      ...(file.field ? { field: file.field } : {}),
      relativePath,
      savePath,
      required: file.field !== 'llm_vision' || workflowNeedsLlmVision(workflow),
      present: isPresent(files, relativePath, savePath, file.bytes),
    })
  }

  push(
    'transformer',
    {
      repo: family.transformer.repo,
      revision: family.transformer.revision,
      filename: quant.filename,
      bytes: quant.bytes,
      ...(quant.sha256 ? { sha256: quant.sha256 } : {}),
      ...(quant.revision ? { revision: quant.revision } : {}),
    },
    `${family.id}/${basenameOf(quant.filename)}`
  )
  if (family.vae) {
    push(
      'vae',
      family.vae,
      `${DIFFUSION_SHARED_DIR}/${sharedRepoDir(family.vae.repo)}/${basenameOf(family.vae.filename)}`
    )
  }
  if (family.audio_vae) {
    push(
      'audio_vae',
      family.audio_vae,
      `${DIFFUSION_SHARED_DIR}/${sharedRepoDir(family.audio_vae.repo)}/${basenameOf(family.audio_vae.filename)}`
    )
  }
  for (const encoder of family.text_encoders) {
    push(
      'text_encoder',
      encoder,
      `${DIFFUSION_SHARED_DIR}/${sharedRepoDir(encoder.repo)}/${basenameOf(encoder.filename)}`
    )
  }

  const required = entries.filter((entry) => entry.required)
  const totalBytes = required.reduce((sum, e) => sum + e.bytes, 0)
  const missingBytes = required
    .filter((e) => !e.present)
    .reduce((sum, e) => sum + e.bytes, 0)
  return {
    artifactId: artifactId(family.id, quantId),
    family: family.id,
    quantId,
    entries,
    totalBytes,
    missingBytes,
  }
}

/**
 * Every artifact whose transformer is on disk, complete or not. Pure: matched
 * on relative paths, so no models root is needed.
 *
 * "Complete" means everything a download fetches is there, i.e. the required
 * entries of the default (create) plan. An optional file — Qwen-Image-2.1's
 * vision projector — is never downloaded with the model, so counting it as
 * missing left a freshly downloaded model permanently incomplete. Workflows
 * that do need it check their own plan (`useImageArtifact`).
 */
export function listInstalledArtifacts(
  catalog: DiffusionCatalog,
  files: DiffusionModelFile[]
): InstalledArtifact[] {
  const installed: InstalledArtifact[] = []
  const candidates = new Map(
    catalog.families.flatMap((family) =>
      family.transformer.quants.map(
        (quant) =>
          [
            artifactId(family.id, quant.id),
            { family, quantId: quant.id },
          ] as const
      )
    )
  )
  for (const saved of installedDiffusionRequests())
    candidates.set(artifactId(saved.family.id, saved.quantId), saved)
  for (const { family, quantId } of candidates.values()) {
    const plan = planArtifactDownload(family, quantId, files, '')
    const transformer = plan.entries.find((e) => e.kind === 'transformer')
    if (!transformer?.present) continue
    const missing = plan.entries
      .filter((e) => e.required && !e.present)
      .map((e) => e.relativePath)
    installed.push({
      id: plan.artifactId,
      family: family.id,
      quantId,
      bytes: plan.totalBytes,
      complete: missing.length === 0,
      missing,
    })
  }
  return installed
}

/**
 * Which listed files removing an artifact frees, and which shared files stay
 * because another *installed* artifact still needs them. Pure.
 */
export function planArtifactDeletion(
  family: DiffusionCatalogFamily,
  quantId: string,
  files: DiffusionModelFile[],
  catalog: DiffusionCatalog
): { remove: DiffusionModelFile[]; kept: DiffusionModelFile[] } {
  const plan = planArtifactDownload(family, quantId, files, '')
  const target = artifactId(family.id, quantId)

  const stillNeeded = new Set<string>()
  for (const other of listInstalledArtifacts(catalog, files)) {
    if (other.id === target) continue
    const otherFamily = catalog.families.find((f) => f.id === other.family)
    if (!otherFamily) continue
    for (const entry of planArtifactDownload(
      otherFamily,
      other.quantId,
      files,
      ''
    ).entries) {
      if (entry.kind !== 'transformer') stillNeeded.add(entry.relativePath)
    }
  }

  const remove: DiffusionModelFile[] = []
  const kept: DiffusionModelFile[] = []
  for (const entry of plan.entries) {
    if (!entry.present) continue
    const file = files.find(
      (f) => normalizeRelative(f.relativePath) === entry.relativePath
    )
    if (!file) continue
    if (entry.kind !== 'transformer' && stillNeeded.has(entry.relativePath)) {
      kept.push(file)
    } else {
      remove.push(file)
    }
  }
  return { remove, kept }
}

/**
 * Delete an artifact's files through the plugin (which only ever deletes
 * below the models root). A shared side file survives while another
 * installed artifact still needs it.
 */
export async function deleteArtifact(
  family: DiffusionCatalogFamily,
  quantId: string,
  files: DiffusionModelFile[],
  catalog: DiffusionCatalog
): Promise<{ removed: string[]; kept: string[] }> {
  const { remove, kept } = planArtifactDeletion(family, quantId, files, catalog)
  const diffusion = getServiceHub().diffusion()
  const removed: string[] = []
  for (const file of remove) {
    await diffusion.deleteModelFile(file.path)
    removed.push(file.path)
  }
  return { removed, kept: kept.map((file) => file.path) }
}

const absolutePathOf = (
  entry: DiffusionArtifactEntry,
  files: DiffusionModelFile[]
): string =>
  files.find(
    (file) => normalizeRelative(file.relativePath) === entry.relativePath
  )?.path ?? entry.savePath

/**
 * A family's generation defaults in the plugin's shape. Pure. The load
 * request carries them, and the Images and Video forms read them before the
 * model is loaded (`lib/diffusion/capabilities.ts`).
 */
export function familyDefaults(
  family: DiffusionCatalogFamily
): DiffusionFamilyDefaults {
  const { defaults } = family
  return {
    steps: defaults.steps,
    cfgScale: defaults.cfg_scale,
    ...(defaults.guidance !== undefined ? { guidance: defaults.guidance } : {}),
    ...(defaults.sampling_method
      ? { samplingMethod: defaults.sampling_method }
      : {}),
    ...(defaults.flow_shift !== undefined
      ? { flowShift: defaults.flow_shift }
      : {}),
    width: defaults.width,
    height: defaults.height,
    ...(defaults.sigmas ? { sigmas: [...defaults.sigmas] } : {}),
    ...(family.video
      ? {
          video: {
            fps: family.video.fps,
            frames: family.video.frames,
            frameStep: family.video.frame_step,
            frameOffset: family.video.frame_offset,
            resolutionPresets: family.video.resolution_presets.map(
              ([w, h]) => [w, h] as [number, number]
            ),
          },
        }
      : {}),
  }
}

/** A family's ranges in the plugin's shape. Pure. */
export function familyRanges(
  family: DiffusionCatalogFamily
): DiffusionFamilyRanges {
  const { ranges } = family
  return {
    steps: [ranges.steps[0], ranges.steps[1]],
    dims: [ranges.dims[0], ranges.dims[1]],
    dimMultiple: ranges.dim_multiple,
    ...(family.video
      ? {
          frames: [
            family.video.frame_range[0],
            family.video.frame_range[1],
          ] as [number, number],
        }
      : {}),
  }
}

/**
 * The plugin's load request for an artifact. Pure. Side files map by their
 * catalog `field` onto the sd-cli flag slots; family defaults and ranges are
 * carried along so the plugin can validate requests without the catalog.
 */
export function buildLoadRequest(
  family: DiffusionCatalogFamily,
  quantId: string,
  files: DiffusionModelFile[],
  modelsRoot: string,
  opts: {
    offload: DiffusionOffloadPolicy
    offloadFallback?: DiffusionOffloadPolicy
    engine?: DiffusionEngineId
    threads?: number
    startupTimeoutSecs?: number
    workflow?: ImageWorkflowId
  }
): LoadDiffusionModelRequest {
  const quant = findQuant(family, quantId) as DiffusionCatalogQuant
  const workflow = opts.workflow ?? 'create'
  const plan = planArtifactDownload(family, quantId, files, modelsRoot, {
    workflow,
  })
  const transformer = plan.entries.find((e) => e.kind === 'transformer')
  if (!transformer) {
    throw new Error(`Family ${family.id} has no quant "${quantId}"`)
  }
  const modelFiles: DiffusionModelFiles = {
    diffusionModel: absolutePathOf(transformer, files),
  }
  for (const entry of plan.entries) {
    if (entry.kind === 'vae') {
      modelFiles.vae = absolutePathOf(entry, files)
      if (family.vae_format) modelFiles.vaeFormat = family.vae_format
    } else if (entry.kind === 'audio_vae') {
      modelFiles.audioVae = absolutePathOf(entry, files)
    } else if (entry.kind === 'text_encoder') {
      if (!entry.required) continue
      const path = absolutePathOf(entry, files)
      switch (entry.field) {
        case 'llm':
          modelFiles.llm = path
          break
        case 'llm_vision':
          modelFiles.llmVision = path
          break
        case 'qwen2vl':
          modelFiles.qwen2vl = path
          break
        case 'clip_l':
          modelFiles.clipL = path
          break
        case 't5xxl':
          modelFiles.t5xxl = path
          break
        case 'embeddings_connectors':
          modelFiles.embeddingsConnectors = path
          break
      }
    }
  }

  return {
    modelId: plan.artifactId,
    family: family.id,
    modality: family.modality,
    displayName: `${family.name} ${quant.label}`,
    files: modelFiles,
    defaults: familyDefaults(family),
    ranges: familyRanges(family),
    offload: opts.offload,
    ...(opts.offloadFallback ? { offloadFallback: opts.offloadFallback } : {}),
    ...(opts.engine ? { engine: opts.engine } : {}),
    ...(opts.threads !== undefined ? { threads: opts.threads } : {}),
    ...(opts.startupTimeoutSecs !== undefined
      ? { startupTimeoutSecs: opts.startupTimeoutSecs }
      : {}),
  }
}

export type DownloadArtifactOptions = {
  hfToken?: string
  resume?: boolean
  workflow?: ImageWorkflowId
  onProgress?: (progress: { transferred: number; total: number }) => void
}

/**
 * Save paths an artifact download is fetching right now, with the transfer
 * that owns each. Side files are shared between artifacts on purpose (one
 * T5-XXL serves every FLUX.1 family), so a second download started while the
 * first is still running plans the very same save path — and the Rust
 * downloader, which keys its bookkeeping on the task id, would happily run two
 * writers into one `.tmp`. The file then fails its size/sha256 check and is
 * deleted, for both artifacts.
 */
const inFlightFiles = new Map<string, Promise<void>>()

/** Own transfer, then at most two retries for files another download dropped. */
const MAX_DOWNLOAD_PASSES = 3

const requestKey = (id: string) => `atomic_diffusion_request_v1:${id}`
const installedKey = (id: string) => `atomic_diffusion_installed_v1:${id}`

/** Installation receipts retain the source contract after conf changes. Files still determine presence. */
export function installedDiffusionRequest(
  id: string
): ReturnType<typeof readDiffusionDownloadRequest> {
  try {
    const value = JSON.parse(localStorage.getItem(installedKey(id)) ?? 'null')
    if (value?.version !== 1) return undefined
    const family = sanitizeDiffusionFamily(value.family)
    if (
      family &&
      typeof value.quantId === 'string' &&
      artifactId(family.id, value.quantId) === id &&
      findQuant(family, value.quantId)
    )
      return {
        family,
        quantId: value.quantId,
        ...(value.workflow ? { workflow: value.workflow } : {}),
      }
  } catch {
    /* Older installations use their existing catalog contract. */
  }
  return undefined
}

function installedDiffusionRequests() {
  const saved: Array<
    NonNullable<ReturnType<typeof installedDiffusionRequest>>
  > = []
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (key?.startsWith('atomic_diffusion_installed_v1:')) {
      const value = installedDiffusionRequest(
        key.slice('atomic_diffusion_installed_v1:'.length)
      )
      if (value) saved.push(value)
    }
  }
  return saved
}

/** A saved request survives changes to the current catalog and workflow. */
export function readDiffusionDownloadRequest(taskId: string):
  | {
      family: DiffusionCatalogFamily
      quantId: string
      workflow?: ImageWorkflowId
    }
  | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(requestKey(taskId)) ?? 'null')
    if (value?.version !== 1) return undefined
    const family = sanitizeDiffusionFamily(value.family)
    if (
      !family ||
      !findQuant(family, value.quantId) ||
      diffusionDownloadTaskId(artifactId(family.id, value.quantId)) !== taskId
    )
      return undefined
    return {
      family,
      quantId: value.quantId,
      ...(value.workflow ? { workflow: value.workflow } : {}),
    }
  } catch {
    return undefined
  }
}

/**
 * Download whatever an artifact is still missing. The download panel shows
 * the transfer under `diffusionDownloadTaskId(artifactId)`. Resolves to the
 * plan that was executed (every entry present when it returns).
 *
 * A file another artifact is already fetching is left to that transfer and
 * waited for; if that transfer fails or is cancelled, the next pass fetches
 * the file here (resuming the other one's partial).
 */
export async function downloadArtifact(
  family: DiffusionCatalogFamily,
  quantId: string,
  opts: DownloadArtifactOptions = {}
): Promise<DiffusionArtifactPlan> {
  const diffusion = getServiceHub().diffusion()
  const taskId = diffusionDownloadTaskId(artifactId(family.id, quantId))
  allowDownloadRecovery(taskId)
  const { modelsRoot } = await getDiffusionPaths()
  const proxy = downloadProxyConfig()
  let started = false
  let fetchedBytes = 0

  try {
    started = true
    const requestId = `request:${taskId}`
    // `resume` keeps the bytes already on disk; it does not require an earlier
    // request. Every caller passes it — the model picker's Download as well —
    // so a first download, or one interrupted before plans were recorded,
    // has none and plans afresh here. That is safe for the partial files: the
    // downloader reuses a partial only when its recorded identity matches the
    // planned file, and restarts it otherwise.
    const saved = opts.resume ? readDiffusionDownloadRequest(taskId) : undefined
    let prepared = saved
      ? readAtomicDownloadPlan<TransferItem>(requestId)
      : undefined
    if (saved) {
      family = saved.family
      quantId = saved.quantId
      opts = { ...opts, workflow: saved.workflow }
    }
    if (!prepared) {
      const initial = planArtifactDownload(family, quantId, [], modelsRoot, {
        workflow: opts.workflow,
      })
      started = true
      prepared = await prepareTransferFiles(
        initial.entries
          .filter((entry) => entry.required)
          .map((entry) => ({
            url: entry.url,
            save_path: entry.savePath,
            size: entry.bytes,
            ...(entry.sha256 ? { sha256: entry.sha256 } : {}),
            model_id: taskId,
            purpose: entry.kind,
          })),
        taskId,
        opts.hfToken
      )
      saveAtomicDownloadPlan(requestId, prepared)
      localStorage.setItem(
        requestKey(taskId),
        JSON.stringify({ version: 1, family, quantId, workflow: opts.workflow })
      )
    }
    const recordInstallation = () =>
      localStorage.setItem(
        installedKey(artifactId(family.id, quantId)),
        JSON.stringify({ version: 1, family, quantId, workflow: opts.workflow })
      )
    for (let pass = 0; ; pass += 1) {
      const files = await diffusion.listModelFiles()
      if (isDownloadRecoveryDismissed(taskId)) throw new Error('Download cancelled')
      const plan = planArtifactDownload(family, quantId, files, modelsRoot, {
        workflow: opts.workflow,
      })
      const missing = plan.entries.filter(
        // An explicit download verifies complete files as well. Size alone
        // cannot prove that an older file belongs to this immutable plan.
        (entry) => entry.required && (pass === 0 || !entry.present)
      )
      if (missing.length === 0) {
        recordInstallation()
        // A paused row brought back after a relaunch may wait on files that
        // are all on disk by now: nothing transfers, so close it the way a
        // finished transfer does instead of leaving it waiting.
        if (started || taskId in useDownloadStore.getState().downloads)
          emitTransferSuccess(taskId, 'Model', fetchedBytes)
        return plan
      }
      if (pass >= MAX_DOWNLOAD_PASSES) {
        throw new Error(
          `Files still missing after download: ${missing
            .map((entry) => entry.relativePath)
            .join(', ')}`
        )
      }
      started = true

      const own = missing.filter((entry) => !inFlightFiles.has(entry.savePath))
      const foreign = new Set(
        missing.flatMap((entry) => inFlightFiles.get(entry.savePath) ?? [])
      )

      if (own.length > 0) {
        const ownBytes = own.reduce((sum, entry) => sum + entry.bytes, 0)
        const items: TransferItem[] = own.map((entry) => ({
          ...prepared!.files.find((file) => file.save_path === entry.savePath)!,
          ...(proxy ? { proxy } : {}),
          ...(entry.sha256 ? { sha256: entry.sha256 } : {}),
          size: entry.bytes,
          model_id: taskId,
        }))
        emitTransferProgress(taskId, 'Model', 0, ownBytes)
        const transfer = transferFiles(items, taskId, {
          resume: opts.resume ?? false,
          ...(opts.hfToken ? { hfToken: opts.hfToken } : {}),
          onProgress: (transferred, total) => {
            opts.onProgress?.({ transferred, total })
            emitTransferProgress(taskId, 'Model', transferred, total)
          },
        })
        for (const entry of own) inFlightFiles.set(entry.savePath, transfer)
        try {
          await transfer
        } finally {
          for (const entry of own) {
            if (inFlightFiles.get(entry.savePath) === transfer) {
              inFlightFiles.delete(entry.savePath)
            }
          }
        }
        fetchedBytes += ownBytes
      }

      if (foreign.size === 0) {
        recordInstallation()
        emitTransferSuccess(taskId, 'Model', fetchedBytes)
        return {
          ...plan,
          entries: plan.entries.map((entry) => ({
            ...entry,
            present: entry.present || entry.required,
          })),
          missingBytes: 0,
        }
      }
      // Whether the other download made it is read off the disk by the next
      // pass, not off its promise: a paused or failed one leaves the file to us.
      await Promise.allSettled(foreign)
    }
  } catch (error) {
    if (started) {
      if (isTransferValidationError(error)) {
        emitTransferValidationFailed(taskId, error)
      } else {
        emitTransferError(taskId, 'Model', error)
      }
    }
    throw error
  }
}

export async function cancelArtifactDownload(artifact: string): Promise<void> {
  await cancelCheckpointDownload(diffusionDownloadTaskId(artifact))
}

export async function cancelCheckpointDownload(taskId: string, name = taskId) {
  dismissDownloadRecovery(taskId)
  const paused = prepareDownloadCancellation(taskId, name)
  if (!paused) await cancelTransfer(taskId)
}
