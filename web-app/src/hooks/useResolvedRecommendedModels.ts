import { sparkOffers } from '@/lib/rtx-spark'
import { sparkCard } from '@/lib/rtx-spark-download'
import { useEffect, useMemo, useState } from 'react'
import { RECOMMENDED_MODEL_FALLBACKS } from '@/constants/models'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useServiceHub } from '@/hooks/useServiceHub'
import { pinnedRecommendationModel } from '@/services/models/hf-catalog'
import {
  findPinnedQuant,
  parseFileSizeToBytes,
  residentWeightBytes,
} from '@/lib/model-card'
import { getTotalDownloadFileSize } from '@/lib/models'
import { sanitizeModelId } from '@/lib/utils'
import {
  filterRecommendationsForPlatform,
  selectTierRecommendations,
  type Recommendation,
  type RecommendationPlatform,
} from '@/services/recommended-models-registry'
import {
  judgeMemoryFit,
  stepDownTier,
  type HardwareProfile,
  type HardwareTier,
} from '@/lib/hardware-tier'
import { useRecommendedModelsRegistryStore } from '@/stores/recommended-models-registry-store'
import type { CatalogModel } from '@/services/models/types'

//* Stable reference: otherwise the selector would return a new {} on every render.
const EMPTY_TIERS: Partial<Record<HardwareTier, Recommendation[]>> = {}

const currentOs: RecommendationPlatform = IS_MACOS
  ? 'macos'
  : IS_WINDOWS
    ? 'windows'
    : 'linux'

//* Keep the camelCase shape that Hub and SetupScreen depend on.
type LegacyRecommendation = {
  modelName: string
  fromTier: boolean
  revision?: string
  descriptionKey: string
  /** Pinned quant, if the manifest names one. See `findPinnedQuant`. */
  quant?: string
  /** Pinned multimodal projector quant, for vision entries. */
  mmprojQuant?: string
}

const toLegacy = (
  rec: Recommendation,
  fromTier: boolean
): LegacyRecommendation => ({
  modelName: rec.model_name,
  fromTier,
  ...(rec.revision ? { revision: rec.revision } : {}),
  descriptionKey: rec.description_key,
  ...(rec.quant ? { quant: rec.quant } : {}),
  ...(rec.mmproj_quant ? { mmprojQuant: rec.mmproj_quant } : {}),
})

//* Don't lose resolved cards when Hub unmounts between navigations.
const resolvedModels: Record<string, CatalogModel> = {
  ...RECOMMENDED_MODEL_FALLBACKS,
}
const pendingModels = new Map<string, Promise<CatalogModel | null>>()
const modelKey = (repo: string, revision?: string) =>
  revision ? `${repo}@${revision}` : repo

/**
 * Recommendations for this machine, **primary first**.
 *
 * The selected tier's ordered entries come first. The flat recommendation
 * pool follows, with duplicates removed. Onboarding uses the tier entries
 * for its three slots and uses eligible pinned alternatives from the flat list.
 *
 * `profile` turns the measured ceiling into a gate rather than a caption: if
 * the rung's own model would not load on this machine (`judgeMemoryFit` says
 * `wont_load` — macOS past 0.85 of unified memory), the offer steps down the
 * ladder until one fits. Without it the screen could lead with a model and a
 * line saying it will not load, which is a warning where a recommendation was
 * promised. The bundled ladder already sits a rung light on macOS, so this
 * bites only on a manifest override or a machine at a bucket edge.
 */
export function useResolvedRecommendedModels(
  sources: CatalogModel[],
  tier: HardwareTier,
  profile: HardwareProfile | null = null
) {
  const serviceHub = useServiceHub()
  const huggingfaceToken = useGeneralSetting((s) => s.huggingfaceToken)
  const remoteRecommendations = useRecommendedModelsRegistryStore(
    (s) => s.recommendations
  )
  //* `?? {}` — a persisted/mocked store may lack the new field.
  const tiers = useRecommendedModelsRegistryStore((s) => s.tiers ?? EMPTY_TIERS)

  const [fetched, setFetched] = useState<Record<string, CatalogModel>>(() => ({
    ...resolvedModels,
  }))

  const recommendations = useMemo<LegacyRecommendation[]>(() => {
    if (profile?.sparkMemory) return []
    const rungFor = (candidate: HardwareTier) =>
      filterRecommendationsForPlatform(
        selectTierRecommendations(tiers, candidate),
        currentOs
      )
    // Size of the rung's lead, once its card has resolved. Unknown (not yet
    // fetched, or an MLX bundle whose size is spread over shards) reads as
    // "cannot judge", and an unjudged rung is kept — a guess must not demote.
    const leadSizeBytes = (recs: Recommendation[]): number | undefined => {
      const lead = recs[0]
      if (!lead) return undefined
      const model =
        pinnedRecommendationModel(sources, lead.model_name, lead.revision) ??
        fetched[modelKey(lead.model_name, lead.revision)]
      if (!model || model.is_mlx) return undefined
      const weights = findPinnedQuant(model.quants, lead.quant)
      const projector = findPinnedQuant(model.mmproj_models, lead.mmproj_quant)
      return (
        residentWeightBytes(model, weights, projector) ??
        parseFileSizeToBytes(
          getTotalDownloadFileSize(model, weights, projector)
        )
      )
    }

    let forTier = rungFor(tier)
    for (
      let candidate: HardwareTier | null = tier;
      candidate;
      candidate = stepDownTier(candidate)
    ) {
      forTier = rungFor(candidate)
      if (judgeMemoryFit(leadSizeBytes(forTier), profile) !== 'wont_load') break
    }

    const rest = filterRecommendationsForPlatform(
      remoteRecommendations,
      currentOs
    )
    const seen = new Set(forTier.map((r) => r.model_name))
    return [
      ...forTier.map((rec) => toLegacy(rec, true)),
      ...rest
        .filter((rec) => !seen.has(rec.model_name))
        .map((rec) => toLegacy(rec, false)),
    ]
  }, [remoteRecommendations, tiers, tier, profile, sources, fetched])

  const items = useMemo(
    () =>
      recommendations.map((rec) => ({
        rec,
        model:
          pinnedRecommendationModel(sources, rec.modelName, rec.revision) ??
          fetched[modelKey(rec.modelName, rec.revision)] ??
          null,
      })),
    [recommendations, sources, fetched]
  )

  useEffect(() => {
    let active = true

    for (const rec of recommendations) {
      if (pinnedRecommendationModel(sources, rec.modelName, rec.revision))
        continue
      if (fetched[modelKey(rec.modelName, rec.revision)]) continue

      const key = modelKey(rec.modelName, rec.revision)
      let pending = pendingModels.get(key)
      if (!pending) {
        pending = (async () => {
          const repo = await serviceHub
            .models()
            .fetchHuggingFaceRepo(rec.modelName, huggingfaceToken, rec.revision)
          if (!repo) return null
          const catalog = serviceHub.models().convertHfRepoToCatalogModel(repo)
          const processed: CatalogModel = {
            ...catalog,
            quants: catalog.quants?.map((quant) => ({
              ...quant,
              model_id: sanitizeModelId(quant.model_id),
            })),
            is_mlx: catalog.is_mlx ?? catalog.library_name === 'mlx',
          }
          //! Same as in useModelSources: MLX only on macOS
          if (!IS_MACOS && processed.is_mlx) return null
          resolvedModels[key] = processed
          return processed
        })()
        pendingModels.set(key, pending)
        const clearPending = () => {
          if (pendingModels.get(key) === pending) {
            pendingModels.delete(key)
          }
        }
        void pending.then(clearPending, clearPending)
      }

      void pending
        .then((processed) => {
          if (!active || !processed) return
          setFetched((prev) =>
            prev[key] ? prev : { ...prev, [key]: processed }
          )
        })
        .catch((e) => {
          console.error('Recommended model HF fetch failed', rec.modelName, e)
        })
    }

    return () => {
      active = false
    }
  }, [recommendations, sources, fetched, serviceHub, huggingfaceToken])

  const spark = useMemo(
    () =>
      profile?.sparkMemory
        ? sparkOffers(profile.sparkMemory).map((p) => {
            const model = sparkCard(p)
            const rec: LegacyRecommendation = {
              modelName: p.repo,
              revision: model.revision,
              fromTier: true,
              descriptionKey: 'hub:recVisionKnowledge',
              mmprojQuant: p.bucket === 128 ? 'BF16' : 'F16',
            }
            return { rec, model }
          })
        : undefined,
    [profile?.sparkMemory]
  )
  return spark ?? items
}
