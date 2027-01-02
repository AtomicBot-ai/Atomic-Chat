/**
 * Models Service Types
 */

import {
  SessionInfo,
  modelInfo,
  ThreadMessage,
  UnloadResult,
  type ModelLoadOptions,
} from '@janhq/core'
import { Model as CoreModel } from '@janhq/core'
import type { FoundryLocalHubModel } from '@/services/foundry-local/types'
import type { LiteRtLmHubModel } from '@/services/litert-lm/types'
import type { GeniexHubModel } from '@/services/geniex/types'

// Types for model catalog
export interface ModelQuant {
  model_id: string
  path: string
  file_size: string
  /** GGUF bytes across all shards, excluding verified tensors read on demand. */
  residentWeightBytes?: number
  /** Verified on-demand GGUF tensor bytes across all shards. */
  lazyTensorBytes?: number
}

export interface MMProjModel {
  model_id: string
  path: string
  file_size: string
}

export interface SafetensorsFile {
  model_id: string
  path: string
  file_size: string
  sha256?: string
}

export interface CatalogModel {
  public_files?: Array<{ path: string; size: number; sha256: string }>
  displayName?: string
  revision?: string
  model_name: string
  description: string
  library_name?: string
  developer?: string
  downloads: number
  likes?: number
  num_quants?: number
  preferredQuantId?: string
  /** Set only on the Atomic Engine projection of a pinned catalog variant. */
  atomicRuntime?: 'maya-ds4' | 'nemochonk' | 'muse-glimmer'
  quants?: ModelQuant[]
  mmproj_models?: MMProjModel[]
  num_mmproj?: number
  safetensors_files?: SafetensorsFile[]
  num_safetensors?: number
  created_at?: string
  last_modified?: string
  readme?: string
  tools?: boolean
  is_mlx?: boolean
  /**
   * A safetensors checkpoint for the managed engines (TensorRT-LLM, vLLM), listed under their Hub
   * formats (changes `add-tensorrt-llm-model-hub`, `add-vllm-runtime`): whether it runs is each
   * engine's verdict, never this flag.
   */
  is_managed?: boolean
  /** What the Hub knows of a managed entry before the engines' verdicts. */
  managed?: ManagedCatalogFields
  /**
   * A Foundry Local model (change `add-foundry-local`), listed under the "Foundry Local" format from
   * conf's curated list or Microsoft's catalog; never a Hugging Face repository.
   */
  is_foundry_local?: boolean
  foundry_local?: FoundryLocalHubModel
  /**
   * A LiteRT-LM model (change `add-litert-lm-runtime`), listed under the "LiteRT-LM" format from
   * conf's curated list or the `litert-lm` repositories of its Hugging Face organisations.
   */
  is_litert_lm?: boolean
  litert_lm?: LiteRtLmHubModel
  /**
   * A GenieX model (change `add-geniex-runtime`), listed under the "GenieX" format from conf's
   * curated list (a GGUF file or a Qualcomm AI Hub bundle) or a GGUF repository on Hugging Face.
   */
  fastflowlm?: import('@atomic-chat/core/contracts').FastFlowLmDefinition
  is_fastflowlm?: boolean
  strata?: import('@atomic-chat/core/contracts').StrataModelDescriptor
  strataVariants?: import('@atomic-chat/core/contracts').StrataModelDescriptor[]
  splashProfiles?: import('@atomic-chat/core/contracts').SplashCatalogProfile[]
  splashBindings?: import('@atomic-chat/core/contracts').SplashBinding[]
  splashLibrary?: { name: string }
  splashCandidate?: import('@atomic-chat/core/contracts').SplashFamily
  is_geniex?: boolean
  geniex?: GeniexHubModel
}

export interface ManagedCatalogFields {
  /** One of a descriptor's curated checkpoints. */
  curated?: boolean
  /** The engine whose descriptor curates it, when `curated`. */
  curatedBy?: string
  /** The revision to read and download at: the descriptor's pin; absent means `main`. */
  revision?: string
  /** `config.architectures` from Hugging Face's listing (`expand[]=config`). */
  architectures?: string[]
  /** Parameter counts by safetensors dtype from the listing (`expand[]=safetensors`). */
  parameters?: Record<string, number>
}

export type ModelCatalog = CatalogModel[]

/**
 * Why `pullModelWithMetadata` did not start a download. Returned, not thrown:
 * most callers fire-and-forget the pull, and a refusal is not a failure to
 * report — the choke point has already told the user and cleared the
 * pre-download state it set.
 */
export type DownloadRefusal =
  | {
      kind: 'disk_full'
      /** Bytes the drive would need free: what is left to write plus the downloader's headroom. */
      needed: number
      /** Bytes the drive has free. */
      available: number
      /** The drive, as the shell names it (`D:\`, a mount point), when known. */
      volume?: string
    }
  | {
      /** The drive's file system cannot store a file this large (FAT32: under 4 GiB). */
      kind: 'fs_file_limit'
      /** Size of the largest file of the download. */
      fileBytes: number
      fsName: string
      volume?: string
    }

/**
 * What a caller of `pullModelWithMetadata` already knows: the llama.cpp
 * provider that imports and lists the model (the platform's default when
 * absent) and the files' expected hashes and sizes, which the downloader then
 * verifies. A Bonsai file downloads under `atomic-prism`, with the hashes and
 * sizes of the core's Bonsai families.
 */
export interface PullModelOptions {
  provider?: string
  modelSha256?: string
  modelSize?: number
  mmprojSha256?: string
  mmprojSize?: number
}

/** Hugging Face's own orders for a listing (`sort=` on `/api/models`). */
export type HuggingFaceFeedSort =
  | 'trending'
  | 'downloads'
  | 'likes'
  | 'lastModified'

/**
 * `safetensors` lists every safetensors repository with its architectures and parameters by dtype,
 * for the managed engines' formats (change `add-tensorrt-llm-model-hub`, design D4); whether one
 * runs is each engine's verdict.
 */
export type HuggingFaceFeedFormat = 'gguf' | 'mlx' | 'safetensors'

export type HuggingFaceFeedParams = {
  format: HuggingFaceFeedFormat
  sort: HuggingFaceFeedSort
  /** Optional Hugging Face full-text search, paginated with the same cursor. */
  search?: string
  /** Opaque cursor from the previous page's `nextCursor`. */
  cursor?: string | null
  limit?: number
  hfToken?: string
}

export type HuggingFaceFeedPage = {
  models: CatalogModel[]
  nextCursor: string | null
}

// HuggingFace repository information
export interface HuggingFaceRepo {
  id: string
  modelId: string
  sha: string
  downloads: number
  likes: number
  library_name?: string
  tags: string[]
  pipeline_tag?: string
  createdAt: string
  last_modified: string
  private: boolean
  disabled: boolean
  gated: boolean | string
  author: string
  cardData?: {
    license?: string
    language?: string[]
    datasets?: string[]
    metrics?: string[]
  }
  siblings?: Array<{
    rfilename: string
    size?: number
    blobId?: string
    lfs?: {
      sha256: string
      size: number
      pointerSize: number
    }
  }>
  readme?: string
}

export interface GgufMetadata {
  version: number
  tensor_count: number
  metadata: Record<string, string>
}

export interface ModelValidationResult {
  isValid: boolean
  error?: string
  metadata?: GgufMetadata
}

export type PreflightReason =
  | 'AUTH_REQUIRED'
  | 'LICENSE_NOT_ACCEPTED'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'NETWORK'
  | 'UNKNOWN'

/**
 * What a delete freed, from an engine that deletes through the core and has it measured there
 * (TensorRT-LLM: the model folder and every engine cache of it, core task 2.24).
 */
export interface ModelDeletionReport {
  freedBytes: number
}

export interface ModelsService {
  getModel(modelId: string): Promise<modelInfo | undefined>
  fetchModels(): Promise<modelInfo[]>
  fetchModelCatalog(): Promise<ModelCatalog>
  fetchHuggingFaceRepo(
    repoId: string,
    hfToken?: string,
    revision?: string,
    signal?: AbortSignal
  ): Promise<HuggingFaceRepo | null>
  /**
   * Long-tail fallback: query HF for the top-N candidates matching a free
   * text term, scored via the same heuristic used by `fetchHuggingFaceRepo`.
   * Returns lightweight `CatalogModel`-shaped entries (no per-repo detail
   * fetch) so the Hub UI can render a "From Hugging Face" section without
   * paying the cost of N follow-up requests. Callers should drill into
   * `fetchHuggingFaceRepo` only when the user actually picks a result.
   */
  searchHuggingFaceCandidates(
    query: string,
    hfToken?: string,
    limit?: number,
    format?: HuggingFaceFeedFormat
  ): Promise<CatalogModel[]>
  /**
   * One page of Hugging Face's own listing of a format, in one of its sort
   * orders — the Hub's long tail under the curated picks. Entries are
   * lightweight (no quants: the list endpoint carries no file sizes); the
   * page's `nextCursor` feeds the next call, `null` when the listing ends.
   */
  listHuggingFaceFeed(
    params: HuggingFaceFeedParams
  ): Promise<HuggingFaceFeedPage>
  convertHfRepoToCatalogModel(repo: HuggingFaceRepo): CatalogModel
  updateModel(modelId: string, model: Partial<CoreModel>): Promise<void>
  pullModel(
    id: string,
    modelPath: string,
    modelSha256?: string,
    modelSize?: number,
    mmprojPath?: string,
    mmprojSha256?: string,
    mmprojSize?: number,
    resume?: boolean,
    provider?: string
  ): Promise<void>
  pullModelWithMetadata(
    id: string,
    modelPath: string,
    mmprojPath?: string,
    hfToken?: string,
    skipVerification?: boolean,
    resume?: boolean,
    options?: PullModelOptions
  ): Promise<DownloadRefusal | undefined>
  abortDownload(id: string): Promise<void>
  /** Resolves with what the delete freed when the engine measures it (TensorRT-LLM does). */
  deleteModel(id: string, provider?: string): Promise<ModelDeletionReport | void>
  getActiveModels(provider?: string): Promise<string[]>
  stopModel(model: string, provider?: string): Promise<UnloadResult | undefined>
  stopAllModels(): Promise<void>
  /**
   * Unload every locally loaded model except `(providerName, modelId)`.
   * Lets a switch drop stray copies of a model living in another engine
   * without touching the one that is currently serving requests.
   */
  stopAllModelsExcept(modelId: string, providerName: string): Promise<void>
  startModel(
    provider: ProviderObject,
    model: string,
    bypassAutoUnload?: boolean,
    options?: ModelLoadOptions
  ): Promise<SessionInfo | undefined>
  /**
   * Stop a load of `model` on `provider` that has not finished (ATO-530).
   * Resolves `true` when the engine had one to stop; that load then rejects
   * with `MODEL_LOAD_CANCELLED_CODE`.
   */
  cancelModelLoad(provider: string, model: string): Promise<boolean>
  isToolSupported(modelId: string): Promise<boolean>
  checkMmprojExistsAndUpdateOffloadMMprojSetting(
    modelId: string,
    updateProvider?: (
      providerName: string,
      data: Partial<ModelProvider>
    ) => void,
    getProviderByName?: (providerName: string) => ModelProvider | undefined
  ): Promise<{ exists: boolean; settingsUpdated: boolean }>
  checkMmprojExists(modelId: string): Promise<boolean>
  isModelSupported(
    modelPath: string,
    ctxSize?: number
  ): Promise<'RED' | 'YELLOW' | 'GREEN' | 'GREY'>
  validateGgufFile(filePath: string): Promise<ModelValidationResult>
  getTokensCount(modelId: string, messages: ThreadMessage[]): Promise<number>
}
