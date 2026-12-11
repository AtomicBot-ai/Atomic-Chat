import { projectSplashCollection } from '@atomic-chat/core/client'
import type {
  SplashCatalogProfile,
  SplashFamily,
} from '@atomic-chat/core/contracts'
import {
  atomicModelCatalogSnapshot,
  type AtomicModelCatalog,
} from '@janhq/core'
import { hubRepoId } from '@/lib/hub-model-facts'
import { SPLASH_HUB_FORMATS, type HubFilterState } from '@/lib/hub-filters'
import {
  hfRepoToCatalogModel,
  unifiedChatModels,
} from '@/services/models/hf-catalog'
import type { CatalogModel, HuggingFaceRepo } from '@/services/models/types'

const families: Array<[RegExp, SplashFamily]> = [
  [/qwen[._ -]?4.*35b/i, 'Qwen4-35B-A3B'],
  [/qwen3[._ -]?8.*flash[-_ ]?next/i, 'Qwen3.8-Flash-Next'],
  [/qwen3[._ -]?8.*27b/i, 'Qwen3.8-27B'],
  [/qwen3[._ -]?6.*35b/i, 'Qwen3.6-35B-A3B'],
  [/qwen3[._ -]?5.*122b|ornith.*122b/i, 'Qwen3.5-122B-A10B'],
  [/\bflint\b/i, 'Flint'],
  [/inkling[-_ ]?2[-_ ]?mini/i, 'Inkling-2-Mini'],
]

function familyHint(model: CatalogModel) {
  const loadableFile = model.quants?.some((file) => !/ptq1_0/i.test(file.path))
  const checkpoint = model.num_safetensors || model.safetensors_files?.length
  if (model.quants?.length && !loadableFile && !checkpoint) return
  if (
    !loadableFile &&
    !checkpoint &&
    !model.is_managed &&
    !model.is_mlx &&
    !model.library_name &&
    !/gguf|mlx/i.test(model.model_name)
  )
    return
  const identity = [
    model.model_name,
    ...(model.managed?.architectures ?? []),
  ].join(' ')
  if (/dflash|(?:^|[-_ /])mmproj(?:[-_ /.]|$)/i.test(model.model_name)) return
  return families.find(([pattern]) => pattern.test(identity))?.[1]
}

function mergeFiles<T extends { path: string }>(first?: T[], next?: T[]): T[] | undefined {
  if (!first?.length) return next ?? first
  if (!next?.length) return first
  const files = new Map(first.map((file) => [file.path, file]))
  for (const file of next) if (!files.has(file.path)) files.set(file.path, file)
  return [...files.values()]
}

export function mergeSplashModels(first: CatalogModel, next: CatalogModel): CatalogModel {
  const quants = mergeFiles(first.quants, next.quants)
  const safetensors = mergeFiles(first.safetensors_files, next.safetensors_files)
  return {
    ...next,
    ...first,
    ...(first.is_mlx || next.is_mlx ? { is_mlx: true } : {}),
    ...(quants && { quants, num_quants: quants.length }),
    ...(safetensors && { safetensors_files: safetensors, num_safetensors: safetensors.length }),
  }
}

const projections = new WeakMap<AtomicModelCatalog, Map<string, CatalogModel>>()

function pinnedCards(catalog: AtomicModelCatalog) {
  const saved = projections.get(catalog)
  if (saved) return saved
  const cards = new Map<string, CatalogModel>()
  projections.set(catalog, cards)
  if (!catalog.collections['splash-models']) return cards
  let shelf: ReturnType<typeof projectSplashCollection>
  try {
    shelf = projectSplashCollection(catalog)
  } catch (error) {
    console.warn('Invalid Splash model profiles', error)
    return cards
  }

  const linked = new Map(
    unifiedChatModels(catalog).map((model) => [
      hubRepoId(model).toLowerCase(),
      model,
    ])
  )
  const byRepo = new Map<string, SplashCatalogProfile[]>()
  for (const profile of shelf.profiles) {
    const key = shelf.sources[profile.target.source].repo.toLowerCase()
    const siblings = byRepo.get(key) ?? []
    siblings.push(profile)
    byRepo.set(key, siblings)
  }
  for (const [key, profiles] of byRepo) {
    const primary =
      profiles.find((profile) => profile.recommended) ?? profiles[0]
    const original = linked.get(key)
    const sources = [...new Set(profiles.map(({ target }) => target.source))]
    const selected = sources.map((id) => {
      const source = shelf.sources[id]
      const files = [...new Set(profiles.filter(({ target }) => target.source === id)
        .flatMap(({ target }) => target.files.map(({ path }) => path)))]
      return hfRepoToCatalogModel({
        id: source.repo,
        modelId: source.repo,
        author: source.repo.split('/')[0],
        sha: source.revision,
        siblings: files.map((path) => ({
          rfilename: path,
          size: source.files[path].size,
          lfs: source.files[path],
        })),
        ...(profiles.some(({ target, format }) => target.source === id && format === 'mlx') && { library_name: 'mlx' }),
      } as HuggingFaceRepo)
    })
    const model = original ? selected.reduce(mergeSplashModels, original) : selected.reduce(mergeSplashModels)
    cards.set(key, {
      ...model,
      ...('title' in primary.card && { description: primary.card.title }),
      splashProfiles: profiles,
    })
  }
  return cards
}

export function withSplashProfiles(
  model: CatalogModel,
  catalog = atomicModelCatalogSnapshot()
): CatalogModel {
  const pinned = pinnedCards(catalog).get(hubRepoId(model).toLowerCase())
  if (pinned) {
    const merged = mergeSplashModels(model, pinned)
    const families = new Set(pinned.splashProfiles?.map(({ family }) => family))
    const candidate = familyHint(merged) ?? (families.size === 1 ? [...families][0] : undefined)
    return { ...merged, splashProfiles: pinned.splashProfiles, splashCandidate: candidate }
  }
  const candidate = familyHint(model)
  return candidate ? { ...model, splashCandidate: candidate } : model
}

/** Deduplicate repository results and append recommendations absent from every input source. */
export function splashHubCards(
  models: readonly CatalogModel[],
  catalog = atomicModelCatalogSnapshot()
) {
  const byRepo = new Map<string, CatalogModel>()
  for (const model of models) {
    const key = hubRepoId(model).toLowerCase()
    const previous = byRepo.get(key)
    byRepo.set(key, previous ? mergeSplashModels(previous, model) : model)
  }
  const cards = new Map<string, CatalogModel>()
  for (const [key, model] of byRepo) {
    const card = withSplashProfiles(model, catalog)
    if (card.splashProfiles?.length || card.splashCandidate)
      cards.set(key, card)
  }
  for (const [key, card] of pinnedCards(catalog)) {
    if (!cards.has(key)) cards.set(key, card)
  }
  return [...cards.values()]
}

export function matchesSplashFormat(
  model: CatalogModel,
  format: HubFilterState['splashFormat']
) {
  if (!format) return true
  if (model.splashProfiles?.some((profile) =>
      format === 'atomic-prism'
        ? /^PQ2_0$/i.test(profile.quant)
        : profile.format === format
    )) return true
  if (!model.splashCandidate) return false
  if (format === 'mlx')
    return model.is_mlx || model.library_name?.toLowerCase() === 'mlx'
  if (format === 'gguf')
    return Boolean(
      model.quants?.length || model.library_name?.toLowerCase() === 'gguf'
    )
  return false
}

export function splashFormatLabel(model: CatalogModel) {
  const labels = new Set(
    model.splashProfiles?.map(
      ({ quant, format }) =>
        SPLASH_HUB_FORMATS[/^PQ2_0$/i.test(quant) ? 'atomic-prism' : format]
    )
  )
  if (labels.size) return [...labels].join(' / ')
  if (
    model.splashCandidate &&
    !model.is_mlx &&
    !model.quants?.length &&
    (model.is_managed || model.num_safetensors)
  ) {
    return SPLASH_HUB_FORMATS.original
  }
  return undefined
}
