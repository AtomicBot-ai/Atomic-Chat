import type {
  DownloadOption,
  ModelOption,
} from '@/containers/onboarding/useModelOptions'
import { isUncensoredModel } from '@/lib/hub-filters'

export type RecommendationCard = {
  key: string
  defaultUncensored: boolean
  standard?: DownloadOption
  uncensored?: DownloadOption
}

// Require the same publisher, checkpoint, size and format. The Hub's broader
// "uncensored" search also finds unrelated fine-tunes and cannot define pairs.
export function recommendationCards(options: DownloadOption[]) {
  const cards = new Map<string, RecommendationCard>()
  for (const option of options) {
    const { developer, model_name } = option.catalog
    const repo = (
      model_name.includes('/')
        ? model_name
        : (developer ?? '') + '/' + model_name
    ).toLowerCase()
    const edited = isUncensoredModel(option.catalog)
    const key = repo.replace(/-uncensored(?=-gguf$|-mlx$|$)/, '')
    const card: RecommendationCard = cards.get(key) ?? {
      key,
      defaultUncensored: edited,
    }
    if (edited) card.uncensored ??= option
    else card.standard ??= option
    cards.set(key, card)
  }
  return [...cards.values()].slice(0, 3)
}

export function localCopy(option: DownloadOption, local: ModelOption[]) {
  return local.find(
    (item) =>
      (item.kind === 'library' || item.kind === 'scan') &&
      (item.provider === option.provider ||
        (option.provider === 'llamacpp-upstream' &&
          item.provider === 'llamacpp')) &&
      item.matchIds.some((id) => option.matchIds.includes(id))
  )
}

// A late Strata probe must never evict a card the user already picked.
export function simpleRecommendations(
  recommended: DownloadOption[],
  editions: DownloadOption[],
  strata: Extract<ModelOption, { kind: 'hardware' }> | undefined,
  pickedKey: string | null
) {
  const all = [...recommended, ...editions]
  const fallback = { recommended, options: all, strata: undefined }
  if (!strata || recommendationCards(all).length < 2) return fallback
  const pair = recommended.filter((row) =>
    /^AtomicChat\/(Qwen4-35B-A3B|Muse-Glimmer-1\.5-30B)(-Uncensored)?-GGUF$/i.test(
      row.catalog.model_name
    )
  )
  const keep = pair.length === 2 ? pair : recommended.slice(0, 2)
  const options = [
    ...keep,
    ...editions.filter((edition) =>
      keep.some((row) => row.position === edition.position)
    ),
  ]
  if (
    recommendationCards(options).length !== 2 ||
    (all.some((row) => row.key === pickedKey) &&
      !options.some((row) => row.key === pickedKey))
  )
    return fallback
  return { recommended: keep, options, strata }
}
