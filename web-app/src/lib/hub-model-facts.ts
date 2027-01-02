/**
 * What a row of the Hub's local models table says about a model, from what the listing carries.
 *
 * Kept free of React so the table, its expanded row and the column sort read one set of numbers.
 * Nothing here fetches: a size the row does not know yet stays unknown until the card fetched for
 * it arrives.
 */

import { modelEngineIds, type HubEngineId } from '@/lib/hub-model-engines'
import { listedDeviceQuant, modelDownloadSizeText } from '@/lib/hub-filters'
import { estimateWeightBytes } from '@/lib/managed-engine/hub-feed'
import { isManagedProvider } from '@/lib/managed-engines'
import {
  deriveCapabilities,
  deriveParams,
  estimateFit,
  formatParamCount,
  modelFormat,
  parseFileSizeToBytes,
  quantFit,
  type Capability,
  type QuantFit,
  type ModelFormat,
} from '@/lib/model-card'
import { foundryLocalOf } from '@/lib/foundry-local/hub'
import { liteRtLmOf } from '@/lib/litert-lm/hub'
import { geniexOf } from '@/lib/geniex/hub'
import { extractModelName } from '@/lib/models'
import { formatBytes } from '@/lib/utils'
import type { CatalogModel } from '@/services/models/types'
import type {
  StaffPick,
  StaffPickCategory,
} from '@/services/staff-picks-registry'

/** The name a row shows: a Foundry, LiteRT-LM or GenieX model's own, the pick's title, or the repo's. */
export function hubModelName(model: CatalogModel, pick?: StaffPick): string {
  const splashCard = model.splashProfiles?.find(({ card }) => 'title' in card)?.card
  return (
    foundryLocalOf(model)?.name ||
    liteRtLmOf(model)?.name ||
    geniexOf(model)?.name ||
    model.strata?.name ||
    model.fastflowlm?.name ||
    (model.is_fastflowlm ? model.description : undefined) ||
    pick?.title ||
    model.displayName ||
    (splashCard && 'title' in splashCard ? splashCard.title : undefined) ||
    model.splashLibrary?.name ||
    extractModelName(model.model_name) ||
    model.model_name
  )
}

/** The repository a Hub entry downloads from, as Hugging Face names it. */
export const hubRepoId = (model: CatalogModel): string =>
  model.model_name.includes('/')
    ? model.model_name
    : `${model.developer ? `${model.developer}/` : ''}${model.model_name}`

export type HubModelFacts = {
  /**
   * "9B"; from the name, or the safetensors listing's parameter counts. The table fills
   * in Hugging Face's own count for a name that carries none (`useHubModelParams`).
   */
  params?: string
  format: ModelFormat
  capabilities: Capability[]
  /** The representative download the row quotes ("5.2 GB"). */
  sizeText?: string
  sizeBytes?: number
  /**
   * The download card's memory estimate or its SSD streaming indicator.
   * Absent while the size or the memory reading is unknown, and for the
   * models whose fit is the core's verdict in the card: a managed engine's checkpoint, a
   * Foundry Local or LiteRT-LM variant.
   */
  fit?: QuantFit
  engines: HubEngineId[]
}

const liteRtCategories = (model: NonNullable<ReturnType<typeof liteRtLmOf>>): StaffPickCategory[] => [
  ...(model.vision ? (['vision'] as const) : []),
  ...(model.tools ? (['tools'] as const) : []),
  ...(model.reasoning ? (['reasoning'] as const) : []),
]

/** A GenieX model's abilities are what its list says (or, for Hugging Face, its projector): never its name. */
const geniexCategories = (model: NonNullable<ReturnType<typeof geniexOf>>): StaffPickCategory[] => [
  ...(model.vision ? (['vision'] as const) : []),
  ...(model.tools ? (['tools'] as const) : []),
  ...(model.reasoning ? (['reasoning'] as const) : []),
]

// Repository descriptions and staff picks can describe other runtimes.
function atomicCategories(model: CatalogModel): StaffPickCategory[] | undefined {
  if (model.atomicRuntime === 'nemochonk')
    return model.tools === true ? ['reasoning', 'tools'] : ['reasoning']
  if (model.atomicRuntime === 'muse-glimmer') return model.tools === true ? ['tools'] : []
}

export function hubModelSummary(model: CatalogModel, pick?: Pick<StaffPick, 'summary'>) {
  return atomicCategories(model) ? model.description : pick?.summary
}

/** Use declared capabilities. A repository name mentioning tools is not a declaration. */
export function hubSupportsTools({ model, pick }: {
  model: CatalogModel
  pick?: Pick<StaffPick, 'categories'>
}): boolean {
  return atomicCategories(model)?.includes('tools') ??
    model.strata?.capabilities.tools ??
    model.fastflowlm?.capabilities.tools ??
    liteRtLmOf(model)?.tools ??
    geniexOf(model)?.tools ??
    pick?.categories?.includes('tools') ??
    model.tools === true
}

export function hubModelFacts(
  model: CatalogModel,
  options: {
    /** The format the Hub shows: a managed checkpoint reads as it. */
    format?: ModelFormat
    budgetBytes: number
    categories?: readonly StaffPickCategory[]
  }
): HubModelFacts {
  const foundry = model.is_foundry_local ? model.foundry_local : undefined
  const liteRt = liteRtLmOf(model)
  const geniex = geniexOf(model)
  const managedWeights = model.is_managed
    ? estimateWeightBytes(model.managed?.parameters)
    : null
  const managedParams = model.is_managed
    ? Object.values(model.managed?.parameters ?? {}).reduce(
        (total, count) => total + count,
        0
      )
    : 0

  let sizeBytes: number | undefined
  let sizeText: string | undefined
  const quant = !model.is_mlx ? listedDeviceQuant(model, options.budgetBytes) : undefined
  if (model.strata) {
    sizeBytes = model.strata.requirements.download_bytes
    sizeText = formatBytes(sizeBytes)
  } else if (model.fastflowlm) {
    sizeBytes = model.fastflowlm.files.reduce((sum, file) => sum + file.size, 0)
    sizeText = formatBytes(sizeBytes)
  } else if (model.is_managed) {
    sizeBytes = managedWeights ?? undefined
    sizeText = sizeBytes ? formatBytes(sizeBytes) : undefined
  } else if (geniex) {
    // A GGUF's file with its projector, or this chip's bundle: what the card downloads.
    const files = geniex.gguf
      ? [geniex.gguf.file, ...(geniex.gguf.mmproj ? [geniex.gguf.mmproj] : [])]
      : (geniex.variants ?? []).slice(0, 1).map((variant) => variant.bundle)
    sizeBytes = files.length > 0 ? files.reduce((sum, file) => sum + file.size, 0) : undefined
    sizeText = sizeBytes ? formatBytes(sizeBytes) : undefined
  } else if (!foundry && !liteRt) {
    sizeText = modelDownloadSizeText(model, quant)
    sizeBytes = parseFileSizeToBytes(sizeText)
  }

  const verdictInCard =
    model.is_managed ||
    !!foundry ||
    !!liteRt ||
    !!geniex ||
    !!model.strata ||
    !!model.fastflowlm ||
    !!model.is_fastflowlm
  let fit: QuantFit | undefined
  if (!verdictInCard && sizeBytes && options.budgetBytes > 0) {
    fit = quant
      ? quantFit(model, quant, options.budgetBytes)
      : estimateFit(sizeBytes, options.budgetBytes)
  }

  return {
    params: formatParamCount(managedParams) ?? deriveParams(model),
    format: modelFormat(
      model,
      isManagedProvider(options.format) ? options.format : undefined
    ),
    // A LiteRT-LM model's are what its list says, never guessed from its name: a Hugging Face
    // model's are read from the file after download.
    capabilities: deriveCapabilities(
      model,
      model.strata
        ? [
            ...(model.strata.capabilities.vision ? ['vision' as const] : []),
            ...(model.strata.capabilities.tools ? ['tools' as const] : []),
            ...(model.strata.capabilities.reasoning ? ['reasoning' as const] : []),
          ]
        : model.fastflowlm
        ? [
            ...(model.fastflowlm.capabilities.tools ? ['tools' as const] : []),
            ...(model.fastflowlm.capabilities.reasoning
              ? ['reasoning' as const]
              : []),
          ]
        : liteRt
          ? liteRtCategories(liteRt)
          : geniex
            ? geniexCategories(geniex)
            : atomicCategories(model) ?? options.categories
    ),
    sizeText,
    sizeBytes,
    fit,
    engines: modelEngineIds(model, options.format),
  }
}

/** The order the table's sortable columns compare in; `undefined` sorts last either way. */
export type HubSortableColumn =
  | 'model'
  | 'parameters'
  | 'format'
  | 'downloadSize'
  | 'engines'

const parseScaled = (
  text: string | undefined,
  scale: Record<string, number>
): number | undefined => {
  const match = text?.match(/^(\d+(?:\.\d+)?)\s*([A-Z])?$/i)
  if (!match) return undefined
  return Number(match[1]) * (scale[(match[2] ?? '').toUpperCase()] ?? 1)
}

export function hubSortValue(
  name: string,
  facts: HubModelFacts,
  column: HubSortableColumn,
  engineLabel: (id: HubEngineId) => string
): string | number | undefined {
  switch (column) {
    case 'model':
      return name
    case 'parameters':
      return parseScaled(facts.params, { B: 1e9, M: 1e6 })
    case 'format':
      return facts.format
    case 'downloadSize':
      return facts.sizeBytes
    case 'engines':
      return facts.engines.map(engineLabel).join(', ') || undefined
  }
}
