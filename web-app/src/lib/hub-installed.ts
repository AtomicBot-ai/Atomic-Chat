/**
 * "Installed on this device" list for the Hub.
 *
 * The Hub renders `CatalogModel` rows, but what is actually on disk is known
 * only to the provider registry: a model reaches it without ever appearing in
 * the curated catalog — a long-tail Hugging Face download, a manually imported
 * GGUF, or a local scan of LM Studio / Ollama / the HF cache. Filtering the
 * catalog down to installed entries therefore cannot show those models at all,
 * so the list is built from the installed models and merely *enriched* from the
 * catalog when an entry claims them.
 *
 * Kept free of React so the matching rules can be unit-tested directly.
 */

import { EMBEDDING_MODEL_ID } from '@/constants/models'
import { alternateAtomicModelId } from './atomic-engine-model-id'
import { managedEngines } from '@/lib/managed-engines'
import { sanitizeModelId } from '@/lib/utils'
import type { CatalogModel } from '@/services/models/types'
import type { SplashBinding } from '@atomic-chat/core/contracts'

/**
 * Every llama.cpp provider registers downloads: the fork, the upstream build
 * and PrismML (Bonsai files the core set up, listed only there). Upstream
 * first — shared ids resolve to the default engine, not the TurboQuant fork
 * (which may even be deactivated on fresh installs).
 */
export const LLAMACPP_PROVIDERS = [
  'llamacpp-upstream',
  'llamacpp',
  'atomic-prism',
] as const
export const MLX_PROVIDER = 'mlx'
/**
 * Foundry Local variants (change add-foundry-local): their own folders under
 * `<data>/foundry-local/models`, listed by variant id. Kept apart from the GGUF and MLX ids.
 */
export const FOUNDRY_LOCAL_PROVIDER = 'foundry-local'
/**
 * LiteRT-LM variants (change add-litert-lm-runtime): their own folders under
 * `<data>/litert-lm/models`, listed by variant id, apart from every other provider's ids.
 */
export const LITERT_LM_PROVIDER = 'litert-lm'
/**
 * GenieX models (change add-geniex-runtime): their own folders under `<data>/geniex/models`,
 * a GGUF by its model id, an AI Hub bundle by its variant id, apart from every other provider's ids.
 */
export const GENIEX_PROVIDER = 'geniex'
/** Every provider whose models the GGUF and MLX rows of the Hub may claim. */
export const LOCAL_PROVIDERS = [...LLAMACPP_PROVIDERS, MLX_PROVIDER] as const
/**
 * Models of the managed engines' shared store (change `add-tensorrt-llm-model-hub`, design D8;
 * change `add-vllm-runtime`, design D4): every managed provider lists each under its repository, as
 * `model.yml` names it, so one model is listed by every installed engine and shown here once. Kept
 * apart from the GGUF and MLX ids, so a GGUF entry can never claim one that happens to be spelled
 * alike.
 */
export function managedProviderIds(): string[] {
  return managedEngines().map((engine) => engine.id)
}

/**
 * The MLX engine sanitizes ids with its own rules (dots survive, spaces become
 * `-`), unlike `sanitizeModelId` which would collapse `.` into `_`. Mirrors
 * `MlxModelDownloadAction`.
 */
export const sanitizeMlxId = (id: string): string =>
  id.replace(/\s+/g, '-').replace(/[^a-zA-Z0-9\-_./]/g, '')

type InstalledKind =
  | 'gguf'
  | 'mlx'
  | 'managed'
  | 'foundry-local'
  | 'litert-lm'
  | 'geniex'
  | 'fastflowlm'
  | 'strata'
type InstalledModel = { model: Model; kind: InstalledKind }

/**
 * Installed local models keyed by provider model id. The same id can be
 * registered by more than one provider (the fork and the upstream build see the
 * same file); the first occurrence wins so the Hub lists one row.
 */
function collectLocalModels(providers: readonly ModelProvider[]): {
  local: Map<string, InstalledModel>
  managed: Map<string, InstalledModel>
  foundry: Map<string, InstalledModel>
  liteRt: Map<string, InstalledModel>
  geniex: Map<string, InstalledModel>
  fastFlowLm: Map<string, InstalledModel>
  strata: Map<string, InstalledModel>
} {
  const local = new Map<string, InstalledModel>()
  const managed = new Map<string, InstalledModel>()
  const foundry = new Map<string, InstalledModel>()
  const liteRt = new Map<string, InstalledModel>()
  const geniex = new Map<string, InstalledModel>()
  const fastFlowLm = new Map<string, InstalledModel>()
  const strata = new Map<string, InstalledModel>()

  const add = (
    out: Map<string, InstalledModel>,
    models: readonly Model[],
    kind: InstalledKind
  ) => {
    for (const model of models) {
      // The embedding model is an app-internal download for retrieval, not
      // something the Hub can offer a chat with; a decision model lists under
      // the Decision category.
      if (model.embedding || model.decision || model.id === EMBEDDING_MODEL_ID)
        continue
      if (out.has(model.id)) continue
      out.set(model.id, { model, kind })
    }
  }

  const modelsOf = (name: string) =>
    providers.find((provider) => provider.provider === name)?.models ?? []

  for (const name of LLAMACPP_PROVIDERS) add(local, modelsOf(name), 'gguf')
  add(local, modelsOf(MLX_PROVIDER), 'mlx')
  for (const name of managedProviderIds()) add(managed, modelsOf(name), 'managed')
  add(foundry, modelsOf(FOUNDRY_LOCAL_PROVIDER), 'foundry-local')
  add(liteRt, modelsOf(LITERT_LM_PROVIDER), 'litert-lm')
  add(geniex, modelsOf(GENIEX_PROVIDER), 'geniex')
  add(fastFlowLm, modelsOf('fastflowlm'), 'fastflowlm')

  add(strata, modelsOf('strata').filter((model) => !!model.strata), 'strata')

  return { local, managed, foundry, liteRt, geniex, fastFlowLm, strata }
}

/**
 * Provider model ids one GGUF quant would register under once downloaded.
 * Downloads register either the bare id or a developer-prefixed one, so both
 * spellings count as a match.
 */
export function quantModelIds(
  entry: { developer?: string },
  quantModelId: string
): string[] {
  const prefix = entry.developer && !quantModelId.includes('/') ? `${entry.developer}/` : ''
  const registered = prefix + sanitizeModelId(quantModelId)
  const alternate = alternateAtomicModelId(registered)
  // Index 1 is also the id used by Prism setup. Preserve it for bare ids.
  const ids = [quantModelId, registered]
  if (alternate && alternate !== quantModelId) ids.push(alternate)
  return ids
}

/** Provider model ids an MLX repo would register under once downloaded. */
export function mlxModelIds(entry: CatalogModel): string[] {
  const prefix = entry.developer ? `${entry.developer}/` : ''
  const shortName = entry.model_name.split('/').pop() ?? entry.model_name
  const id = sanitizeMlxId(shortName)
  return [id, `${prefix}${id}`]
}

/**
 * Provider model ids a catalog entry would produce once downloaded.
 */
function candidateIds(entry: CatalogModel): string[] {
  if (entry.is_managed) return [entry.model_name]
  if (entry.is_mlx) return mlxModelIds(entry)

  return (entry.quants ?? []).flatMap((quant) =>
    quantModelIds(entry, quant.model_id)
  )
}

/** Where an installed model actually lives: the id and the provider owning it. */
export type InstalledModelLocation = { modelId: string; provider: string }

/** The catalog describes a new install. Both v5 runtimes have older builds without tools. */
export function withInstalledAtomicTools(
  card: CatalogModel,
  providers: readonly ModelProvider[]
): CatalogModel {
  if (card.atomicRuntime !== 'nemochonk' && card.atomicRuntime !== 'muse-glimmer') return card
  const ids = candidateIds(card)
  const installed = providers.find((p) => p.provider === 'atomic-engine')
    ?.models.filter((model) => ids.includes(model.id))
  if (!installed?.length) return card
  const tools = installed.some((model) => model.capabilities?.includes('tools'))
  // Muse's old and new summaries promise different tool and context support.
  // Let the table use its generic purpose when the installed build disagrees.
  if (card.atomicRuntime === 'muse-glimmer' && tools !== card.tools)
    return { ...card, tools, description: '' }
  return { ...card, tools }
}

/**
 * The first local provider that carries any of `ids`, together with the id it
 * registered. Deleting a model needs both: `models().deleteModel` dispatches on
 * the provider, and the id the engine knows is not always the catalog's
 * spelling of it.
 *
 * `llamacpp` and `llamacpp-upstream` share one models directory, so a file
 * registered by both is removed once regardless of which one answers here.
 */
export function findInstalledLocalModel(
  providers: readonly ModelProvider[],
  ids: readonly string[],
  providerNames: readonly string[] = LOCAL_PROVIDERS
): InstalledModelLocation | null {
  for (const name of providerNames) {
    const provider = providers.find((entry) => entry.provider === name)
    if (!provider) continue
    const match = provider.models.find((model) => ids.includes(model.id))
    if (match) return { modelId: match.id, provider: name }
  }
  return null
}

/**
 * Row for an installed model the catalog does not carry. The single synthesized
 * quant is what `DownloadOptionsSelect` reads to recognise the model as present
 * and offer "New chat" instead of a download.
 */
function synthesizeEntry(id: string, installed: InstalledModel): CatalogModel {
  const [owner, ...rest] = id.split('/')
  const developer = rest.length > 0 ? owner : undefined

  const base: CatalogModel = {
    model_name: id,
    description: '',
    downloads: 0,
    developer,
    is_mlx: installed.kind === 'mlx',
  }

  // A variant on disk: the card offers "New chat" and delete for it, nothing else.
  if (installed.kind === 'foundry-local') {
    return {
      model_name: `foundry-local/${id}`,
      description: '',
      downloads: 0,
      is_foundry_local: true,
      foundry_local: {
        origin: 'installed',
        model_id: id,
        name: installed.model.name || id,
        summary: '',
        license: null,
        variants: [],
      },
    }
  }

  if (installed.kind === 'litert-lm') {
    return {
      model_name: `litert-lm/${id}`,
      description: '',
      downloads: 0,
      is_litert_lm: true,
      litert_lm: {
        origin: 'installed',
        model_id: id,
        name: installed.model.name || id,
        summary: '',
        license: null,
        repo: '',
        revision: '',
        gated: false,
        variants: [],
      },
    }
  }

  if (installed.kind === 'strata')
    return {
      model_name: `strata/${id}`,
      description: installed.model.name ?? id,
      downloads: 0,
      strata: installed.model.strata,
    }
  if (installed.kind === 'fastflowlm')
    return {
      ...base,
      model_name: `fastflowlm/${id}`,
      description: installed.model.name || id,
      is_fastflowlm: true,
    }

  if (installed.kind === 'geniex') {
    return {
      model_name: `geniex/${id}`,
      description: '',
      downloads: 0,
      is_geniex: true,
      geniex: {
        origin: 'installed',
        model_id: id,
        name: installed.model.name || id,
        summary: '',
        license: null,
      },
    }
  }

  // The id is the Hugging Face repository: the card reads its README and asks the core again.
  if (installed.kind === 'managed') {
    return {
      ...base,
      is_managed: true,
      readme: `https://huggingface.co/${id}/resolve/main/README.md`,
    }
  }

  if (installed.kind === 'mlx') return base

  return {
    ...base,
    num_quants: 1,
    quants: [{ model_id: id, path: installed.model.path ?? '', file_size: '' }],
  }
}

/**
 * The entries the installed list may enrich from: the curated catalog plus the
 * staff picks it does not index. A pick whose publisher the catalog does not
 * scrape (`owao/…`) is resolved from Hugging Face alone, and without it here
 * the very file onboarding downloaded lists as a bare row named after the file
 * — no README, no context length, a parameter count guessed from the name.
 */
export function withStaffPicks(
  catalog: readonly CatalogModel[],
  picks: readonly CatalogModel[]
): CatalogModel[] {
  const indexed = new Set(
    catalog.map((entry) => entry.model_name.toLowerCase())
  )
  return [
    ...catalog,
    ...picks.filter((pick) => !indexed.has(pick.model_name.toLowerCase())),
  ]
}

/**
 * Every model installed locally, as Hub rows: the catalog entry when one claims
 * the installed id (so its quant list, README and stats stay available), a
 * synthesized entry otherwise.
 */
export function collectInstalledModels(
  catalog: readonly CatalogModel[],
  providers: readonly ModelProvider[]
): CatalogModel[] {
  const { local, managed, foundry, liteRt, geniex, fastFlowLm, strata } =
    collectLocalModels(providers)
  const splash =
    providers
      .find(({ provider }) => provider === 'splash')
      ?.models.flatMap(({ splash }) => (splash ? [splash] : [])) ?? []
  if (
    local.size === 0 &&
    managed.size === 0 &&
    foundry.size === 0 &&
    liteRt.size === 0 &&
    geniex.size === 0 &&
    fastFlowLm.size === 0 &&
    strata.size === 0 &&
    splash.length === 0
  ) {
    return []
  }

  const claimed = { local: new Set<string>(), managed: new Set<string>() }
  const rows: CatalogModel[] = []
  const splashByOwner = new Map<string, SplashBinding[]>()
  const key = (provider: string, modelId: string) =>
    JSON.stringify([provider === 'llamacpp' ? 'llamacpp-upstream' : provider, modelId])
  for (const binding of splash) {
    const owner = key(binding.owner.provider, binding.owner.model_id)
    const bindings = splashByOwner.get(owner) ?? []
    bindings.push(binding)
    splashByOwner.set(owner, bindings)
  }
  const registeredOwners = new Set<string>()
  if (splashByOwner.size) {
    for (const { provider, models } of providers) {
      for (const { id } of models) {
        const owner = key(provider, id)
        if (splashByOwner.has(owner)) registeredOwners.add(owner)
      }
    }
  }
  const attach = (row: CatalogModel, ids: string[], engines: readonly string[]) => {
    if (!registeredOwners.size) return row
    const matches = ids.flatMap((id) =>
      engines.flatMap((engine) => {
        const owner = key(engine, id)
        if (!registeredOwners.delete(owner)) return []
        const bindings = splashByOwner.get(owner) ?? []
        splashByOwner.delete(owner)
        return bindings
      })
    )
    return matches.length ? { ...row, splashBindings: matches } : row
  }

  for (const entry of catalog) {
    // A Foundry Local, LiteRT-LM or GenieX model is never claimed by a catalog entry: it is listed
    // by its own row.
    if (
      entry.is_foundry_local ||
      entry.is_litert_lm ||
      entry.is_geniex ||
      entry.strata ||
      entry.fastflowlm ||
      entry.is_fastflowlm
    )
      continue
    const [installed, taken] = entry.is_managed
      ? [managed, claimed.managed]
      : [local, claimed.local]
    const matches = candidateIds(entry).filter((id) => installed.has(id))
    if (matches.length === 0) continue
    for (const id of matches) taken.add(id)
    const row = entry.is_managed ? entry : attach(entry, matches, LOCAL_PROVIDERS)
    const tools = matches.some((id) => installed.get(id)?.model.capabilities?.includes('tools'))
    rows.push(tools || entry.tools ? { ...row, tools } : row)
  }

  for (const [installed, taken] of [
    [local, claimed.local],
    [managed, claimed.managed],
    [foundry, new Set<string>()],
    [liteRt, new Set<string>()],
    [geniex, new Set<string>()],
    [fastFlowLm, new Set<string>()],
    [strata, new Set<string>()],
  ] as const) {
    for (const [id, model] of installed) {
      if (taken.has(id)) continue
      const engines = model.kind === 'gguf'
        ? LLAMACPP_PROVIDERS
        : model.kind === 'mlx'
          ? [MLX_PROVIDER]
          : model.kind === 'strata' ? ['strata'] : []
      const row = attach(synthesizeEntry(id, model), [id], engines)
      rows.push(model.model.capabilities?.includes('tools') ? { ...row, tools: true } : row)
    }
  }

  for (const splashBindings of splashByOwner.values()) {
    const binding = splashBindings[0]
    rows.push({
      model_name: binding.launch_id
        ? 'splash-owner:' + encodeURIComponent(key(binding.owner.provider, binding.owner.model_id))
        : binding.model_id,
      splashLibrary: { name: binding.model_id },
      description: binding.owner.model_id,
      downloads: 0,
      is_mlx: binding.owner.provider === 'mlx',
      splashBindings,
    })
  }
  return rows
}

/**
 * Narrow the installed list by the Hub search box. The catalog search index
 * cannot answer this — it knows nothing about synthesized entries — so it is a
 * plain substring match over the id and its developer.
 */
export function filterInstalledBySearch(
  models: readonly CatalogModel[],
  searchValue: string
): CatalogModel[] {
  const query = searchValue.trim().toLowerCase()
  if (query.length === 0) return [...models]
  return models.filter((model) =>
    [
      model.model_name, model.developer, model.displayName, model.splashLibrary?.name,
      ...model.splashBindings?.map(({ owner, variant_id }) => `${owner.model_id} ${variant_id}`) ?? [],
    ].join(' ').toLowerCase().includes(query)
  )
}
