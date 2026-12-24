import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/shallow'

import {
  fitLevel,
  interleaveByPublisher,
  orderRowsByFit,
  pickMmprojModel,
  pickPreferredVariant,
  publisherKey,
  type FitLevel,
} from '@/containers/SetupScreenHelpers'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useHardware } from '@/hooks/useHardware'
import {
  useHardwareTier,
  type HardwareTierResult,
} from '@/hooks/useHardwareTier'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useModelSources } from '@/hooks/useModelSources'
import { catalogChatModel } from '@/services/models/hf-catalog'
import { useResolvedRecommendedModels } from '@/hooks/useResolvedRecommendedModels'
import { useStaffPicks } from '@/hooks/useStaffPicks'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { isAnswerableModel } from '@/lib/answerable-model'
import {
  judgeMemoryFit,
  memoryCeilingBytes,
  offloadBudgetBytes,
  type HardwareProfile,
} from '@/lib/hardware-tier'
import { isUncensoredModel } from '@/lib/hub-filters'
import { iconKeyLogoSrc, modelFamilyLogoSrc } from '@/lib/model-logo'
import { prettyModelName } from '@/lib/model-display-name'
import {
  estimatedMemoryGb,
  findPinnedQuant,
  parseFileSizeToBytes,
  pickDownloadQuant,
  quantLabel,
  residentWeightBytes,
} from '@/lib/model-card'
import {
  getMlxTotalFileSize,
  getTotalDownloadFileSize,
  isAtomicChatRepo,
} from '@/lib/models'
import { ggufMatchIds, mlxMatchIds } from '@/lib/onboarding/jobs'
import { isPrismGguf } from '@/lib/hub-model-engines'
import { mlxModelId, providerForCandidate } from '@/lib/onboarding/downloads'
import {
  baseModelKey,
  catalogTags,
  isFirstRunChatRepo,
  modelTagline,
  repoKey,
} from '@/lib/onboarding/taglines'
import { LOCAL_LLAMACPP_PROVIDER } from '@/lib/utils'
import {
  collectImportedModelPaths,
  scanLocalModels,
  type LocalModelCandidate,
} from '@/services/models/localScan'
import { getDownloadFreeSpace } from '@/services/models/downloadPreflight'
import type { CatalogModel, ModelQuant } from '@/services/models/types'
import { useRecommendedModelsRegistryStore } from '@/stores/recommended-models-registry-store'
import { useStaffPicksStore } from '@/stores/staff-picks-store'

/**
 * Neither the on-disk scan nor the hardware enumeration may hold the screen
 * hostage: whatever has not answered by then counts as "nothing found", and
 * the list opens on a provisional recommendation from the fallback tier.
 */
export const MODEL_INPUT_DEADLINE_MS = 4_000

/**
 * How long a late hardware probe may still replace that provisional tier.
 * Windows' probe takes up to 15 s; finalising the tier at the 4 s list
 * deadline left Windows machines on the fallback ("capacity unclassified")
 * nearly three times as often as Macs.
 */
export const HARDWARE_TIER_DEADLINE_MS = 20_000

/** How many offers the screen shows: the best fit and two more. */
const RECOMMENDED_ROWS = 3

// The unclassified hardware tier is the nominal 8 GiB card.
const FALLBACK_MEMORY_BYTES = 8 * 1024 ** 3

/** How many Hugging Face models follow the offers. */
const HUGGING_FACE_ROWS = 12

/** Engines whose models are files on this machine. */
const LIBRARY_PROVIDERS = new Set([
  'llamacpp',
  'llamacpp-upstream',
  'atomic-prism',
  'mlx',
])

type OptionBase = {
  key: string
  title: string
  /** What the row is good for, in one line; every row has one. */
  detail: string
  iconSrc: string | null
  /** Provider model ids it registers under, for "is it ready". */
  matchIds: string[]
  provider: string
}

export type ModelOption =
  | (OptionBase & {
      kind: 'hardware'
      entry: import('@/lib/onboarding/hardware-models').HardwareModel
      bytes: number | null
      installed: boolean
    })
  /** Already in the app's library. */
  | (OptionBase & { kind: 'library'; modelId: string; path?: string })
  /** Found on disk from another app; imported on Continue. */
  | (OptionBase & { kind: 'scan'; candidate: LocalModelCandidate })
  /** Offered for download. */
  | (OptionBase & {
      kind: 'download'
      catalog: CatalogModel
      variant: ModelQuant | null
      mmprojPath?: string
      isMlx: boolean
      /** The id the download runs under. */
      taskId: string
      sizeLabel: string | null
      sizeBytes: number | undefined
      usesSystemRam?: boolean
      residentBytes?: number
      fit: FitLevel | null
      bestFit: boolean
      /** Which list offers it: the device's offers or Hugging Face's. */
      source: 'recommended' | 'huggingface' | 'catalog'
      /** The row's index across both lists, as impressions report it. */
      position: number
    })

export type DownloadOption = Extract<ModelOption, { kind: 'download' }>

/** The machine, as the device card describes it. */
export type DeviceSummary = {
  name: string | null
  memoryGb: number | null
  freeGb: number | null
}

const gb = (bytes: number | null | undefined) =>
  bytes && bytes > 0 ? Math.round((bytes / 1024 ** 3) * 10) / 10 : null

function downloadOption(
  catalog: CatalogModel,
  {
    title,
    detail,
    iconSrc,
    quant,
    file,
    mmprojQuant,
    bestFit,
    profile,
    recommendation,
  }: {
    title: string
    detail: string
    iconSrc: string | null
    quant?: string
    file?: ModelQuant
    mmprojQuant?: string
    bestFit: boolean
    profile: HardwareProfile | null
    recommendation?: boolean
  }
): Omit<DownloadOption, 'position' | 'source'> | null {
  const isMlx = Boolean(catalog.is_mlx)
  const variant = isMlx
    ? null
    : quant
      ? (findPinnedQuant(catalog.quants, quant) ?? null)
      : (file ?? pickPreferredVariant(catalog))
  if (!isMlx && !variant) return null
  const mmproj = isMlx
    ? undefined
    : mmprojQuant
      ? findPinnedQuant(catalog.mmproj_models, mmprojQuant)
      : pickMmprojModel(catalog)
  if (!isMlx && mmprojQuant && !mmproj) return null
  const sizeLabel =
    (isMlx
      ? getMlxTotalFileSize(catalog)
      : getTotalDownloadFileSize(catalog, variant!, mmproj)) ?? null
  const sizeBytes = parseFileSizeToBytes(sizeLabel ?? undefined)
  const residentBytes = residentWeightBytes(
    catalog,
    variant ?? undefined,
    mmproj
  )
  // The pinned Spark weights go to the reserved GPU pool, which Windows
  // excludes from system RAM. Keep the normal fit checks for other models.
  const fitProfile =
    recommendation && profile?.sparkMemory
      ? { ...profile, budgetMib: profile.sparkMemory * 1024 }
      : profile
  const ceiling = memoryCeilingBytes(fitProfile) || FALLBACK_MEMORY_BYTES
  const memoryBytes = residentBytes ?? sizeBytes
  const exceedsDevicePool = memoryBytes !== undefined && memoryBytes > ceiling
  const requiredGb = estimatedMemoryGb(memoryBytes)
  const usesSystemRam =
    exceedsDevicePool &&
    !isMlx &&
    requiredGb !== null &&
    requiredGb * 1024 ** 3 <= offloadBudgetBytes(profile)
  if (exceedsDevicePool && !usesSystemRam && (recommendation || profile))
    return null
  const usesPaging =
    residentBytes !== undefined &&
    profile !== null &&
    (sizeBytes ?? 0) > ceiling &&
    residentBytes <= ceiling
  const taskId = isMlx ? mlxModelId(catalog) : variant!.model_id
  return {
    kind: 'download',
    key: `download:${catalog.model_name}`,
    title,
    detail,
    iconSrc,
    catalog,
    variant,
    mmprojPath: mmproj?.path,
    isMlx,
    taskId,
    provider: isMlx
      ? 'mlx'
      : isPrismGguf(catalog.model_name, variant!.path)
        ? 'atomic-prism'
        : LOCAL_LLAMACPP_PROVIDER,
    matchIds: isMlx
      ? mlxMatchIds(catalog.developer, catalog.model_name)
      : ggufMatchIds(catalog.developer, variant!.model_id),
    sizeLabel,
    sizeBytes,
    residentBytes,
    usesSystemRam,
    fit: usesPaging
      ? 'warn'
      : fitLevel(judgeMemoryFit(memoryBytes, fitProfile)),
    bestFit,
  }
}

/**
 * Everything the model step offers, built from what the app already knows:
 * models in the library, models other apps left on disk, the recommendation
 * for this machine's tier, with Hub picks filling any open slots, then
 * fitting chat models from Hugging Face, starting with AtomicChat builds.
 *
 * `ready` stays false until the scan and the hardware tier answered (or the
 * {@link MODEL_INPUT_DEADLINE_MS} deadline passed). A tier that answers after
 * that still replaces the provisional one. Windows ARM64 waits for the full
 * hardware deadline to avoid offering a generic model before Spark detection.
 * Other platforms can use provisional offers until
 * {@link HARDWARE_TIER_DEADLINE_MS}, unless `keepRecommendation` says the user
 * has picked a row: then the list stays as they saw it.
 */
export function useModelOptions({
  keepRecommendation = false,
  simple = false,
}: {
  /** The user picked a model: a late tier must not reshuffle the list. */
  keepRecommendation?: boolean
  simple?: boolean
} = {}) {
  const { t } = useTranslation()
  const tagline = useCallback(
    (name: string, tags?: readonly string[]) =>
      t(`onboarding:model.tagline.${modelTagline(name, tags)}`),
    [t]
  )
  const providers = useModelProvider((state) => state.providers)
  const { sources, fetchSources, loading } = useModelSources(
    useShallow((state) => ({
      sources: state.sources,
      fetchSources: state.fetchSources,
      loading: state.loading,
    }))
  )
  const live = useHardwareTier()
  const tierReady = live.ready
  // What the list is built from: the live tier, or — once the user picked —
  // the one they were shown when they did.
  const [kept, setKept] = useState<HardwareTierResult | null>(null)
  if (keepRecommendation && !kept) setKept(live)
  if (!keepRecommendation && kept) setKept(null)
  const { tier, profile } = keepRecommendation ? (kept ?? live) : live

  // When the probe actually answered, counted from when the step opened; a
  // tier already known at mount (persisted, forced) took no time.
  const openedAtRef = useRef(Date.now())
  const [tierResolvedMs, setTierResolvedMs] = useState<number | null>(
    tierReady ? 0 : null
  )
  useEffect(() => {
    if (tierReady && tierResolvedMs === null)
      setTierResolvedMs(Date.now() - openedAtRef.current)
  }, [tierReady, tierResolvedMs])
  const [tierDeadlinePassed, setTierDeadlinePassed] = useState(false)
  useEffect(() => {
    if (tierReady) return
    const timer = setTimeout(
      () => setTierDeadlinePassed(true),
      HARDWARE_TIER_DEADLINE_MS
    )
    return () => clearTimeout(timer)
  }, [tierReady])

  const [deadlinePassed, setDeadlinePassed] = useState(false)
  const [candidates, setCandidates] = useState<LocalModelCandidate[] | null>(
    null
  )

  useEffect(() => {
    void fetchSources()
    // The registry's one-hour cache is served without touching the network;
    // this screen's whole content is the list, so it asks for a fresh one.
    void useRecommendedModelsRegistryStore.getState().refresh({ force: true })
    void useStaffPicksStore.getState().refresh({ force: true })
  }, [fetchSources])

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => {
      if (cancelled) return
      setDeadlinePassed(true)
      setCandidates((previous) => previous ?? [])
    }, MODEL_INPUT_DEADLINE_MS)
    const { scanLocalModels: enabled, localScanFolders } =
      useGeneralSetting.getState()
    void scanLocalModels({
      enabled,
      extraRoots: localScanFolders,
      importedPaths: collectImportedModelPaths(
        useModelProvider.getState().providers
      ),
    })
      .then((found) => {
        if (!cancelled) setCandidates(found)
      })
      .catch((error) => {
        console.debug('[onboarding] local scan failed', error)
        if (!cancelled) setCandidates([])
      })
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [])

  const recommendedItems = useResolvedRecommendedModels(sources, tier, profile)
  const staffPickItems = useStaffPicks(sources, 'gguf')

  const library = useMemo(
    () =>
      providers
        .filter(
          (provider) =>
            LIBRARY_PROVIDERS.has(provider.provider) &&
            provider.active !== false
        )
        .flatMap((provider) =>
          provider.models.filter(isAnswerableModel).map((model) => ({
            kind: 'library' as const,
            key: `library:${provider.provider}:${model.id}`,
            title: prettyModelName(model.name || model.id),
            detail: tagline(model.name || model.id),
            iconSrc: modelFamilyLogoSrc(model.id),
            provider: provider.provider,
            modelId: model.id,
            ...(model.path && { path: model.path }),
            matchIds: [model.id],
          }))
        ),
    [providers, tagline]
  )

  const detected = useMemo(
    () =>
      (candidates ?? [])
        .filter((candidate) => candidate.runnable)
        .map((candidate) => ({
          kind: 'scan' as const,
          key: `scan:${candidate.path}`,
          title: prettyModelName(candidate.displayName),
          detail: tagline(candidate.displayName),
          iconSrc: modelFamilyLogoSrc(candidate.displayName),
          provider: providerForCandidate(candidate),
          matchIds: [candidate.id],
          candidate,
        })),
    [candidates, tagline]
  )

  // A pick's curated summary describes any upload of the same model: the
  // tier's offer and the Hugging Face rows read it before a tagline.
  const summaries = useMemo(
    () =>
      new Map(
        staffPickItems.flatMap(({ pick }) =>
          pick.summary?.trim()
            ? [[repoKey(pick.model_name), pick.summary.trim()] as const]
            : []
        )
      ),
    [staffPickItems]
  )
  const describe = useCallback(
    (model: CatalogModel) =>
      summaries.get(repoKey(model.model_name)) ??
      tagline(model.model_name, catalogTags(model)),
    [summaries, tagline]
  )

  const recommended = useMemo<DownloadOption[]>(() => {
    const inLibrary = new Set(library.flatMap((option) => option.matchIds))
    const onDisk = (option: Omit<DownloadOption, 'position' | 'source'>) =>
      option.matchIds.some((id) => inLibrary.has(id))
    const taken = new Set<string>()
    type Row = Omit<DownloadOption, 'position' | 'source'>
    const pinnedOption = ({
      rec,
      model,
    }: (typeof recommendedItems)[number]) => {
      const name = rec.modelName.toLowerCase()
      if (!model || taken.has(name)) return null
      if (isUncensoredModel(model) && !isAtomicChatRepo(model)) return null
      taken.add(name)
      const option = downloadOption(model, {
        title: prettyModelName(model.model_name),
        detail: describe(model),
        iconSrc: modelFamilyLogoSrc(rec.modelName),
        quant: rec.quant,
        mmprojQuant: rec.mmprojQuant,
        bestFit: false,
        recommendation: true,
        profile,
      })
      return option && (simple || !onDisk(option)) ? option : null
    }

    const tier = recommendedItems.filter(({ rec }) => rec.fromTier)
    if (profile?.sparkMemory || (simple && tier.length < RECOMMENDED_ROWS)) {
      return tier
        .slice(0, RECOMMENDED_ROWS)
        .map(pinnedOption)
        .filter((row): row is Row => row !== null)
        .map((row, position) => ({
          ...row,
          position,
          source: 'recommended' as const,
          bestFit: position === 0,
        }))
    }
    if (tier.length >= RECOMMENDED_ROWS) {
      const slots = tier.slice(0, RECOMMENDED_ROWS).map(pinnedOption)
      if (slots.includes(null)) {
        const backups = recommendedItems
          .filter(({ rec }) => !rec.fromTier)
          .map(pinnedOption)
          .filter((row): row is Row => row !== null)
        // Keep the tier's Uncensored alternative available on smaller devices.
        const last = slots.length - 1
        if (
          !slots[last] &&
          isUncensoredModel({ model_name: tier[last].rec.modelName })
        ) {
          const index = backups.findIndex((row) =>
            isUncensoredModel(row.catalog)
          )
          if (index >= 0) slots[last] = backups.splice(index, 1)[0]
        }
        for (let i = 0; i < slots.length; i++)
          slots[i] ??= backups.shift() ?? null
      }
      return slots
        .filter((row): row is Row => row !== null)
        .map((row, position) => ({
          ...row,
          source: 'recommended' as const,
          position,
          bestFit: position === 0,
        }))
    }

    const rows: Row[] = []
    let uncensored: Row | undefined
    for (const item of recommendedItems) {
      if (!item.model) continue
      const edited = isUncensoredModel(item.model)
      if (edited ? uncensored : !item.rec.fromTier && rows.length > 0) continue
      const option = pinnedOption(item)
      if (!option) continue
      if (edited) uncensored = option
      else rows.push({ ...option, bestFit: rows.length === 0 })
    }

    const picks: Omit<DownloadOption, 'position' | 'source'>[] = []
    // Older manifests only curated a lead and relied on Hub picks for the rest.
    for (const { pick, model } of staffPickItems) {
      const name = pick.model_name.toLowerCase()
      if (!model || taken.has(name)) continue
      taken.add(name)
      const option = downloadOption(model, {
        title: pick.title ?? prettyModelName(model.model_name),
        detail:
          pick.summary?.trim() || tagline(model.model_name, catalogTags(model)),
        iconSrc:
          iconKeyLogoSrc(pick.icon) ?? modelFamilyLogoSrc(pick.model_name),
        bestFit: false,
        recommendation: true,
        profile,
      })
      if (!option || onDisk(option) || option.usesSystemRam) continue
      if (isUncensoredModel(model)) {
        if (isAtomicChatRepo(model)) uncensored ??= option
      } else picks.push(option)
    }
    const ordered = orderRowsByFit(picks, {
      levelOf: (row) => row.fit,
      keyOf: (row) => publisherKey(row.catalog.model_name),
      interleave: interleaveByPublisher,
      previous: rows.length
        ? publisherKey(rows[rows.length - 1].catalog.model_name)
        : undefined,
    })
    const shortlist = [...rows, ...ordered].slice(
      0,
      uncensored ? RECOMMENDED_ROWS - 1 : RECOMMENDED_ROWS
    )
    if (uncensored) shortlist.push(uncensored)
    return shortlist.map((row, position) => ({
      ...row,
      source: 'recommended' as const,
      position,
    }))
  }, [
    recommendedItems,
    staffPickItems,
    library,
    profile,
    describe,
    tagline,
    simple,
  ])

  // The tier selects cards. Its three slots need not list both editions.
  // Never borrow a revision, file URL or projector from the other repository.
  const editions = useMemo<DownloadOption[]>(() => {
    if (!simple || profile?.sparkMemory) return []
    const pinned = new Set(
      recommended.map((row) => row.catalog.model_name.toLowerCase())
    )
    return recommended.flatMap((row): DownloadOption[] => {
      const repo = row.catalog.model_name
      if (
        !isAtomicChatRepo(row.catalog) ||
        !row.variant ||
        !/-GGUF$/i.test(repo)
      )
        return []
      const other = /-Uncensored-GGUF$/i.test(repo)
        ? repo.replace(/-Uncensored-GGUF$/i, '-GGUF')
        : repo.replace(/-GGUF$/i, '-Uncensored-GGUF')
      if (pinned.has(other.toLowerCase())) return []
      // The unified catalog keeps llama.cpp files separate from Atomic Engine
      // cards of the same name. The Hub is a fallback for newer releases.
      const model =
        catalogChatModel(other) ??
        sources.find((m) => m.model_name.toLowerCase() === other.toLowerCase())
      if (!model || model.is_mlx || !model.quants?.length) return []
      const pin = recommendedItems.find(
        ({ rec }) => rec.modelName === repo
      )?.rec
      // Standard Qwen4 publishes IQ2_XS as IQ2_XS-PLE. Keep the actual
      // file ID and resident weight estimate when matching that packaging.
      const wanted =
        pin?.quant ?? quantLabel(row.variant.model_id.replace(/-PLE$/i, ''))
      const sameQuant =
        findPinnedQuant(model.quants, wanted) ??
        model.quants.find((q) =>
          q.model_id.toUpperCase().endsWith('-' + wanted.toUpperCase() + '-PLE')
        )
      const makeOption = (file?: ModelQuant) =>
        file &&
        downloadOption(model, {
          file,
          mmprojQuant: pin?.mmprojQuant,
          title: prettyModelName(model.model_name),
          detail: describe(model),
          iconSrc: row.iconSrc,
          bestFit: row.bestFit,
          profile,
          recommendation: true,
        })
      const option =
        makeOption(sameQuant) ??
        makeOption(
          pickDownloadQuant(
            model,
            memoryCeilingBytes(profile) || FALLBACK_MEMORY_BYTES
          )
        )
      if (!option || option.provider !== row.provider) return []
      return [{ ...option, position: row.position, source: row.source }]
    })
  }, [simple, profile, recommended, recommendedItems, sources, describe])

  // Rank before deduplication and the row cap so a fitting AtomicChat upload
  // wins even when a community upload of the same model has more downloads.
  const huggingFace = useMemo<DownloadOption[]>(() => {
    if (simple || profile?.sparkMemory) return []
    const inLibrary = new Set(library.flatMap((option) => option.matchIds))
    const offered = new Set(
      recommended.map((option) => option.catalog.model_name.toLowerCase())
    )
    const bases = new Set(
      recommended.map((option) => baseModelKey(option.catalog))
    )
    const rows: DownloadOption[] = []
    const ranked = sources
      .filter(
        (model) =>
          !model.is_mlx &&
          !model.is_managed &&
          !model.is_foundry_local &&
          !model.is_litert_lm &&
          !model.is_geniex &&
          isFirstRunChatRepo(model)
      )
      .sort(
        (a, b) =>
          Number(isAtomicChatRepo(b)) - Number(isAtomicChatRepo(a)) ||
          (b.downloads ?? 0) - (a.downloads ?? 0)
      )
    for (const model of ranked) {
      if (rows.length >= HUGGING_FACE_ROWS) break
      const base = baseModelKey(model)
      if (offered.has(model.model_name.toLowerCase()) || bases.has(base))
        continue
      const option = downloadOption(model, {
        title: prettyModelName(model.model_name),
        detail: describe(model),
        iconSrc: modelFamilyLogoSrc(model.model_name),
        bestFit: false,
        profile,
      })
      if (!option || option.fit === 'no') continue
      if (option.matchIds.some((id) => inLibrary.has(id))) continue
      bases.add(base)
      rows.push({
        ...option,
        key: `huggingface:${model.model_name}`,
        source: 'huggingface',
        position: recommended.length + rows.length,
      })
    }
    return rows
  }, [sources, recommended, library, profile, describe, simple])

  const [freeBytes, setFreeBytes] = useState<number | null>(null)
  useEffect(() => {
    let cancelled = false
    void getDownloadFreeSpace()
      .then((report) => {
        if (!cancelled) setFreeBytes(report?.available ?? null)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const cpuName = useHardware((state) => state.hardwareData.cpu?.name)
  const memoryMib = profile?.installedMemoryMib ?? profile?.systemRamMib
  const device: DeviceSummary = {
    name: cpuName?.trim() || null,
    memoryGb: memoryMib ? Math.round(memoryMib / 1024) : null,
    freeGb: gb(freeBytes),
  }

  const canShowFallback =
    IS_WINDOWS && IS_ARM64 ? tierDeadlinePassed : deadlinePassed
  return {
    ready: candidates !== null && (tierReady || canShowFallback),
    catalogLoading: loading,
    onDevice: [...library, ...detected],
    detected,
    library,
    recommended,
    editions,
    huggingFace,
    freeBytes,
    device,
    tier,
    tierReady,
    /**
     * The tier will not change any more: the probe answered, or
     * {@link HARDWARE_TIER_DEADLINE_MS} passed and the fallback stands.
     */
    tierFinal: tierReady || tierDeadlinePassed,
    /** Milliseconds from the step opening to the probe's answer; `null` until it answers. */
    tierResolvedMs,
    profile,
  }
}
