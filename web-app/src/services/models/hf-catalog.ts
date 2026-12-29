/** Pure adapter shared by discovery and the canonical catalog's pinned file lists. */
import { sanitizeModelId } from '@/lib/utils'
import { atomicEngineModelId, nanoDownloadId } from '@/lib/atomic-engine-model-id'
import {
  ggufShardGroupKey,
  groupGgufShards,
  isNonWeightGgufFile,
  isAtomicChatRepo,
  findCatalogModelForRecommendedRepo,
} from '@/lib/models'
import type { CatalogModel, HuggingFaceRepo } from './types'
import {
  atomicModelCatalogBaseline,
  atomicModelCatalogSnapshot,
  type AtomicModelCatalog,
} from '@janhq/core'

let bundled: AtomicModelCatalog | undefined
let bundledLazyTensors: Map<string, { size: number; bytes: number }> | undefined

// Older catalog snapshots can still point to the exact file we measured.
function bundledLazyBytes(sha256: string, size: number) {
  if (!bundledLazyTensors) {
    bundledLazyTensors = new Map()
    const catalog = (bundled ??= atomicModelCatalogBaseline())
    for (const entry of Object.values(catalog.models)) {
      for (const file of entry.files ?? []) {
        const bytes = file.lazy_tensor_bytes
        if (
          file.sha256 &&
          typeof bytes === 'number' &&
          Number.isSafeInteger(bytes) &&
          bytes > 0 &&
          bytes < file.size
        ) {
          bundledLazyTensors.set(file.sha256, { size: file.size, bytes })
        }
      }
    }
  }
  const measured = bundledLazyTensors.get(sha256)
  return measured?.size === size ? measured.bytes : 0
}

export function hfRepoToCatalogModel(
  repo: HuggingFaceRepo,
  lazyBytesByPath?: ReadonlyMap<string, number>
): CatalogModel {
  // Format file size helper
  const formatFileSize = (size?: number) => {
    if (!size) return 'Unknown size'
    if (size < 1024 ** 3) return `${(size / 1024 ** 2).toFixed(1)} MB`
    return `${(size / 1024 ** 3).toFixed(1)} GB`
  }

  // Extract GGUF files from the repository siblings
  const ggufFiles =
    repo.siblings?.filter((file) =>
      file.rfilename.toLowerCase().endsWith('.gguf')
    ) || []

  // Keep only files that are runnable weights: drop the projectors, the MTP
  // heads, and everything else a repo ships alongside its quants (imatrix
  // dumps, DFlash/EAGLE drafts, vocab-only and audio-companion GGUFs) — none
  // of those load as a model, and offering them is a download the user has to
  // throw away.
  const regularGgufFiles = ggufFiles.filter(
    (file) =>
      !file.rfilename.toLowerCase().includes('mmproj') &&
      !isNonWeightGgufFile(file.rfilename)
  )

  const mmprojFiles = ggufFiles.filter((file) =>
    file.rfilename.toLowerCase().includes('mmproj')
  )

  // Convert regular GGUF files to quants format. A quant split across shards
  // is one downloadable variant, quoted at the size of the whole set.
  const quants = groupGgufShards(regularGgufFiles).map((shards) => {
    const first = shards[0]
    // Generate model_id from filename (remove .gguf extension, case-insensitive)
    const modelId = ggufShardGroupKey(first.rfilename).replace(/\.gguf$/i, '')
    const totalSize = shards.reduce(
      (sum, file) => sum + (file.lfs?.size ?? file.size ?? 0),
      0
    )

    const lazyBytes = shards.reduce(
      (sum, file) => sum + (lazyBytesByPath?.get(file.rfilename) ?? 0),
      0
    )
    return {
      model_id: nanoDownloadId(
        repo.modelId,
        `${repo.author}/${sanitizeModelId(modelId)}`
      ),
      path: `https://huggingface.co/${repo.modelId}/resolve/${repo.sha}/${first.rfilename}`,
      file_size: formatFileSize(totalSize),
      ...(lazyBytes > 0 && lazyBytes < totalSize
        ? {
            residentWeightBytes: totalSize - lazyBytes,
            lazyTensorBytes: lazyBytes,
          }
        : {}),
    }
  })

  // Convert mmproj files to mmproj_models format
  const mmprojModels = mmprojFiles.map((file) => {
    const modelId = file.rfilename.replace(/\.gguf$/i, '')

    return {
      model_id: sanitizeModelId(modelId),
      path: `https://huggingface.co/${repo.modelId}/resolve/${repo.sha}/${file.rfilename}`,
      file_size: formatFileSize(file.lfs?.size ?? file.size),
    }
  })

  // Extract safetensors files (MLX models)
  const safetensorsFiles =
    repo.siblings?.filter((file) =>
      file.rfilename.toLowerCase().endsWith('.safetensors') &&
      !/^dflash2\//i.test(file.rfilename)
    ) || []

  // Check if this repository has MLX model files (safetensors + associated files)
  const hasMlxFiles = repo.library_name === 'mlx' || repo.tags?.includes('mlx')

  const safetensorsModels = safetensorsFiles.map((file) => {
    // Generate model_id from filename (remove .safetensors extension, case-insensitive)
    const modelId = file.rfilename.replace(/\.safetensors$/i, '')

    return {
      model_id: sanitizeModelId(modelId),
      path: `https://huggingface.co/${repo.modelId}/resolve/${repo.sha}/${file.rfilename}`,
      file_size: formatFileSize(file.lfs?.size ?? file.size),
      sha256: file.lfs?.sha256,
    }
  })

  return {
    model_name: repo.modelId,
    revision: repo.sha,
    developer: repo.author,
    downloads: repo.downloads || 0,
    likes: repo.likes || 0,
    created_at: repo.createdAt,
    last_modified: repo.last_modified,
    num_quants: quants.length,
    quants: quants,
    num_mmproj: mmprojModels.length,
    mmproj_models: mmprojModels,
    safetensors_files: safetensorsModels,
    num_safetensors: safetensorsModels.length,
    is_mlx: hasMlxFiles,
    readme: `https://huggingface.co/${repo.modelId}/resolve/main/README.md`,
    description: `**Tags**: ${repo.tags?.join(', ')}`,
  }
}

function managedChatModel(
  entry: AtomicModelCatalog['models'][string]
): CatalogModel {
  const definition = entry.definition
  const repo = definition.model_name as string
  const lazyBytesByPath = new Map<string, number>()
  for (const file of entry.files ?? []) {
    if (!file.sha256) continue
    const bytes =
      file.lazy_tensor_bytes ?? bundledLazyBytes(file.sha256, file.size)
    if (
      typeof bytes === 'number' &&
      Number.isSafeInteger(bytes) &&
      bytes > 0 && bytes < file.size
    ) {
      lazyBytesByPath.set(file.path, bytes)
    }
  }
  const model = hfRepoToCatalogModel({
    ...entry.metadata,
    id: repo,
    modelId: repo,
    sha: definition.revision,
    author: entry.metadata?.author ?? repo.split('/')[0],
    last_modified: entry.metadata?.lastModified,
    tags: entry.metadata?.tags ?? [],
    siblings: entry.files?.map((file) => ({
      rfilename: file.path,
      size: file.size,
      ...(file.sha256 ? { lfs: { size: file.size, sha256: file.sha256 } } : {}),
    })),
  } as HuggingFaceRepo, lazyBytesByPath)
  // Keep external quant IDs from the previously bundled discovery catalog.
  for (const quant of [
    ...(model.quants ?? []),
    ...(model.mmproj_models ?? []),
    ...(model.safetensors_files ?? []),
  ]) {
    const path = decodeURIComponent(
      quant.path.split('/resolve/')[1]?.split('/').slice(1).join('/') ?? ''
    )
    const original = entry.files?.find((file) => file.path === path)?.model_id
    if (original) quant.model_id = original
  }
  return model
}

export function unifiedChatModels(catalog: AtomicModelCatalog): CatalogModel[] {
  return Object.values(catalog.models)
    .filter((entry) => entry.kind === 'chat')
    .map(managedChatModel)
}

const atomicCards = new WeakMap<AtomicModelCatalog, Map<string, CatalogModel>>()

/** Project the repository behind a card restricted to a collection variant. */
export function catalogChatModel(repo: string, catalog = atomicModelCatalogSnapshot()) {
  const key = `chat:${repo}`
  const from = (source: AtomicModelCatalog) =>
    source.models[`${key}:llamacpp`] ?? source.models[key]
  const entry = from(catalog) ?? from((bundled ??= atomicModelCatalogBaseline()))
  return entry?.kind === 'chat' ? managedChatModel(entry) : undefined
}

// Before installation there is no active build to query. Narrow the catalog
// to the platform's r16 weights; core still checks the device and active build.
function platformWeight(runtime: unknown, path: string, selected: ReadonlySet<string>) {
  const cuda = IS_WINDOWS || IS_LINUX
  if (runtime === 'muse-glimmer') {
    const name = path.split('/').pop()
    return IS_MACOS
      ? name === 'Muse-Glimmer-1.5-30B-IQ4_XS.gguf'
      : cuda && name === 'Muse-Glimmer-1.5-30B-GSQ-RCO-7460M-IQ2_XXS_XS.gguf'
  }
  if (runtime !== 'nemochonk') return true
  if (isNonWeightGgufFile(path)) return false
  if (path.endsWith('-IQ2_M.gguf')) return IS_MACOS || cuda
  // Both larger Nano weights are two-part sets. Never quote a partial size.
  const split = path.match(/-(?:Q4_K_M|MXFP4_MOE)-0000([12])-of-00002\.gguf$/)
  if (!cuda || !split) return false
  const sibling = split[1] === '1' ? '2' : '1'
  return selected.has(path.replace(/\d-of-00002\.gguf$/, sibling + '-of-00002.gguf'))
}

/** Project only the exact weight files selected by the engine's collection. */
export function atomicEngineCards(catalog = atomicModelCatalogSnapshot()) {
  const cached = atomicCards.get(catalog)
  if (cached) return cached
  const name = 'atomic-engine-models'
  const baseline = () => (bundled ??= atomicModelCatalogBaseline())
  const cards = new Map<string, CatalogModel>()
  const add = (source: AtomicModelCatalog, ref: { model: string; variant: string }, v5: boolean) => {
    // Older catalogs referred to the whole GGUF card. Use the bundled selection for that card.
    const legacy = !v5 && ref.variant === 'default'
    const entry = (legacy ? baseline() : source).models[ref.model]
    const variant = entry?.variants[legacy ? 'atomic-engine' : ref.variant]
    const paths = variant?.files
    if (!Array.isArray(paths)) return
    const requiresV5 = variant.runtime === 'nemochonk' || variant.runtime === 'muse-glimmer'
    if (v5 !== requiresV5 || (v5 && ref.variant !== 'atomic-engine')) return
    const byPath = new Map(entry.files?.map((file) => [file.path, file]))
    const selected = new Set<string>(paths.filter((path) => byPath.has(path)))
    const files = [...selected]
      .filter((path) => platformWeight(variant.runtime, path, selected))
      .map((path) => byPath.get(path)!)
    if (!files.length) return
    // Keep the shared GGUF card stable for released clients. Only the
    // adapter 5 projection names the weight as it appears in the manifest.
    const projected = v5
      ? files.map((file) =>
          file.model_id
            ? { ...file, model_id: atomicEngineModelId(file.model_id) }
            : file
        )
      : files
    const model = managedChatModel({ ...entry, files: projected })
    if (typeof entry.definition.title === 'string') model.displayName = entry.definition.title
    const summary = variant.summary ?? entry.definition.summary
    if (typeof summary === 'string') model.description = summary
    const runtime = variant.runtime
    if (runtime === 'maya-ds4' || runtime === 'nemochonk' || runtime === 'muse-glimmer')
      model.atomicRuntime = runtime
    if (v5) model.tools = variant.tools === true
    model.preferredQuantId = projected[0].model_id
    cards.set(model.model_name.toLowerCase(), model)
  }
  const source = catalog.collections[name] ? catalog : baseline()
  for (const ref of source.collections[name]?.entries ?? []) add(source, ref, false)
  // Only an explicit adapter 5 collection in this snapshot grants new launch choices.
  for (const ref of catalog.collections['atomic-engine-v5-models']?.entries ?? []) add(catalog, ref, true)
  atomicCards.set(catalog, cards)
  return cards
}

const discoveryCards = new WeakMap<AtomicModelCatalog, Map<string, CatalogModel>>()

/** Use only the weights selected for the native worker, including verified AtomicChat alternatives. */
export function atomicEngineDiscoveryCards(catalog = atomicModelCatalogSnapshot()) {
  const cached = discoveryCards.get(catalog)
  if (cached) return cached
  const cards = new Map(atomicEngineCards(catalog))
  for (const { model, variant } of catalog.collections['atomic-engine-discovery']?.entries ?? []) {
    const entry = catalog.models[model]
    if (entry?.kind !== 'chat' || entry.format !== 'gguf') continue
    if (variant !== 'default' && variant !== 'atomic-engine-discovery') continue
    // A whole-repository discovery reference must never bypass the platform selection.
    const runtime = entry.variants['atomic-engine']?.runtime
    if (runtime === 'nemochonk' || runtime === 'muse-glimmer') continue
    const repo = String(entry.definition.model_name).toLowerCase()
    if (cards.has(repo)) continue
    const selection = entry.variants[variant]
    let files = entry.files
    if (variant !== 'default') {
      const paths = selection?.files
      if (!Array.isArray(paths)) continue
      files = files?.filter((file) => paths.includes(file.path))
    }
    const card = managedChatModel({ ...entry, files })
    if (!card.quants?.length) continue
    if (typeof entry.definition.title === 'string') card.displayName = entry.definition.title
    const summary = selection?.summary ?? entry.definition.summary
    if (typeof summary === 'string') card.description = summary
    cards.set(repo, card)
  }
  const preferred = new Map([...cards].sort(([, a], [, b]) =>
    Number(isAtomicChatRepo(b)) - Number(isAtomicChatRepo(a))
  ))
  discoveryCards.set(catalog, preferred)
  return preferred
}

/** Managed cards use their explicit pin without narrowing the independent discovery catalog. */
export function pinnedRecommendationModel(
  sources: readonly CatalogModel[],
  repo: string,
  revision?: string
): CatalogModel | undefined {
  if (revision) {
    const entry = Object.values(atomicModelCatalogSnapshot().models).find(
      (entry) =>
        entry.kind === 'chat' &&
        String(entry.definition.model_name).toLowerCase() ===
          repo.toLowerCase() &&
        entry.definition.revision === revision
    )
    if (entry) return managedChatModel(entry)
  }
  return findCatalogModelForRecommendedRepo(sources, repo, revision)
}
