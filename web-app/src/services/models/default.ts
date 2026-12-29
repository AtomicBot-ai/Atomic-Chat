import type { AtomicTransferItem } from '@janhq/core'
import { useHardware } from '@/hooks/useHardware'
import { activeSparkProfile } from '@/lib/active-spark'
import { sparkProfiles } from '@/lib/rtx-spark-profiles'
import { sparkMemory } from '@/lib/rtx-spark'
import { sparkDownload, verifySparkPlan } from '@/lib/rtx-spark-download'
import { allowDownloadRecovery } from '@/lib/downloadRecovery'
import { hfRepoToCatalogModel } from './hf-catalog'
import {
  atomicHfSource,
  prepareAtomicDownload,
  readAtomicDownloadPlan,
  saveAtomicDownloadPlan,
  atomicModelMetadataFetch,
} from '@janhq/core'
/**
 * Default Models Service - Web implementation
 */

import { managedEngines } from '@/lib/managed-engines'
import {
  CTX_LEN_USER_SET_KEY,
  mirrorPlannedWindow,
  sendsCtxSize,
} from '@/lib/planned-context-window'
import { measureContext } from '@/lib/core-context'
import { readModelCtxLen, setModelContextLength } from '@/lib/context-size'
import { useModelProvider } from '@/hooks/useModelProvider'
import { LOCAL_LLAMACPP_PROVIDER } from '@/lib/utils'
import {
  AIEngine,
  EngineManager,
  MODEL_LOAD_CANCELLED_CODE,
  SessionInfo,
  SettingComponentProps,
  modelInfo,
  ThreadMessage,
  ContentType,
  events,
  DownloadEvent,
  UnloadResult,
  type ModelLoadOptions,
} from '@janhq/core'
import { Model as CoreModel } from '@janhq/core'
import type {
  DownloadRefusal,
  PullModelOptions,
  ModelsService,
  ModelCatalog,
  HuggingFaceRepo,
  HuggingFaceFeedPage,
  HuggingFaceFeedParams,
  HuggingFaceFeedSort,
  HuggingFaceFeedFormat,
  CatalogModel,
  ModelDeletionReport,
  ModelValidationResult,
} from './types'
import { fetch as fetchTauri } from '@tauri-apps/plugin-http'
import { invoke } from '@tauri-apps/api/core'
import type { CompatibilityVerdict } from '@/services/model-setup/types'
import { getCatalogOrFallback } from '@/services/model-catalog-registry'
import { dismissResult, recordFailure, type RetryTarget } from '@/hooks/useDownloadResults'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import {
  isHfUrl,
  markDownloadStart,
  normalizeModelId,
  quantFromModelId,
  sizeBucket,
  urlHost,
} from '@/lib/telemetry'
import { queuedCapture } from '@/lib/telemetry-queue'
import {
  preflightDownloadDiskSpace,
  showDownloadRefusalToast,
} from './downloadPreflight'
import { makeRoomForChatModel } from './gpuRoom'

// Platform-active llama.cpp provider id. Windows registers only the
// upstream extension ('llamacpp-upstream') after the 2026-05-22 ADR;
// macOS / Linux register the turboquant fork ('llamacpp'). Resolving
// this through LOCAL_LLAMACPP_PROVIDER keeps `getEngine()` calls
// platform-agnostic — without it, Windows `pullModel` / `validateGgufFile`
// silently no-op because the EngineManager has no 'llamacpp' entry.
const defaultProvider = LOCAL_LLAMACPP_PROVIDER
const HUGGING_FACE_SEARCH_LIMIT = 10
const HUGGING_FACE_FEED_LIMIT = 50

/** `sort=` values Hugging Face's `/api/models` understands. */
const HUGGING_FACE_FEED_SORT: Record<HuggingFaceFeedSort, string> = {
  trending: 'trendingScore',
  downloads: 'downloads',
  likes: 'likes',
  lastModified: 'lastModified',
}

/**
 * The `cursor` of the `rel="next"` link, or `null` when the listing ends.
 * Hugging Face paginates `/api/models` with a `Link` header only.
 */
export function parseHuggingFaceNextCursor(
  linkHeader: string | null | undefined
): string | null {
  if (!linkHeader) return null
  for (const part of linkHeader.split(',')) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="?next"?/)
    if (!match) continue
    try {
      return new URL(match[1]).searchParams.get('cursor')
    } catch {
      return null
    }
  }
  return null
}

const isTauriRuntime = (): boolean => {
  try {
    return typeof IS_TAURI !== 'undefined' && Boolean(IS_TAURI)
  } catch {
    return false
  }
}
// Engines whose loaded models count as the app's active local models: what
// `getActiveModels()` reports and what `stopAllModels()` / `stopAllModelsExcept()`
// unload. An engine missing here is invisible to the provider page's Stop, which
// then shows its model stopped while it keeps running (task 3.14, F-9).
// The managed engines (`lib/managed-engines.ts`: vLLM, SGLang, TensorRT-LLM), Foundry Local
// (change add-foundry-local), LiteRT-LM (change add-litert-lm-runtime) and GenieX (change
// add-geniex-runtime) are local too.
const localProviders = (): string[] => [
  'llamacpp',
  'llamacpp-upstream',
  'atomic-prism',
  'mlx',
  'foundry-local',
  'litert-lm',
  'geniex',
  'fastflowlm',
  'strata',
  'atomic-engine',
  ...managedEngines().map((engine) => engine.id),
]
type LocalProviderName = string

/** What `expand[]=config` and `expand[]=safetensors` add to a listing entry. */
type HuggingFaceManagedExpansion = {
  config?: { architectures?: unknown }
  safetensors?: { parameters?: unknown }
}

type HuggingFaceFeedEntry = Pick<
  HuggingFaceRepo,
  'downloads' | 'likes' | 'tags'
> &
  HuggingFaceManagedExpansion & {
    id?: string
    modelId?: string
    createdAt?: string
    lastModified?: string
    trendingScore?: number
  }

type HuggingFaceRepoSearchResult = Pick<
  HuggingFaceRepo,
  'downloads' | 'likes' | 'tags'
> &
  HuggingFaceManagedExpansion & {
    id?: string
    modelId?: string
  }

/**
 * Asking for any `expand[]` makes Hugging Face answer with only the fields named, so the ones the
 * Hub already reads are named too.
 */
const MANAGED_LISTING_EXPAND = [
  'config',
  'safetensors',
  'downloads',
  'likes',
  'tags',
  'createdAt',
  'lastModified',
] as const

/** `filter=` and `expand[]` of a listing or search of one format, after `leading` params. */
function huggingFaceFormatParams(
  format: HuggingFaceFeedFormat,
  leading: Record<string, string>,
  trailing: Record<string, string> = {}
): URLSearchParams {
  const params = new URLSearchParams({
    ...leading,
    filter: format,
    ...trailing,
  })
  if (format === 'safetensors') {
    for (const field of MANAGED_LISTING_EXPAND) params.append('expand[]', field)
  }
  return params
}

/** A listing entry's architectures and parameters by dtype; anything malformed reads as absent. */
function managedListingFields(
  repo: HuggingFaceManagedExpansion
): Pick<CatalogModel, 'is_managed' | 'managed'> {
  const architectures = repo.config?.architectures
  const parameters = repo.safetensors?.parameters
  return {
    is_managed: true,
    managed: {
      architectures:
        Array.isArray(architectures) &&
        architectures.every((name) => typeof name === 'string')
          ? (architectures as string[])
          : undefined,
      parameters:
        parameters &&
        typeof parameters === 'object' &&
        Object.values(parameters).every((count) => typeof count === 'number')
          ? (parameters as Record<string, number>)
          : undefined,
    },
  }
}

const normalizeHuggingFaceSearchValue = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, '')

const hasGgufFiles = (
  repo: Pick<HuggingFaceRepo, 'siblings'> | null | undefined
) =>
  repo?.siblings?.some((file) =>
    file.rfilename.toLowerCase().endsWith('.gguf')
  ) ?? false

const isLikelyGgufRepo = (repo: HuggingFaceRepoSearchResult) => {
  const repoId = getHuggingFaceRepoId(repo).toLowerCase()
  return (
    repoId.includes('gguf') ||
    repo.tags?.some((tag) => tag.toLowerCase().includes('gguf')) === true
  )
}

const getHuggingFaceRepoId = (
  repo: Pick<HuggingFaceRepoSearchResult, 'id' | 'modelId'>
) => repo.modelId ?? repo.id ?? ''

const scoreHuggingFaceRepoMatch = (
  query: string,
  repo: HuggingFaceRepoSearchResult
) => {
  const repoId = getHuggingFaceRepoId(repo)
  const repoTail = repoId.split('/').pop() ?? repoId
  const normalizedQuery = normalizeHuggingFaceSearchValue(query)
  const normalizedRepoId = normalizeHuggingFaceSearchValue(repoId)
  const normalizedRepoTail = normalizeHuggingFaceSearchValue(repoTail)

  let score = 0

  if (!normalizedQuery || !normalizedRepoId) {
    return score
  }

  if (normalizedRepoId === normalizedQuery) score += 300
  if (normalizedRepoTail === normalizedQuery) score += 240
  if (normalizedRepoTail.startsWith(normalizedQuery)) score += 120
  if (normalizedRepoId.includes(normalizedQuery)) score += 80

  if (repo.tags?.some((tag) => tag.toLowerCase() === 'gguf')) score += 30
  if (normalizedRepoId.includes('gguf')) score += 20

  score += Math.min(repo.downloads ?? 0, 100_000) / 1000
  score += Math.min(repo.likes ?? 0, 10_000) / 1000

  return score
}

export class DefaultModelsService implements ModelsService {
  private preparingModels = new Map<string, AbortController>()
  private readonly atomicStarts = new Set<{ model: string; cancelled: boolean }>()

  private getEngine(provider: string = defaultProvider) {
    return EngineManager.instance().get(provider) as AIEngine | undefined
  }

  private async getLocalActiveModelsByProvider(): Promise<
    { provider: LocalProviderName; models: string[] }[]
  > {
    const results = await Promise.all(
      localProviders().map(async (provider) => ({
        provider,
        models: (await this.getEngine(provider)?.getLoadedModels()) ?? [],
      }))
    )

    return results.filter(
      ({ models }) => Array.isArray(models) && models.length > 0
    )
  }

  private getHuggingFaceHeaders(hfToken?: string): HeadersInit | undefined {
    return hfToken
      ? {
          Authorization: `Bearer ${hfToken}`,
        }
      : undefined
  }

  private async fetchExactHuggingFaceRepo(
    cleanRepoId: string,
    hfToken?: string,
    revision?: string,
    signal?: AbortSignal
  ): Promise<HuggingFaceRepo | null> {
    const ref = revision ?? 'main'
    const response = await atomicModelMetadataFetch()(
      `https://huggingface.co/api/models/${cleanRepoId}/revision/${encodeURIComponent(ref)}?blobs=true&files_metadata=true`,
      {
        headers: this.getHuggingFaceHeaders(hfToken),
        ...(signal ? { signal } : {}),
      }
    )

    if (!response.ok) {
      if (response.status === 404) {
        return null
      }

      throw new Error(
        `Failed to fetch HuggingFace repository: ${response.status} ${response.statusText}`
      )
    }

    const data = (await response.json()) as HuggingFaceRepo
    if (
      !/^[0-9a-f]{40}$/.test(data.sha) ||
      (/^[0-9a-f]{40}$/.test(ref) && data.sha !== ref)
    )
      throw new Error(
        `Hugging Face did not confirm commit ${cleanRepoId}@${ref}`
      )
    return data
  }

  private async searchHuggingFaceRepo(
    query: string,
    hfToken?: string
  ): Promise<HuggingFaceRepo | null> {
    const ggufQuery = /\bgguf\b/i.test(query) ? query : `${query} GGUF`
    const response = await fetch(
      `https://huggingface.co/api/models?search=${encodeURIComponent(ggufQuery)}&limit=${HUGGING_FACE_SEARCH_LIMIT}`,
      {
        headers: this.getHuggingFaceHeaders(hfToken),
      }
    )

    if (!response.ok) {
      throw new Error(
        `Failed to search HuggingFace repositories: ${response.status} ${response.statusText}`
      )
    }

    const results = ((await response.json()) as HuggingFaceRepoSearchResult[])
      .filter((repo) => getHuggingFaceRepoId(repo))
      .filter(isLikelyGgufRepo)
      .sort(
        (a, b) =>
          scoreHuggingFaceRepoMatch(query, b) -
          scoreHuggingFaceRepoMatch(query, a)
      )

    for (const repo of results) {
      const repoId = getHuggingFaceRepoId(repo)
      const repoDetails = await this.fetchExactHuggingFaceRepo(repoId, hfToken)

      if (hasGgufFiles(repoDetails)) {
        return repoDetails
      }
    }

    return null
  }

  async getModel(modelId: string): Promise<modelInfo | undefined> {
    return this.getEngine()?.get(modelId)
  }

  async fetchModels(): Promise<modelInfo[]> {
    return this.getEngine()?.list() ?? []
  }

  async fetchModelCatalog(): Promise<ModelCatalog> {
    // Primary source: the Atomic Chat curated catalog (`atomic-chat-model-catalog`
    // GitHub Releases) loaded via the registry abstraction so the same
    // localStorage cache + baseline fallback machinery is shared with
    // `useModelCatalogStore`. The loader never throws — on hard failure it
    // returns the bundled baseline so callers always get *something*.
    try {
      const result = await getCatalogOrFallback()
      return result.manifest.models
    } catch (error) {
      // Defensive only. `getCatalogOrFallback` already catches network /
      // schema errors and returns a baseline result.
      console.error('Unexpected fetchModelCatalog failure:', error)
      throw new Error(
        `Failed to fetch model catalog: ${error instanceof Error ? error.message : 'Unknown error'}`
      )
    }
  }

  async searchHuggingFaceCandidates(
    query: string,
    hfToken?: string,
    limit = HUGGING_FACE_SEARCH_LIMIT,
    format: HuggingFaceFeedFormat = 'gguf'
  ): Promise<CatalogModel[]> {
    const trimmed = query.trim()
    if (trimmed.length < 3) return []
    try {
      const params = huggingFaceFormatParams(
        format,
        { search: trimmed },
        { limit: String(limit) }
      )
      const response = await fetch(
        `https://huggingface.co/api/models?${params.toString()}`,
        { headers: this.getHuggingFaceHeaders(hfToken) }
      )
      if (!response.ok) {
        throw new Error(
          `Failed to search Hugging Face: ${response.status} ${response.statusText}`
        )
      }
      const raw = (await response.json()) as HuggingFaceRepoSearchResult[]
      const ranked = raw
        .filter((repo) => getHuggingFaceRepoId(repo))
        .filter((repo) =>
          format === 'gguf'
            ? isLikelyGgufRepo(repo)
            : format === 'mlx'
              ? repo.tags?.some((tag) => tag.toLowerCase() === 'mlx')
              : // Every safetensors repository: the Hub narrows it, the core decides.
                true
        )
        .sort(
          (a, b) =>
            scoreHuggingFaceRepoMatch(trimmed, b) -
            scoreHuggingFaceRepoMatch(trimmed, a)
        )
      return ranked.slice(0, limit).map((repo) => {
        const repoId = getHuggingFaceRepoId(repo)
        const developer = repoId.includes('/')
          ? repoId.split('/', 1)[0]
          : undefined
        return {
          model_name: repoId,
          developer,
          downloads: repo.downloads ?? 0,
          description: `**Tags**: ${(repo.tags ?? []).join(', ')}`,
          // No quants / mmproj here — the detail fetch happens later when
          // the user clicks through to the dedicated model page.
          num_quants: 0,
          quants: [],
          num_mmproj: 0,
          mmproj_models: [],
          num_safetensors: 0,
          safetensors_files: [],
          is_mlx: format === 'mlx',
          ...(format === 'safetensors' ? managedListingFields(repo) : {}),
          readme: `https://huggingface.co/${repoId}/resolve/main/README.md`,
        } satisfies CatalogModel
      })
    } catch (error) {
      // Rethrown, not swallowed: a caller that shows "nothing found" for a
      // request that never reached Hugging Face is lying to the user. The Hub
      // catches and shows its curated results alone; the composer's model
      // list says the search could not be made.
      console.warn('searchHuggingFaceCandidates failed:', error)
      throw error
    }
  }

  async listHuggingFaceFeed({
    format,
    sort,
    search,
    cursor,
    limit = HUGGING_FACE_FEED_LIMIT,
    hfToken,
  }: HuggingFaceFeedParams): Promise<HuggingFaceFeedPage> {
    const params = huggingFaceFormatParams(
      format,
      {},
      {
        sort: HUGGING_FACE_FEED_SORT[sort],
        direction: '-1',
        limit: String(limit),
      }
    )
    if (search?.trim()) params.set('search', search.trim())
    if (cursor) params.set('cursor', cursor)
    const url = `https://huggingface.co/api/models?${params.toString()}`
    // The next page lives in the `Link` header. Hugging Face exposes it to
    // cross-origin fetches; the Tauri HTTP plugin is the fallback for a
    // webview whose plain fetch fails, as the registries do.
    let response: Response
    try {
      response = await fetch(url, {
        headers: this.getHuggingFaceHeaders(hfToken),
      })
    } catch (primaryError) {
      if (!isTauriRuntime()) throw primaryError
      response = await (fetchTauri as typeof fetch)(url, {
        headers: this.getHuggingFaceHeaders(hfToken),
      })
    }
    if (!response.ok) {
      throw new Error(
        `Failed to list Hugging Face models: ${response.status} ${response.statusText}`
      )
    }
    const raw = (await response.json()) as HuggingFaceFeedEntry[]
    const models = raw
      .filter((repo) => getHuggingFaceRepoId(repo))
      .map((repo) => {
        const repoId = getHuggingFaceRepoId(repo)
        const developer = repoId.includes('/')
          ? repoId.split('/', 1)[0]
          : undefined
        const tags = repo.tags ?? []
        return {
          model_name: repoId,
          developer,
          downloads: repo.downloads ?? 0,
          likes: repo.likes ?? 0,
          description: `**Tags**: ${tags.join(', ')}`,
          // No quants / mmproj here — the list endpoint carries no file sizes;
          // the row's detail fetch fills them in once it is on screen.
          num_quants: 0,
          quants: [],
          num_mmproj: 0,
          mmproj_models: [],
          num_safetensors: 0,
          safetensors_files: [],
          is_mlx:
            format === 'mlx' ||
            (format === 'gguf' && tags.some((t) => t.toLowerCase() === 'mlx')),
          ...(format === 'safetensors' ? managedListingFields(repo) : {}),
          created_at: repo.createdAt,
          last_modified: repo.lastModified,
          readme: `https://huggingface.co/${repoId}/resolve/main/README.md`,
        } satisfies CatalogModel
      })
    return {
      models,
      nextCursor: parseHuggingFaceNextCursor(response.headers.get('link')),
    }
  }

  async fetchHuggingFaceRepo(
    repoId: string,
    hfToken?: string,
    revision?: string,
    signal?: AbortSignal
  ): Promise<HuggingFaceRepo | null> {
    try {
      // Clean the repo ID to handle various input formats
      const cleanRepoId = repoId
        .replace(/^https?:\/\/huggingface\.co\//, '')
        .replace(/^huggingface\.co\//, '')
        .replace(/\/$/, '') // Remove trailing slash
        .trim()

      if (!cleanRepoId) {
        return null
      }

      if (cleanRepoId.includes('/')) {
        return await this.fetchExactHuggingFaceRepo(
          cleanRepoId,
          hfToken,
          revision,
          signal
        )
      }

      return await this.searchHuggingFaceRepo(cleanRepoId, hfToken)
    } catch (error) {
      console.error('Error fetching HuggingFace repository:', error)
      return null
    }
  }

  convertHfRepoToCatalogModel(repo: HuggingFaceRepo): CatalogModel {
    return hfRepoToCatalogModel(repo)
  }

  async updateModel(modelId: string, model: Partial<CoreModel>): Promise<void> {
    if (model.settings) {
      this.getEngine()?.updateSettings(
        model.settings as SettingComponentProps[]
      )
    }
    // Note: Model name/ID updates are handled at the provider level in the frontend
    // The engine doesn't have an update method for model metadata
    console.log('Model update request processed for modelId:', modelId)
  }

  async pullModel(
    id: string,
    modelPath: string,
    modelSha256?: string,
    modelSize?: number,
    mmprojPath?: string,
    mmprojSha256?: string,
    mmprojSize?: number,
    resume: boolean = false,
    provider?: string,
    rtxSpark?: { recipe: string; files: AtomicTransferItem[] }
  ): Promise<void> {
    return this.getEngine(provider)?.import(id, {
      ...(rtxSpark ? { rtxSpark } : {}),
      modelPath,
      mmprojPath,
      modelSha256,
      modelSize,
      mmprojSha256,
      mmprojSize,
      resume,
    })
  }

  async pullModelWithMetadata(
    id: string,
    modelPath: string,
    mmprojPath?: string,
    hfToken?: string,
    skipVerification: boolean = true,
    resume: boolean = false,
    options: PullModelOptions = {}
  ): Promise<DownloadRefusal | undefined> {
    allowDownloadRecovery(id)
    dismissResult(id)
    const retry: RetryTarget = {
      kind: 'model', path: modelPath, projector: mmprojPath,
      origin: useDownloadStore.getState().downloadOriginByModelId[id],
      options, skipVerification, resume,
    }
    const controller = new AbortController()
    this.preparingModels.set(id, controller)
    try {
      let { modelSha256, modelSize, mmprojSha256, mmprojSize } = options
      const requestId = `request:${options.provider ?? defaultProvider}/${id}`
      let prepared:
        | Awaited<ReturnType<typeof prepareAtomicDownload>>
        | undefined
      const savedRequest = resume
        ? readAtomicDownloadPlan(requestId)
        : undefined

      const resumeSpark = savedRequest?.files.some(
        (file) => file.purpose === 'draft'
      )
      const spark =
        (!resume || resumeSpark) && sparkProfiles.some((p) => p.id === id)
          ? sparkDownload(
              sparkMemory(useHardware.getState().hardwareData),
              options.provider ?? defaultProvider,
              id,
              modelPath,
              mmprojPath
            )
          : undefined
      if (resumeSpark && !spark)
        throw new Error(
          'Cannot resume this RTX Spark profile. Start a new download.'
        )
      const source = atomicHfSource(modelPath)
      if (
        resume &&
        source &&
        !savedRequest &&
        !/^[0-9a-f]{40}$/.test(source.revision)
      ) {
        throw new Error(
          'This download has no recorded model commit. Start a new download; partial files were kept.'
        )
      }
      if (source) {
        // File URLs and expected metadata are taken from one commit before space checks or imports.
        const plan =
          savedRequest ??
          (await prepareAtomicDownload<AtomicTransferItem>(
            spark?.files ?? [
              {
                url: modelPath,
                save_path: 'model.gguf',
                purpose: 'weights',
                ...(modelSize !== undefined ? { size: modelSize } : {}),
                ...(modelSha256 ? { sha256: modelSha256 } : {}),
              },
              ...(mmprojPath
                ? [
                    {
                      url: mmprojPath,
                      save_path: 'mmproj.gguf',
                      purpose: 'projector',
                      ...(mmprojSize !== undefined ? { size: mmprojSize } : {}),
                      ...(mmprojSha256 ? { sha256: mmprojSha256 } : {}),
                    },
                  ]
                : []),
            ],
            { token: hfToken, signal: controller.signal, expandGguf: !spark }
          ).catch((error) => {
            if (controller.signal.aborted) throw new Error('Download cancelled')
            throw error
          }))
        if (spark) verifySparkPlan(spark, plan.files)
        prepared = plan
        const model = plan.files[0]!
        modelPath = model.url
        modelSize = model.size ?? undefined
        modelSha256 = model.sha256 ?? undefined
        const projector = plan.files.find(
          (file) => file.purpose === 'projector'
        )
        if (projector) {
          mmprojPath = projector.url
          mmprojSize = projector.size ?? undefined
          mmprojSha256 = projector.sha256 ?? undefined
        }
      }

      // The final verdict must describe the bytes in this plan. Earlier Hub
      // badges may have checked rules for a moving branch before the click.
      if (!resume && source && typeof IS_TAURI !== 'undefined' && IS_TAURI) {
        const pinned = atomicHfSource(modelPath)!
        const verdict = await invoke<CompatibilityVerdict>('atomic_core_call', {
          method: 'POST',
          path: '/models/compatibility',
          body: {
            repo: pinned.repo,
            revision: pinned.revision,
            file: pinned.path,
            provider: options.provider ?? defaultProvider,
            inspect_remote: true,
          },
        })
        if (
          verdict &&
          ['unsupported', 'legacy_artifact'].includes(verdict.outcome)
        )
          throw new Error(verdict.reason)
      }

      // Will it fit? Asked here, before anything is recorded or started, so a
      // model that cannot fit is declined with the list still on screen instead
      // of surfacing as a failed download a moment after the row said
      // "Downloading". Every entry point sets `localDownloadingModels` (and the
      // Hub its origin) before calling; on a refusal that is undone here, since
      // most of them do not await the pull. The destination's volume is asked
      // for its free space and its file system (FAT32 holds no file of 4 GiB or
      // more). A resume counts what is already downloaded, when the progress
      // is known here; otherwise it is left to the Rust check.
      {
        const weights = prepared
          ? prepared.files.filter(
              (file) => file.purpose === 'weights' || file.purpose === 'draft'
            )
          : []
        const refusal = await preflightDownloadDiskSpace({
          modelPath,
          mmprojPath,
          modelSize: prepared
            ? weights.reduce((sum, file) => sum + file.size!, 0)
            : modelSize,
          mmprojSize,
          ...(prepared
            ? {
                largestFileBytes: Math.max(
                  0,
                  ...prepared.files.map((file) => file.size ?? 0)
                ),
              }
            : {}),
          resume,
          partialBytes: resume
            ? useDownloadStore.getState().downloads[id]?.current
            : undefined,
        })
        if (refusal) {
          const store = useDownloadStore.getState()
          store.removeLocalDownloadingModel(id)
          store.clearDownloadOrigin(id)
          if (refusal.kind === 'disk_full' && !controller.signal.aborted) {
            store.removeDownload(id)
            recordFailure(id, '[disk_full]', retry)
          }
          showDownloadRefusalToast(refusal, id)
          return refusal
        }
      }

      // Pause can still use the accepted plan. A cancel during the disk check
      // must not put its cleared resume parameters back into the store.
      if (!useDownloadStore.getState().pausedDownloads.has(id)) {
        controller.signal.throwIfAborted()
      }
      // Save only after preflight accepted the request. Resume reads this snapshot
      // before asking HF, so an offline restart cannot change the selected commit.
      if (prepared) saveAtomicDownloadPlan(requestId, prepared)
      retry.resume = true
      retry.path = modelPath
      retry.projector = mmprojPath
      retry.options = { ...options, modelSha256, modelSize, mmprojSha256, mmprojSize }

      // ATO-154: record resume parameters at the single GGUF download-start
      // choke point so the global Download popover can resume a paused download
      // (it only knows the model id, not these HF paths/token). MLX downloads go
      // through `engine.import` directly and are pause/resume-gated out.
      useDownloadStore.getState().setResumeParams(id, {
        ...options,
        modelSha256,
        modelSize,
        mmprojSha256,
        mmprojSize,
        modelPath,
        mmprojPath,
        hfToken,
        skipVerification,
      })

      // ATO-109: model_download funnel entry. Terminal events are emitted from
      // DownloadManagement listeners; this records the start (+ duration anchor).
      try {
        markDownloadStart(id)
        queuedCapture('model_download', {
          // NOT `status` — globally typed numeric in PostHog by
          // `api_server_request.status`, which silently nulls string values.
          // Must stay in sync with the terminal event in DownloadManagement.
          download_status: 'started',
          download_kind: 'model',
          model_id: normalizeModelId(id),
          quant: quantFromModelId(id),
          // Usually `unknown` here: the byte count comes from HuggingFace
          // metadata that is only fetched when `skipVerification` is false, and
          // it defaults to true. The terminal event carries the real size from
          // the downloader, so read `size_bucket` off that.
          size_bucket: sizeBucket(modelSize),
          is_hf_url: isHfUrl(modelPath),
          resolved_asset_url_host: urlHost(modelPath),
          hf_token_present: !!hfToken,
        })
      } catch (telemetryError) {
        console.debug(
          'model_download started telemetry failed:',
          telemetryError
        )
      }

      // Call the original pullModel with the fetched metadata
      controller.signal.throwIfAborted()
      await this.pullModel(
        id,
        modelPath,
        modelSha256,
        modelSize,
        mmprojPath,
        mmprojSha256,
        mmprojSize,
        resume,
        options.provider,
        ...(spark && prepared
          ? ([{ recipe: spark.recipe, files: prepared.files }] as const)
          : [])
      )
      return undefined
    } catch (error) {
      // ATO-154: a paused download stops the underlying transfer (which rejects
      // this promise with a cancellation error). Swallow it so the initiator's
      // catch doesn't fire a spurious "download failed" toast or clean up the
      // row — the download-stopped listener keeps the paused entry alive and
      // the popover shows a Resume button instead.
      if (useDownloadStore.getState().pausedDownloads.has(id)) {
        return
      }
      if (controller.signal.aborted) throw new Error('Download cancelled')
      recordFailure(id, error instanceof Error ? error.message : String(error), retry)
      // Emit download error event so the UI can clean up the stale downloading state
      events.emit(DownloadEvent.onFileDownloadError, {
        modelId: id,
        downloadType: 'Model',
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    } finally {
      this.preparingModels.delete(id)
    }
  }

  async abortDownload(id: string): Promise<void> {
    this.preparingModels.get(id)?.abort()
    // A Bonsai file downloads under PrismML's own task id: every engine that
    // may hold `id` is asked, and the ones that do not hold it ignore it.
    const engines = [LOCAL_LLAMACPP_PROVIDER, 'atomic-prism', 'mlx'].map(
      (provider) => this.getEngine(provider)
    )
    try {
      await Promise.allSettled(
        engines.map((engine) => engine?.abortImport(id)).filter(Boolean)
      )
    } finally {
      events.emit(DownloadEvent.onFileDownloadStopped, {
        modelId: id,
        downloadType: 'Model',
      })
    }
  }

  async deleteModel(
    id: string,
    provider?: string
  ): Promise<ModelDeletionReport | void> {
    const engine = this.getEngine(provider)
    // `getEngine()?.delete()` used to resolve to `undefined` when the provider
    // had no engine registered, so the caller reported a successful delete and
    // the weights stayed on disk. Fail loudly instead — same reasoning as the
    // `LOCAL_LLAMACPP_PROVIDER` note above.
    if (!engine) {
      throw new Error(
        `No engine registered for provider "${provider ?? defaultProvider}"`
      )
    }
    // `AIEngine.delete` answers nothing; an engine that can say what it freed offers this too.
    if (reportsDeletion(engine)) return engine.deleteWithReport(id)
    return engine.delete(id)
  }

  async getActiveModels(provider?: string): Promise<string[]> {
    if (provider) {
      const scoped = (await this.getEngine(provider)?.getLoadedModels()) ?? []
      return scoped
    }

    const activeByProvider = await this.getLocalActiveModelsByProvider()
    const union = [...new Set(activeByProvider.flatMap(({ models }) => models))]
    return union
  }

  async stopModel(
    model: string,
    provider?: string
  ): Promise<UnloadResult | undefined> {
    if (provider) {
      const { ModelFactory } = await import('@/lib/model-factory')
      ModelFactory.invalidateLocalSessionCache(provider, model)
      return this.getEngine(provider)?.unload(model)
    }

    const activeByProvider = await this.getLocalActiveModelsByProvider()
    const matchingProviders = activeByProvider.filter(({ models }) =>
      models.includes(model)
    )

    if (matchingProviders.length === 0) {
      return undefined
    }

    const { ModelFactory } = await import('@/lib/model-factory')
    for (const { provider: providerName } of matchingProviders) {
      ModelFactory.invalidateLocalSessionCache(providerName, model)
    }

    const results = await Promise.allSettled(
      matchingProviders.map(({ provider: providerName }) =>
        this.getEngine(providerName)?.unload(model)
      )
    )
    const failures = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    )

    if (failures.length > 0) {
      return {
        success: false,
        error: failures
          .map((result) =>
            result.reason instanceof Error
              ? result.reason.message
              : String(result.reason)
          )
          .join('\n'),
      }
    }

    return results.find(
      (result): result is PromiseFulfilledResult<UnloadResult | undefined> =>
        result.status === 'fulfilled' && result.value !== undefined
    )?.value
  }

  async stopAllModels(): Promise<void> {
    const activeByProvider = await this.getLocalActiveModelsByProvider()
    await Promise.all(
      activeByProvider.flatMap(({ provider, models }) =>
        models.map((model) => this.stopModel(model, provider))
      )
    )
  }

  async stopAllModelsExcept(
    modelId: string,
    providerName: string
  ): Promise<void> {
    const activeByProvider = await this.getLocalActiveModelsByProvider()
    await Promise.all(
      activeByProvider
        .filter(
          ({ provider }) =>
            (provider === 'fastflowlm') === (providerName === 'fastflowlm')
        )
        .flatMap(({ provider, models }) =>
          models
            .filter(
              (model) => !(provider === providerName && model === modelId)
            )
            .map((model) => this.stopModel(model, provider))
        )
    )
  }

  async cancelModelLoad(provider: string, model: string): Promise<boolean> {
    let cancelled = false
    if (provider === 'atomic-engine') {
      for (const start of this.atomicStarts) {
        if (start.model !== model) continue
        start.cancelled = true
        cancelled = true
      }
    }
    const engine = this.getEngine(provider)
    // An extension bundled against an older core has no `cancelLoad`.
    if (typeof engine?.cancelLoad !== 'function') return cancelled
    if (!cancelled) return engine.cancelLoad(model)
    // Another start of the same model may already have reached the extension.
    await engine.cancelLoad(model)
    return true
  }

  async startModel(
    provider: ProviderObject,
    model: string,
    bypassAutoUnload: boolean = false,
    options?: ModelLoadOptions
  ): Promise<SessionInfo | undefined> {
    const engine = this.getEngine(provider.provider)
    if (!engine) return undefined

    // The extension cannot see Cancel until engine.load starts. Keep each pending
    // request cancellable through session lookup and GPU arbitration so neither
    // can start a new draft transfer after the user has stopped the load.
    if (provider.provider === 'atomic-engine') {
      const start = { model, cancelled: false }
      this.atomicStarts.add(start)
      try {
        const loaded = (await engine.getLoadedModels()).includes(model)
        if (!loaded && !start.cancelled) await makeRoomForChatModel(engine, model)
        if (start.cancelled)
          throw Object.assign(new Error('The model load was cancelled.'), {
            code: MODEL_LOAD_CANCELLED_CODE,
          })
        if (loaded) return undefined
      } finally {
        this.atomicStarts.delete(start)
      }
    } else if ((await engine.getLoadedModels()).includes(model)) return undefined

    // Find the model configuration to get settings
    const modelConfig = provider.models.find((m) => m.id === model)

    // Key mapping function to transform setting keys
    const mapSettingKey = (key: string): string => {
      const keyMappings: Record<string, string> = {
        ctx_len: 'ctx_size',
        ngl: 'n_gpu_layers',
      }
      return keyMappings[key] || key
    }

    // A `ctx_len` nobody chose stays home, so the core sizes the window to
    // this device (lib/planned-context-window.ts). The marker is the app's own.
    const sendCtxSize = sendsCtxSize(provider.provider, modelConfig?.settings)

    // FastFlowLM and Strata use their provider schemas for launch settings. The
    // generic text-model settings can override defaults or add unsupported fields.
    const spark = activeSparkProfile(provider.provider, modelConfig)
    const settings = spark
      ? {
          rtx_spark_recipe: spark.recipe,
          rtx_spark: modelConfig?.sparkOverrides ?? {},
          ctx_size: Number(
            modelConfig?.sparkOverrides?.['--ctx-size'] ??
              spark.flags['--ctx-size']
          ),
        }
      : provider.provider !== 'fastflowlm' &&
          provider.provider !== 'strata' &&
          provider.provider !== 'atomic-engine' &&
          modelConfig?.settings
        ? Object.fromEntries(
            Object.entries(modelConfig.settings)
              .filter(
                ([key]) =>
                  key !== CTX_LEN_USER_SET_KEY &&
                  (sendCtxSize || key !== 'ctx_len')
              )
              .map(([key, value]) => [
                mapSettingKey(key),
                value.controller_props?.value,
              ])
          )
        : undefined

    // A chat model and an image model share one GPU: the image side makes
    // room before it loads (lib/diffusion/arbiter.ts), and so does this side.
    if (
      provider.provider !== 'fastflowlm' &&
      provider.provider !== 'atomic-engine'
    )
      await makeRoomForChatModel(engine, model)

    const session = await engine
      .load(model, settings, false, bypassAutoUnload, options)
      .catch((error) => {
        console.error(
          `Failed to start model ${model} for provider ${provider.provider}:`,
          error
        )
        throw error
      })
    // The core chose the window: show the one it chose (MLX has no `/props`
    // for its extension to mirror it from, as the llama.cpp ones do).
    if (!spark && !sendCtxSize) {
      void mirrorPlannedWindow(provider.provider, model, {
        measure: (providerId, modelId) =>
          measureContext(providerId, modelId, { messages: [] }),
        currentCtxLen: () =>
          readModelCtxLen(
            useModelProvider
              .getState()
              .getProviderByName(provider.provider)
              ?.models.find((m) => m.id === model)
          ),
        write: (window) =>
          setModelContextLength(provider.provider, model, window),
      })
    }
    return session
  }

  async isToolSupported(modelId: string): Promise<boolean> {
    const engine = this.getEngine()
    if (!engine) return false

    return engine.isToolSupported(modelId)
  }

  async checkMmprojExistsAndUpdateOffloadMMprojSetting(
    modelId: string,
    updateProvider?: (
      providerName: string,
      data: Partial<ModelProvider>
    ) => void,
    getProviderByName?: (providerName: string) => ModelProvider | undefined
  ): Promise<{ exists: boolean; settingsUpdated: boolean }> {
    let settingsUpdated = false

    try {
      const engine = this.getEngine(LOCAL_LLAMACPP_PROVIDER) as AIEngine & {
        checkMmprojExists?: (id: string) => Promise<boolean>
      }
      if (engine && typeof engine.checkMmprojExists === 'function') {
        const exists = await engine.checkMmprojExists(modelId)

        // If we have the store functions, use them; otherwise fall back to localStorage
        if (updateProvider && getProviderByName) {
          const provider = getProviderByName('llamacpp')
          if (provider) {
            const model = provider.models.find((m) => m.id === modelId)

            if (model?.settings) {
              const hasOffloadMmproj = 'offload_mmproj' in model.settings

              // If mmproj exists, add offload_mmproj setting (only if it doesn't exist)
              if (exists && !hasOffloadMmproj) {
                // Create updated models array with the new setting
                const updatedModels = provider.models.map((m) => {
                  if (m.id === modelId) {
                    return {
                      ...m,
                      settings: {
                        ...m.settings,
                        offload_mmproj: {
                          key: 'offload_mmproj',
                          title: 'Offload MMProj',
                          description:
                            'Offload multimodal projection model to GPU',
                          controller_type: 'checkbox',
                          controller_props: {
                            value: true,
                          },
                        },
                      },
                    }
                  }
                  return m
                })

                // Update the provider with the new models array
                updateProvider('llamacpp', { models: updatedModels })
                settingsUpdated = true
              }
            }
          }
        } else {
          // Fall back to localStorage approach for backwards compatibility
          try {
            const modelProviderData = JSON.parse(
              localStorage.getItem('model-provider') || '{}'
            )
            const llamacppProvider = modelProviderData.state?.providers?.find(
              (p: { provider: string }) => p.provider === 'llamacpp'
            )
            const model = llamacppProvider?.models?.find(
              (m: { id: string; settings?: Record<string, unknown> }) =>
                m.id === modelId
            )

            if (model?.settings) {
              // If mmproj exists, add offload_mmproj setting (only if it doesn't exist)
              if (exists) {
                if (!model.settings.offload_mmproj) {
                  model.settings.offload_mmproj = {
                    key: 'offload_mmproj',
                    title: 'Offload MMProj',
                    description: 'Offload multimodal projection layers to GPU',
                    controller_type: 'checkbox',
                    controller_props: {
                      value: true,
                    },
                  }
                  // Save updated settings back to localStorage
                  localStorage.setItem(
                    'model-provider',
                    JSON.stringify(modelProviderData)
                  )
                  settingsUpdated = true
                }
              }
            }
          } catch (localStorageError) {
            console.error(
              `Error checking localStorage for model ${modelId}:`,
              localStorageError
            )
          }
        }

        return { exists, settingsUpdated }
      }
    } catch (error) {
      console.error(`Error checking mmproj for model ${modelId}:`, error)
    }
    return { exists: false, settingsUpdated }
  }

  async checkMmprojExists(modelId: string): Promise<boolean> {
    try {
      const engine = this.getEngine(LOCAL_LLAMACPP_PROVIDER) as AIEngine & {
        checkMmprojExists?: (id: string) => Promise<boolean>
      }
      if (engine && typeof engine.checkMmprojExists === 'function') {
        return await engine.checkMmprojExists(modelId)
      }
    } catch (error) {
      console.error(`Error checking mmproj for model ${modelId}:`, error)
    }
    return false
  }

  private static modelSupportCache = new Map<
    string,
    { status: 'RED' | 'YELLOW' | 'GREEN' | 'GREY'; at: number }
  >()
  private static readonly MODEL_SUPPORT_CACHE_TTL_MS = 5 * 60 * 1000

  static invalidateModelSupportCache(): void {
    DefaultModelsService.modelSupportCache.clear()
  }

  async isModelSupported(
    modelPath: string,
    ctxSize?: number
  ): Promise<'RED' | 'YELLOW' | 'GREEN' | 'GREY'> {
    const cacheKey = `${modelPath}::${ctxSize ?? 'default'}`
    const cached = DefaultModelsService.modelSupportCache.get(cacheKey)
    const now = Date.now()
    if (
      cached &&
      now - cached.at < DefaultModelsService.MODEL_SUPPORT_CACHE_TTL_MS
    ) {
      return cached.status
    }

    try {
      const engine = this.getEngine(LOCAL_LLAMACPP_PROVIDER) as AIEngine & {
        isModelSupported?: (
          path: string,
          ctx_size?: number
        ) => Promise<'RED' | 'YELLOW' | 'GREEN'>
      }
      if (engine && typeof engine.isModelSupported === 'function') {
        const status = await engine.isModelSupported(modelPath, ctxSize)
        DefaultModelsService.modelSupportCache.set(cacheKey, {
          status,
          at: now,
        })
        return status
      }
      // Fallback if method is not available
      console.warn('isModelSupported method not available in llamacpp engine')
      return 'YELLOW' // Conservative fallback
    } catch (error) {
      console.error(`Error checking model support for ${modelPath}:`, error)
      return 'GREY' // Error state, assume not supported
    }
  }

  async validateGgufFile(filePath: string): Promise<ModelValidationResult> {
    try {
      const engine = this.getEngine(LOCAL_LLAMACPP_PROVIDER) as AIEngine & {
        validateGgufFile?: (path: string) => Promise<ModelValidationResult>
      }

      if (engine && typeof engine.validateGgufFile === 'function') {
        return await engine.validateGgufFile(filePath)
      }

      // If the specific method isn't available, we can fallback to a basic check
      console.warn('validateGgufFile method not available in llamacpp engine')
      return {
        isValid: true, // Assume valid for now
        error: 'Validation method not available',
      }
    } catch (error) {
      console.error(`Error validating GGUF file ${filePath}:`, error)
      return {
        isValid: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      }
    }
  }

  async getTokensCount(
    modelId: string,
    messages: ThreadMessage[]
  ): Promise<number> {
    try {
      // Resolve the engine that currently holds the active session for this
      // model. The session lives in whichever llama.cpp extension started it
      // — 'llamacpp' (turboquant) or 'llamacpp-upstream' — depending on
      // which provider the user selected. Using LOCAL_LLAMACPP_PROVIDER
      // unconditionally always picked the upstream engine even when the
      // turboquant provider was active, causing the /tokenize call to fail
      // with "No active session found for model" → silent return 0.
      const activeByProvider = await this.getLocalActiveModelsByProvider()
      const ownerProvider = activeByProvider.find((p) =>
        p.models.includes(modelId)
      )
      const engineId = ownerProvider?.provider ?? LOCAL_LLAMACPP_PROVIDER
      const engine = this.getEngine(engineId)
      const typedEngine = engine as AIEngine & {
        getTokensCount?: (opts: {
          model: string
          messages: Array<{
            role: string
            content:
              | string
              | Array<{
                  type: string
                  text?: string
                  image_url?: {
                    detail?: string
                    url?: string
                  }
                }>
          }>
          chat_template_kwargs?: {
            enable_thinking: boolean
          }
        }) => Promise<number>
      }
      console.debug(
        '[TokenCounter:service] engine found:',
        !!engine,
        'hasMethod:',
        typeof typedEngine?.getTokensCount
      )

      if (typedEngine && typeof typedEngine.getTokensCount === 'function') {
        // Transform Jan's ThreadMessage format to OpenAI chat completion format
        const transformedMessages = messages
          .map((message) => {
            // Handle different content types
            let content:
              | string
              | Array<{
                  type: string
                  text?: string
                  image_url?: {
                    detail?: string
                    url?: string
                  }
                }> = ''

            if (message.content && message.content.length > 0) {
              // Check if there are any image_url content types
              const hasImages = message.content.some(
                (content) => content.type === ContentType.Image
              )

              if (hasImages) {
                // For multimodal messages, preserve the array structure
                content = message.content.map((contentItem) => {
                  if (contentItem.type === ContentType.Text) {
                    return {
                      type: 'text',
                      text: contentItem.text?.value || '',
                    }
                  } else if (contentItem.type === ContentType.Image) {
                    return {
                      type: 'image_url',
                      image_url: {
                        detail: contentItem.image_url?.detail,
                        url: contentItem.image_url?.url || '',
                      },
                    }
                  }
                  // Fallback for unknown content types
                  return {
                    type: contentItem.type,
                    text: contentItem.text?.value,
                    image_url: contentItem.image_url,
                  }
                })
              } else {
                // For text-only messages, keep the string format
                const textContents = message.content
                  .filter(
                    (content) =>
                      content.type === ContentType.Text && content.text?.value
                  )
                  .map((content) => content.text?.value || '')

                content = textContents.join(' ')
              }
            }

            return {
              role: message.role,
              content,
            }
          })
          .filter((msg) =>
            typeof msg.content === 'string'
              ? msg.content.trim() !== ''
              : Array.isArray(msg.content) && msg.content.length > 0
          ) // Filter out empty messages

        // llama-server treats a trailing assistant message as a prefill and
        // drops it, so assistant turns alone reach the chat template as an
        // empty list, which Gemma's template rejects with a 500.
        if (!transformedMessages.some((msg) => msg.role !== 'assistant')) {
          return 0
        }

        console.debug(
          '[TokenCounter:service] calling engine.getTokensCount with',
          { modelId, msgCount: transformedMessages.length }
        )
        const timeoutMs = 30000
        const result = await Promise.race([
          typedEngine.getTokensCount({
            model: modelId,
            messages: transformedMessages,
            chat_template_kwargs: {
              enable_thinking: false,
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error('getTokensCount timed out')),
              timeoutMs
            )
          ),
        ])
        console.debug('[TokenCounter:service] engine returned', result)
        return result
      }

      console.warn(
        '[TokenCounter:service] getTokensCount method not available in llamacpp engine'
      )
      return 0
    } catch (error) {
      console.error('[TokenCounter:service] error getting tokens count:', error)
      return 0
    }
  }
}

/** An engine whose delete reports the space it freed (the TensorRT-LLM extension, task 3.15). */
function reportsDeletion(engine: unknown): engine is {
  deleteWithReport(modelId: string): Promise<ModelDeletionReport>
} {
  return (
    typeof (engine as { deleteWithReport?: unknown }).deleteWithReport ===
    'function'
  )
}
