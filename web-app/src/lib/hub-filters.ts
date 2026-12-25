/**
 * Pure filtering / sorting / persistence logic for the Hub model list.
 *
 * Kept free of React and of the DOM so the behaviour can be unit-tested
 * without rendering: `HubFilters.tsx` only renders the controls and forwards
 * state changes here.
 */

import { hubEngine, type HubEngineId } from '@/lib/hub-model-engines'
import { isManagedProvider, managedEngines } from '@/lib/managed-engines'
import {
  estimateFit,
  modelFormat,
  parseFileSizeToBytes,
  pickDownloadQuant,
  pickListedQuant,
  quantFit,
  type ModelFormat,
} from '@/lib/model-card'
import { getMlxTotalFileSize, getTotalDownloadFileSize } from '@/lib/models'
import type { CatalogModel } from '@/services/models/types'
import type { SplashFormat } from '@atomic-chat/core/contracts'

export type HubSortKey = 'recommended' | 'likes' | 'downloads' | 'last-modified'

export const SPLASH_HUB_FORMATS = {
  gguf: 'GGUF',
  mlx: 'MLX',
  'atomic-prism': 'PrismML',
  modelopt: 'Model Optimizer',
  'compressed-tensors': 'Compressed Tensors',
  original: 'Safetensors',
} as const satisfies Record<SplashFormat | 'atomic-prism', string>

type SplashHubFormat = keyof typeof SPLASH_HUB_FORMATS

export function parseSplashHubFormat(value: unknown): SplashHubFormat | undefined {
  if (
    typeof value !== 'string' ||
    !Object.prototype.hasOwnProperty.call(SPLASH_HUB_FORMATS, value)
  ) return
  return value as SplashHubFormat
}

export const HUB_SORT_KEYS: readonly HubSortKey[] = [
  'recommended',
  'likes',
  'downloads',
  'last-modified',
]

export type HubFilterState = {
  /** The UI keeps exactly one active model format. */
  formats: ModelFormat[]
  /**
   * Rows one engine runs (`modelEngineIds`), within its format. Like the format, kept for this
   * launch only (`hub-session.ts`) and never saved.
   */
  engine?: HubEngineId
  splashFormat?: SplashHubFormat
  sort: HubSortKey
  /** Hide entries that cannot fit the detected memory budget. */
  onlyFitting: boolean
  toolsOnly?: boolean
  /** Keep only uncensored / abliterated builds (see `isUncensoredModel`). */
  uncensored: boolean
}

export const DEFAULT_HUB_FILTERS: HubFilterState = {
  formats: ['gguf'],
  sort: 'recommended',
  onlyFitting: true,
  uncensored: false,
}

export const HUB_FILTERS_STORAGE_KEY = 'atomic_hub_filters_v1'

const ALL_FORMATS: readonly ModelFormat[] = [
  'gguf',
  'mlx',
  'vllm',
  'sglang',
  'tensorrt-llm',
  'atomic-prism',
  'foundry-local',
  'litert-lm',
  'geniex',
  'fastflowlm',
  'strata',
]

const isFormat = (value: unknown): value is ModelFormat =>
  ALL_FORMATS.includes(value as ModelFormat)

/** How the format filter names each format. */
export const HUB_FORMAT_LABELS: Record<ModelFormat, string> = {
  'gguf': 'GGUF',
  'mlx': 'MLX',
  'vllm': 'vLLM',
  'sglang': 'SGLang',
  'tensorrt-llm': 'TensorRT-LLM',
  'atomic-prism': 'PrismML',
  'foundry-local': 'Foundry Local',
  'litert-lm': 'LiteRT-LM',
  'geniex': 'GenieX',
  'fastflowlm': 'FastFlowLM',
  strata: 'Strata',
}

/** What a linked safetensors checkpoint reads as where no managed engine is offered: no Hub format. */
export const SAFETENSORS_FORMAT_LABEL = 'Safetensors'

/** Whether the format is a managed engine's (its provider id): a safetensors checkpoint's. */
export function isManagedFormat(format: ModelFormat | undefined): boolean {
  return isManagedProvider(format)
}

/**
 * The formats this machine can use: GGUF everywhere, MLX on Apple Silicon, each managed engine
 * where its provider is shown and a card is new enough (`useManagedHubStates()[…].hub.visible`),
 * in registry order — vLLM, SGLang, TensorRT-LLM — then PrismML where its provider is shown
 * (`usePrismHubVisible()`): the core hides it where PrismML publishes no build. Foundry Local last,
 * exactly where its provider is shown (change add-foundry-local): the core registers it only on the
 * hosts it runs on, and the format never becomes the default. LiteRT-LM after it, by the same rule
 * (change add-litert-lm-runtime), and GenieX after that (change add-geniex-runtime).
 */
export function hubFormats(options: {
  mlx: boolean
  managed: readonly string[]
  prism?: boolean
  foundryLocal?: boolean
  liteRtLm?: boolean
  geniex?: boolean
  fastFlowLm?: boolean
  strata?: boolean
}): ModelFormat[] {
  return [
    'gguf',
    ...(options.mlx ? (['mlx'] as const) : []),
    ...managedEngines()
      .map((engine) => engine.id)
      .filter((id): id is ModelFormat => options.managed.includes(id) && isFormat(id)),
    ...(options.prism ? (['atomic-prism'] as const) : []),
    ...(options.foundryLocal ? (['foundry-local'] as const) : []),
    ...(options.liteRtLm ? (['litert-lm'] as const) : []),
    ...(options.geniex ? (['geniex'] as const) : []),
    ...(options.fastFlowLm ? (['fastflowlm'] as const) : []),
    ...(options.strata ? (['strata'] as const) : []),
  ]
}

/** The `engine` search parameter of `/hub/`: a format name, anything else is ignored. */
export function parseHubEngine(value: unknown): ModelFormat | undefined {
  return isFormat(value) ? value : undefined
}

const isSortKey = (value: unknown): value is HubSortKey =>
  typeof value === 'string' && HUB_SORT_KEYS.includes(value as HubSortKey)

/**
 * Coerce anything (parsed JSON, legacy shape, garbage) into a valid state. A format this machine
 * does not offer (`available`) reads as GGUF; the stored value is left alone, so a TensorRT-LLM
 * filter comes back once the provider is there.
 */
export function normalizeHubFilters(
  raw: unknown,
  available: readonly ModelFormat[] = ALL_FORMATS
): HubFilterState {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_HUB_FILTERS }
  const value = raw as Record<string, unknown>

  const selectedFormat = Array.isArray(value.formats)
    ? value.formats.find(isFormat)
    : undefined
  const formats = [
    selectedFormat && available.includes(selectedFormat)
      ? selectedFormat
      : DEFAULT_HUB_FILTERS.formats[0],
  ]

  // Splash can narrow its own formats while keeping the previous format for other engines.
  const engine = hubEngine(value.engine)
  return {
    formats,
    ...(engine?.id === 'splash' && {
      engine: 'splash' as const,
      splashFormat: parseSplashHubFormat(value.splashFormat),
    }),
    ...(engine && engine.format === formats[0] ? { engine: engine.id } : {}),
    sort: isSortKey(value.sort) ? value.sort : DEFAULT_HUB_FILTERS.sort,
    ...(value.toolsOnly === true && { toolsOnly: true }),
    onlyFitting:
      typeof value.onlyFitting === 'boolean'
        ? value.onlyFitting
        : DEFAULT_HUB_FILTERS.onlyFitting,
    uncensored:
      typeof value.uncensored === 'boolean'
        ? value.uncensored
        : DEFAULT_HUB_FILTERS.uncensored,
  }
}

export function serializeHubFilters(state: HubFilterState): string {
  return JSON.stringify({
    formats: state.formats,
    sort: state.sort,
    onlyFitting: state.onlyFitting,
    ...(state.toolsOnly && { toolsOnly: true }),
    uncensored: state.uncensored,
  })
}

export function readHubFilters(storage?: Storage | null): HubFilterState {
  const ls = storage ?? safeLocalStorage()
  if (!ls) return { ...DEFAULT_HUB_FILTERS }
  try {
    const raw = ls.getItem(HUB_FILTERS_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_HUB_FILTERS }
    // Sort and the toggles come back; the format and the engine do not — the Hub opens on GGUF on
    // every launch (`hub-session.ts` keeps what was picked within one launch).
    return {
      ...normalizeHubFilters(JSON.parse(raw)),
      formats: [...DEFAULT_HUB_FILTERS.formats],
      engine: undefined,
    }
  } catch {
    return { ...DEFAULT_HUB_FILTERS }
  }
}

export function writeHubFilters(
  state: HubFilterState,
  storage?: Storage | null
): void {
  const ls = storage ?? safeLocalStorage()
  if (!ls) return
  try {
    ls.setItem(HUB_FILTERS_STORAGE_KEY, serializeHubFilters(state))
  } catch (error) {
    console.warn('[hub-filters] Failed to persist filter state:', error)
  }
}

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null
    return window.localStorage
  } catch {
    return null
  }
}

/**
 * Download size of the entry as shown on its row: the whole safetensors set
 * for MLX; for GGUF the quant the download panel opens on (the house default,
 * else the median) plus its mmproj companion.
 */
export function modelDownloadSizeText(
  model: CatalogModel,
  quant = pickListedQuant(model)
): string | undefined {
  return model.is_mlx
    ? getMlxTotalFileSize(model)
    : getTotalDownloadFileSize(model, quant)
}

/** A curated on-demand file plan can offer a smaller runnable quant on this device. */
export function listedDeviceQuant(model: CatalogModel, budgetBytes: number) {
  return model.quants?.some((q) => q.residentWeightBytes)
    ? pickDownloadQuant(model, budgetBytes)
    : pickListedQuant(model)
}

/**
 * Does this model fit the memory budget? A zero/unknown budget means the
 * hardware probe has not resolved yet — never hide anything in that case.
 */
export function modelFitsBudget(
  model: CatalogModel,
  budgetBytes: number
): boolean {
  if (!budgetBytes) return true
  const quant = listedDeviceQuant(model, budgetBytes)
  if (!model.is_mlx && quant) return quantFit(model, quant, budgetBytes) !== 'no'
  const sizeBytes = parseFileSizeToBytes(modelDownloadSizeText(model))
  return estimateFit(sizeBytes, budgetBytes) !== 'no'
}

export function filterByFormats(
  models: readonly CatalogModel[],
  formats: readonly ModelFormat[]
): CatalogModel[] {
  // An empty selection is a UI dead end (nothing could ever match), so treat
  // it the same as "everything selected".
  if (formats.length === 0) return [...models]
  const allowed = new Set(formats)
  // A managed checkpoint is one for every managed engine: any managed format takes it.
  const managedFormat = formats.find(isManagedFormat)
  return models.filter((model) => allowed.has(modelFormat(model, managedFormat)))
}

const timestamp = (value?: string): number => {
  if (!value) return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Sort a list of models.
 *
 * `recommended` keeps the incoming order, which is the relevance ranking
 * already produced by `model-search.ts` (or the curated `order` for staff
 * picks) — re-sorting it here would throw that work away.
 */
export function sortModels(
  models: readonly CatalogModel[],
  sort: HubSortKey
): CatalogModel[] {
  const next = [...models]
  switch (sort) {
    case 'likes':
      return next.sort((a, b) => (b.likes ?? 0) - (a.likes ?? 0))
    case 'downloads':
      return next.sort((a, b) => (b.downloads ?? 0) - (a.downloads ?? 0))
    case 'last-modified':
      return next.sort(
        (a, b) =>
          timestamp(b.last_modified ?? b.created_at) -
          timestamp(a.last_modified ?? a.created_at)
      )
    case 'recommended':
    default:
      return next
  }
}

/**
 * Words Hugging Face repos use for builds with the refusals trained or ablated
 * out. Both are needed: abliterated repos rarely also say "uncensored".
 */
export const UNCENSORED_TERMS = ['uncensored', 'abliterated'] as const

const UNCENSORED_PATTERN = new RegExp(UNCENSORED_TERMS.join('|'), 'i')

/** Judged on the repo id, the one place these builds reliably say so. */
export function isUncensoredModel(model: Pick<CatalogModel, 'model_name'>): boolean {
  return UNCENSORED_PATTERN.test(model.model_name)
}

/**
 * Hugging Face queries for the long-tail fallback. With the uncensored filter
 * on, each term is appended to the user's query out of sight, one request per
 * term — so even an empty search box finds uncensored builds.
 */
export function huggingFaceQueries(
  query: string,
  uncensored: boolean
): string[] {
  const trimmed = query.trim()
  if (!uncensored) return trimmed ? [trimmed] : []
  // HF matches every word, so stacking a second term would only narrow it.
  if (UNCENSORED_PATTERN.test(trimmed)) return [trimmed]
  return UNCENSORED_TERMS.map((term) => `${trimmed} ${term}`.trim())
}

/** Are there any like counts at all? Drives whether the sort option shows. */
export function hasLikeData(models: readonly CatalogModel[]): boolean {
  return models.some((model) => (model.likes ?? 0) > 0)
}

export type ApplyHubFiltersOptions = {
  /** Memory budget in bytes; 0 disables the fit filter. */
  budgetBytes?: number
  /** Allows callers without reliable size data to bypass the fit filter. */
  applyFitFilter?: boolean
}

/** Full pipeline: format, uncensored and optional fit filters, then sort. */
export function applyHubFilters(
  models: readonly CatalogModel[],
  state: HubFilterState,
  options: ApplyHubFiltersOptions = {}
): CatalogModel[] {
  const { budgetBytes = 0, applyFitFilter = true } = options

  let result = filterByFormats(models, state.formats)

  if (state.uncensored) {
    result = result.filter(isUncensoredModel)
  }

  if (applyFitFilter && state.onlyFitting && budgetBytes > 0) {
    result = result.filter((model) => modelFitsBudget(model, budgetBytes))
  }

  return sortModels(result, state.sort)
}

/** Human-readable memory budget for the "based on this device" hint. */
export function formatMemoryBudget(budgetBytes: number): string | undefined {
  if (!budgetBytes || budgetBytes <= 0) return undefined
  return `${(budgetBytes / 1024 ** 3).toFixed(2)} GB`
}
