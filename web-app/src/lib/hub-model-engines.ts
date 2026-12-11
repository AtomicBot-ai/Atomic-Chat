/**
 * The engines a Hub row can run on: the Engine filter's options and the Engines column.
 *
 * Each engine reads one Hub format, so picking an engine narrows the list to that format first.
 * This is catalog-level routing only: whether a model actually runs is still the download card's
 * verdict (fit, the core's managed and Foundry checks), never the file format's.
 */

import { invoke } from '@tauri-apps/api/core'
import { atomicEngineCards, atomicEngineDiscoveryCards } from '@/services/models/hf-catalog'
import { parseHubFileUrl } from '@/lib/model-setup'
import { getProviderTitle } from '@/lib/utils'
import { isManagedProvider } from '@/lib/managed-engines'
import { modelFormat, type ModelFormat } from '@/lib/model-card'
import type { CatalogModel } from '@/services/models/types'

export const HUB_ENGINES = [
  { id: 'llamacpp-upstream', format: 'gguf' },
  { id: 'llamacpp', format: 'gguf' },
  { id: 'mlx', format: 'mlx' },
  { id: 'atomic-prism', format: 'atomic-prism' },
  { id: 'vllm', format: 'vllm' },
  { id: 'sglang', format: 'sglang' },
  { id: 'tensorrt-llm', format: 'tensorrt-llm' },
  { id: 'foundry-local', format: 'foundry-local' },
  { id: 'litert-lm', format: 'litert-lm' },
  { id: 'geniex', format: 'geniex' },
  { id: 'fastflowlm', format: 'fastflowlm' },
  { id: 'atomic-engine', format: 'gguf' },
  { id: 'strata', format: 'strata' },
  { id: 'splash', format: null },
] as const satisfies readonly { id: string; format: ModelFormat | null }[]

export type HubEngine = (typeof HUB_ENGINES)[number]
export type HubEngineId = HubEngine['id']

export const hubEngine = (id: unknown): HubEngine | undefined =>
  HUB_ENGINES.find((engine) => engine.id === id)

/** The engine's name as the rest of the app shows it (`getProviderTitle`). */
export const hubEngineLabel = (id: HubEngineId): string => getProviderTitle(id)

function modelRepo(model: CatalogModel) {
  return model.model_name.includes('/')
    ? model.model_name
    : model.developer + '/' + model.model_name
}

export function atomicEngineCard(model: CatalogModel) {
  return atomicEngineDiscoveryCards().get(modelRepo(model).toLowerCase())
}

export const checkAtomicEngineModel = (modelId: string) =>
  invoke<{ quants: string[] }>('atomic_core_call', {
    method: 'POST',
    path: '/models/atomic-engine/check',
    body: { model_id: modelId },
  })

export function isAtomicEngineFile(model: CatalogModel, url: string) {
  const source = parseHubFileUrl(url)
  const card = atomicEngineCards().get(modelRepo(model).toLowerCase())
  return (
    !!source &&
    card?.model_name.toLowerCase() === source.repo.toLowerCase() &&
    !!card.quants?.some((q) => parseHubFileUrl(q.path)?.file === source.file)
  )
}

/** Bonsai's packing only PrismML's llama.cpp runs, although the files are GGUF. */
const PRISM_NAME = /prism[- ]?ml|bonsai/i
const PRISM_QUANT = /(?:PQ2_0|PTQ1_0)/i

export function isPrismGguf(name: string, file: string) {
  return PRISM_NAME.test(name) || PRISM_QUANT.test(file)
}

/**
 * The engines that may run `model`, listed under `format` (the format the Hub shows). A managed
 * checkpoint is one for every managed engine, so it reads as the managed format on screen.
 */
export function modelEngineIds(
  model: CatalogModel,
  format?: ModelFormat
): HubEngineId[] {
  const existing = nativeModelEngineIds(model, format)
  return model.splashProfiles?.length || model.splashBindings?.length || model.splashCandidate
    ? [...existing, 'splash']
    : existing
}

function nativeModelEngineIds(
  model: CatalogModel,
  format?: ModelFormat
): HubEngineId[] {
  if (model.is_foundry_local) return ['foundry-local']
  if (model.is_litert_lm) return ['litert-lm']
  if (model.is_geniex) return ['geniex']
  if (model.strata) return ['strata']
  if (model.fastflowlm || model.is_fastflowlm) return ['fastflowlm']
  if (model.is_managed) {
    const engine = hubEngine(
      isManagedProvider(format) ? format : model.managed?.curatedBy
    )
    return engine && isManagedProvider(engine.id) ? [engine.id] : []
  }
  if (modelFormat(model) === 'mlx') return ['mlx']
  if (format === 'atomic-prism') return ['atomic-prism']
  const files = (model.quants ?? [])
    .map((quant) => `${quant.model_id} ${quant.path}`)
    .join(' ')
  if (isPrismGguf(`${model.model_name} ${model.developer ?? ''}`, files)) {
    return ['atomic-prism']
  }
  if (
    model.quants?.length ||
    model.library_name?.toLowerCase() === 'gguf' ||
    /gguf/i.test(model.model_name)
  ) {
    return atomicEngineCard(model)
      ? ['llamacpp-upstream', 'llamacpp', 'atomic-engine']
      : ['llamacpp-upstream', 'llamacpp']
  }
  return []
}
