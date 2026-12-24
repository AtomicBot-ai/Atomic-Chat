import {
  checkOnboardingSplash,
  splashCandidates,
  type SplashChoice,
} from './splash'
import type {
  FastFlowLmDefinition,
  StrataModelDescriptor,
} from '@atomic-chat/core/contracts'
import { parseFastFlowLmDescriptor } from '@atomic-chat/core/client'
import {
  curatedHubCard,
  catalogHubCard,
  hostFoundryLocalPlatform,
} from '@/lib/foundry-local/hub'
import { bundleGeniexCard, curatedGeniexCard } from '@/lib/geniex/hub'
import {
  curatedLiteRtLmCard,
  hfLiteRtLmCard,
  hostLiteRtLmPlatform,
} from '@/lib/litert-lm/hub'
import { parseHubFileUrl } from '@/lib/model-setup'
import { engineBuildCatalog } from '@/services/engine-builds/core'
import { fetchFastFlowLmModels } from '@/services/fastflowlm/catalog'
import {
  checkFastFlowLmModel,
  fastFlowLmAccelerators,
} from '@/services/fastflowlm/core'
import { fetchFoundryLocalList } from '@/services/foundry-local/curated'
import {
  checkFoundryLocalVariant,
  foundryLocalAccelerators,
} from '@/services/foundry-local/core'
import { fetchMicrosoftCatalog } from '@/services/foundry-local/microsoft-catalog'
import type {
  FoundryLocalHubModel,
  FoundryLocalHubVariant,
} from '@/services/foundry-local/types'
import { fetchGeniexList } from '@/services/geniex/curated'
import { checkGeniexModel, geniexAccelerators } from '@/services/geniex/core'
import type {
  GeniexDevice,
  GeniexHubModel,
  GeniexHubVariant,
} from '@/services/geniex/types'
import { LITERT_LM_NPUS } from '@/services/litert-lm/types'
import { fetchLiteRtLmList } from '@/services/litert-lm/curated'
import {
  checkLiteRtLmModel,
  liteRtLmAccelerators,
} from '@/services/litert-lm/core'
import { fetchHfLiteRtModels } from '@/services/litert-lm/huggingface'
import type {
  LiteRtLmHubModel,
  LiteRtLmHubVariant,
} from '@/services/litert-lm/types'
import { fetchStrataCatalog } from '@/services/strata/catalog'
import { flashNextDiskBytes } from './flash-next'
import { checkStrataModel } from '@/services/strata/core'

export type HardwareModel =
  | SplashChoice
  | {
      provider: 'strata'
      descriptor: StrataModelDescriptor
      simplePick?: boolean
    }
  | { provider: 'fastflowlm'; descriptor: FastFlowLmDefinition }
  | {
      provider: 'geniex'
      model: GeniexHubModel
      device?: GeniexDevice
      variant?: GeniexHubVariant
    }
  | {
      provider: 'litert-lm'
      model: LiteRtLmHubModel
      variant: LiteRtLmHubVariant
    }
  | {
      provider: 'foundry-local'
      model: FoundryLocalHubModel
      variant: FoundryLocalHubVariant
    }

export const hardwareProviders = [
  'fastflowlm',
  'geniex',
  'litert-lm',
  'foundry-local',
  'splash',
  'strata',
] as const
function gated(entry: HardwareModel) {
  switch (entry.provider) {
    case 'splash':
      return entry.gated
    case 'strata':
    case 'fastflowlm':
      return entry.descriptor.gated
    case 'litert-lm':
      return entry.model.gated
    case 'geniex':
      return entry.model.gguf?.gated ?? false
    case 'foundry-local':
      return false
  }
}

export function hardwareModelInfo(entry: HardwareModel) {
  switch (entry.provider) {
    case 'splash':
      return {
        id: entry.launchId ?? entry.plan.descriptor.model_id,
        name: entry.plan.name,
        bytes: entry.plan.files.reduce((sum, f) => sum + f.size, 0),
      }
    case 'strata':
      return {
        id: entry.descriptor.variant_id,
        name: entry.descriptor.name,
        bytes: entry.descriptor.requirements.download_bytes,
      }
    case 'fastflowlm':
      return {
        id: entry.descriptor.variant_id,
        name: entry.descriptor.name,
        bytes: entry.descriptor.files.reduce((sum, f) => sum + f.size, 0),
      }
    case 'geniex':
      return {
        id: entry.variant?.id ?? entry.model.model_id,
        name: entry.model.name,
        bytes:
          entry.variant?.bundle.size ??
          (entry.model.gguf?.file.size ?? 0) +
            (entry.model.gguf?.mmproj?.size ?? 0),
      }
    case 'litert-lm':
      return {
        id: entry.variant.id,
        name: entry.model.name,
        bytes: entry.variant.file.size,
      }
    case 'foundry-local':
      return {
        id: entry.variant.id,
        name: entry.model.name,
        bytes: entry.variant.size_bytes,
      }
  }
}

/** Repository and immutable revision carried by a standard Hugging Face snapshot path. */
export function snapshotWeightUrl(path?: string) {
  const match =
    /(?:^|\/)models--([^/]+?)--([^/]+)\/snapshots\/([0-9a-f]{40})\/(.+)$/i.exec(
      path?.replaceAll('\\', '/') ?? ''
    )
  if (!match) return undefined
  return `https://huggingface.co/${match[1]}/${match[2]}/resolve/${match[3]}/${match[4]!.split('/').map(encodeURIComponent).join('/')}`
}

export function matchesHardwareWeight(
  entry: HardwareModel,
  url: string,
  revision?: string,
  projectorUrl?: string,
  mlxWeights?: string[]
) {
  const file = parseHubFileUrl(url)
  if (!file) return false
  const matches = (
    repo: string,
    pin: string,
    path: string,
    candidate: ReturnType<typeof parseHubFileUrl> = file
  ) =>
    !!candidate &&
    candidate.repo.toLowerCase() === repo.toLowerCase() &&
    candidate.file === path &&
    (candidate.revision === pin ||
      (candidate.revision === 'main' && revision === pin))
  const projector = projectorUrl ? parseHubFileUrl(projectorUrl) : null
  if (mlxWeights) {
    if (entry.provider !== 'splash' || entry.plan.descriptor.format !== 'mlx')
      return false
    const weights = entry.plan.files.filter(
      (f) => f.group === 'target' && f.role === 'weight'
    )
    return (
      weights.length > 0 &&
      weights.length === mlxWeights.length &&
      weights.every(
        (f) =>
          f.source &&
          mlxWeights.some((url) =>
            matches(
              f.source!.repo,
              f.source!.revision,
              f.source!.path,
              parseHubFileUrl(url)
            )
          )
      )
    )
  }
  if (entry.provider === 'splash') {
    const { repo, revision: pin, weight, projector: vision } = entry.target
    return (
      !!weight &&
      matches(repo, pin, weight) &&
      (projectorUrl
        ? !!vision && matches(repo, pin, vision, projector)
        : entry.plan.descriptor.language_only)
    )
  }
  if (entry.provider === 'geniex' && entry.model.gguf) {
    const { repo, revision: pin, file: weight } = entry.model.gguf
    return (
      matches(repo, pin, weight.path) &&
      (!projectorUrl ||
        (!!entry.model.gguf.mmproj &&
          matches(repo, pin, entry.model.gguf.mmproj.path, projector)))
    )
  }
  if (entry.provider !== 'strata') return false
  const d = entry.descriptor
  function matchesInput(path: string | undefined, candidate: typeof file) {
    const input = d.files.find((f) => f.path === path)
    const source = d.sources.find((s) => s.id === input?.source)
    return (
      !!input &&
      source?.host === 'huggingface' &&
      matches(source.repo, source.revision, input.source_path, candidate)
    )
  }
  return (
    matchesInput(d.inputs.weights[0], file) &&
    (!projectorUrl || matchesInput(d.inputs.vision, projector))
  )
}

export function checkHardwareModel(entry: HardwareModel, installed = false) {
  switch (entry.provider) {
    case 'splash':
      return checkOnboardingSplash(entry)
    case 'strata':
      return checkStrataModel(
        installed
          ? { model_id: entry.descriptor.variant_id }
          : { descriptor: entry.descriptor }
      )
    case 'fastflowlm':
      return checkFastFlowLmModel(
        installed
          ? { model_id: entry.descriptor.variant_id }
          : { descriptor: parseFastFlowLmDescriptor(entry.descriptor) }
      )
    case 'geniex':
      return checkGeniexModel({
        device: entry.device ?? 'npu',
        plugin: entry.variant ? 'qairt' : 'llama_cpp',
        ...(entry.variant && {
          chip: entry.variant.chip,
          min_runtime_version: entry.variant.min_runtime_version,
        }),
      })
    case 'litert-lm':
      return checkLiteRtLmModel({
        backend: entry.variant.backend,
        ...(entry.variant.npu && { npu: entry.variant.npu }),
        min_runtime_version: entry.variant.min_runtime_version,
      })
    case 'foundry-local':
      return checkFoundryLocalVariant({
        device: entry.variant.device,
        execution_provider: entry.variant.execution_provider,
      })
  }
}

// The accelerator list is empty before the LiteRT runtime is installed. The
// model check identifies an Intel generation before checking for the build.
async function intelNpu() {
  const { installed, npu } = await liteRtLmAccelerators()
  if (installed || npu) return npu
  for (const generation of LITERT_LM_NPUS) {
    const verdict = await checkLiteRtLmModel({
      backend: 'npu',
      npu: generation,
    })
    if (verdict.verdict === 'engine-not-installed') return generation
  }
  return null
}

async function foundryNpuProviders() {
  const { accelerators, installed } = await foundryLocalAccelerators()
  // OpenVINO can advertise GPU/NPU on a GPU-only PC. Require separate NPU evidence.
  const supported = new Set(
    accelerators
      .filter((a) => a.device === 'npu')
      .map((a) => a.execution_provider)
  )
  if (
    (!installed ||
      accelerators.some((a) => a.execution_provider === 'openvino')) &&
    (await intelNpu().catch(() => null))
  )
    supported.add('openvino')
  if (!installed && IS_WINDOWS) {
    if (IS_ARM64 && (await geniexAccelerators().catch(() => null))?.chip)
      supported.add('qnn')
    if (
      !IS_ARM64 &&
      (await fastFlowLmAccelerators().catch(() => null))?.devices.some(
        (d) => d.generation === 'xdna2'
      )
    )
      supported.add('vitisai')
  }
  return supported
}

// Enumerate native artifacts only after the core identifies a matching device.
async function candidates(
  provider: HardwareModel['provider'],
  backend: string,
  weights: HardwareRecommendationRequest['weights']
): Promise<HardwareModel[]> {
  switch (provider) {
    case 'splash':
      return splashCandidates(weights.some((w) => !!w.projector))
    case 'strata':
      return (await fetchStrataCatalog()).flatMap(({ strata }) =>
        strata?.compatible_variants.includes(backend)
          ? [{ provider, descriptor: strata }]
          : []
      )
    case 'fastflowlm': {
      const probe = await fastFlowLmAccelerators()
      if (!probe.devices.some((d) => d.generation === 'xdna2')) return []
      return (await fetchFastFlowLmModels()).map((descriptor) => ({
        provider,
        descriptor,
      }))
    }
    case 'geniex': {
      const probe = await geniexAccelerators()
      if (!probe.chip && !probe.accelerators.some((a) => a.device === 'npu'))
        return []
      const { list } = await fetchGeniexList()
      return (list?.models ?? []).flatMap((item): HardwareModel[] => {
        if (item.kind === 'gguf')
          return item.gguf.devices.includes('npu') &&
            item.gguf.platforms.includes('win-arm64')
            ? [{ provider, model: curatedGeniexCard(item).geniex! }]
            : []
        const model = bundleGeniexCard(item).geniex!
        return (model.variants ?? [])
          .filter((v) => v.chip === probe.chip)
          .map((variant) => ({ provider, model, variant }))
      })
    }
    case 'litert-lm': {
      const npu = await intelNpu()
      if (!npu) return []
      const { list } = await fetchLiteRtLmList()
      if (!list) return []
      const platform = hostLiteRtLmPlatform()
      const cards = list.models.map(curatedLiteRtLmCard)
      if (
        !cards.some((c) =>
          c.litert_lm?.variants.some(
            (v) => v.npu === npu && v.platforms.includes(platform)
          )
        )
      ) {
        const discovered = await fetchHfLiteRtModels({
          orgs: list.huggingface.orgs,
          allowed: list.huggingface.backends[platform] ?? [],
          platform,
          curated: list.models,
        })
        cards.push(...discovered.models.map(hfLiteRtLmCard))
      }
      return cards.flatMap(({ litert_lm: model }) =>
        (model?.variants ?? [])
          .filter(
            (v) =>
              v.backend === 'npu' &&
              v.npu === npu &&
              v.platforms.includes(platform)
          )
          .map((variant) => ({ provider, model: model!, variant }))
      )
    }
    case 'foundry-local': {
      const supported = await foundryNpuProviders()
      if (!supported.size) return []
      const { list } = await fetchFoundryLocalList()
      if (!list) return []
      const platform = hostFoundryLocalPlatform()
      const cards = list.models.map(curatedHubCard)
      const catalog = await fetchMicrosoftCatalog({
        url: list.catalog.url,
        curated: list.models,
      })
      cards.push(...catalog.models.map(catalogHubCard))
      return cards.flatMap(({ foundry_local: model }) =>
        (model?.variants ?? [])
          .filter(
            (v) =>
              v.device === 'npu' &&
              supported.has(v.execution_provider) &&
              v.platforms.includes(platform)
          )
          .map((variant) => ({ provider, model: model!, variant }))
      )
    }
  }
}

type BuildCatalog = Awaited<ReturnType<typeof engineBuildCatalog>>
function canPrepare(
  verdict: string,
  provider: HardwareModel['provider'],
  build: BuildCatalog
) {
  if (verdict === 'ok' || verdict === 'accelerator-not-prepared') return true
  if (verdict === 'environment-not-ready') return provider === 'fastflowlm'
  if (!build.manifest || !build.host_backend_id) return false
  if (verdict === 'engine-not-installed') return true
  return (
    (verdict === 'requires-newer-engine' ||
      verdict === 'engine-update-required') &&
    build.manifest.tag !== build.active?.tag
  )
}

/** A saved model choice can outlive a driver, engine or external GPU. */
export async function hardwareChoiceAvailable(
  entry: HardwareModel,
  installed: boolean
) {
  const build = await engineBuildCatalog(entry.provider)
  const backend = build.active?.backend_id ?? build.host_backend_id
  if (!backend || (entry.provider === 'splash' && !build.host_backend_id))
    return false
  if (
    entry.provider === 'strata' &&
    !entry.descriptor.compatible_variants.includes(backend)
  )
    return false
  if (
    entry.provider === 'foundry-local' &&
    !(await foundryNpuProviders()).has(entry.variant.execution_provider)
  )
    return false
  if (entry.provider === 'geniex') {
    const probe = await geniexAccelerators()
    if (
      entry.variant
        ? entry.variant.chip !== probe.chip
        : !probe.chip && !probe.accelerators.some((a) => a.device === 'npu')
    )
      return false
  }
  const check = await checkHardwareModel(entry, installed)
  return canPrepare(check.verdict, entry.provider, build)
}

export type HardwareRecommendationRequest = {
  installed: string[]
  flashNext?: readonly string[]
  hasToken?: boolean
  weights: {
    url: string
    revision?: string
    projector?: string
    mlxWeights?: string[]
  }[]
  freeBytes: number | null
  memoryBytes: number | null
}

export async function discoverHardwareModels(
  provider: HardwareModel['provider'],
  request: HardwareRecommendationRequest
) {
  const build = await engineBuildCatalog(provider)
  const backend = build.active?.backend_id ?? build.host_backend_id
  if (!backend || (provider === 'splash' && !build.host_backend_id)) return []
  const models = await candidates(provider, backend, request.weights)
  if (provider === 'strata' && request.flashNext)
    return simpleStrataModels(models, build, backend, request)
  const checked: HardwareModel[] = []
  let hasRecommendation = false
  for (const model of models) {
    const { id, bytes } = hardwareModelInfo(model)
    const local = request.installed.includes(id)
    const transferBytes =
      model.provider === 'splash'
        ? model.plan.files.reduce((sum, f) => sum + (f.source ? f.size : 0), 0)
        : bytes
    if (!local && !request.hasToken && gated(model)) continue
    if (
      !local &&
      transferBytes &&
      request.freeBytes !== null &&
      transferBytes > request.freeBytes
    )
      continue
    const exact = request.weights.some(
      ({ url, revision, projector, mlxWeights }) =>
        matchesHardwareWeight(model, url, revision, projector, mlxWeights)
    )
    // Once a recommendation fits, only probe models already on disk or actually
    // offered in the GGUF picker. FLM and vendor catalogs can have dozens more.
    if (hasRecommendation && !exact && !local) continue
    const check = await checkHardwareModel(model, local).catch(() => null)
    if (
      !check ||
      ('estimates' in check &&
        request.memoryBytes !== null &&
        (check.estimates?.unified_memory_bytes ?? 0) > request.memoryBytes)
    )
      continue
    if (canPrepare(check.verdict, provider, build)) {
      if (
        !local &&
        (!exact || provider === 'splash') &&
        bytes &&
        request.memoryBytes !== null &&
        bytes > request.memoryBytes &&
        !(provider === 'strata' && check.verdict === 'ok')
      )
        continue
      checked.push(model)
      if (!local) hasRecommendation = true
    }
  }
  return checked
}

async function simpleStrataModels(
  models: HardwareModel[],
  build: BuildCatalog,
  backend: string,
  request: HardwareRecommendationRequest
) {
  const profiles = /^(windows|linux)-x64-cuda(12|13)$/.test(backend)
    ? (request.flashNext ?? [])
    : []
  const entries = models.filter(
    (model): model is Extract<HardwareModel, { provider: 'strata' }> =>
      model.provider === 'strata'
  )
  const local = entries.filter(({ descriptor }) =>
    request.installed.includes(descriptor.variant_id)
  )
  const picks = profiles.flatMap((id) =>
    entries.filter(
      ({ descriptor }) =>
        descriptor.family === 'qwen38' && descriptor.variant_id === id
    )
  )
  // Keep every installed model available in the local list. Prefer an
  // existing compatible Flash Next before suggesting another large transfer.
  const checked: HardwareModel[] = []
  let picked = false
  for (const entry of new Set([...local, ...picks])) {
    const installed = local.includes(entry)
    if (!installed && (picked || (gated(entry) && !request.hasToken))) continue
    const check = await checkHardwareModel(entry, installed).catch(() => null)
    if (!check || !canPrepare(check.verdict, 'strata', build)) continue
    if (!installed && check.verdict !== 'ok') {
      if (
        build.host_backend_id !== backend ||
        request.freeBytes === null ||
        request.freeBytes <
          flashNextDiskBytes(entry.descriptor) +
            (build.host_download_bytes ?? 0)
      )
        continue
    }
    const simplePick = !picked && picks.includes(entry)
    checked.push(simplePick ? { ...entry, simplePick } : entry)
    if (simplePick) picked = true
  }
  return checked
}
