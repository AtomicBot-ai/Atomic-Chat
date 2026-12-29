import { useStrataHub } from '@/hooks/useStrataHub'
import {
  useFastFlowLmHub,
  useFastFlowLmHubVisible,
} from '@/hooks/useFastFlowLmHub'
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Loader } from '@/components/icons/lucide'
import { AudioHub } from '@/containers/hub/AudioHub'
import { DecisionHub } from '@/containers/hub/DecisionHub'
import { EmbeddingHub } from '@/containers/hub/EmbeddingHub'
import { LorasHub } from '@/containers/hub/LorasHub'
import { DraftersHub } from '@/containers/hub/DraftersHub'
import { HubCategorySelect } from '@/containers/hub/HubCategorySelect'
import { HubFilters } from '@/containers/hub/HubFilters'
import { HubNoResults } from '@/containers/hub/HubSearch'
import { HubSearchToolbar } from '@/containers/hub/HubSearchToolbar'
import {
  LocalModelTable,
  type LocalModelTableItem,
} from '@/containers/hub/LocalModelTable'
import { MediaHub } from '@/containers/hub/MediaHub'
import { VoiceHub } from '@/containers/hub/VoiceHub'
import {
  ManagedHubBlocked,
  ManagedHubChecking,
} from '@/containers/hub/ManagedHubStatus'
import { RECOMMENDED_MODEL_FALLBACKS } from '@/constants/models'
import { route } from '@/constants/routes'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useHardware } from '@/hooks/useHardware'
import { useHubEngines } from '@/hooks/useHubEngines'
import { useHuggingFaceFeed } from '@/hooks/useHuggingFaceFeed'
import { useModelLikes } from '@/hooks/useModelLikes'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useModelSources } from '@/hooks/useModelSources'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useStaffPicks } from '@/hooks/useStaffPicks'
import { useManagedCurated } from '@/hooks/useManagedCurated'
import { useManagedHubStates } from '@/hooks/useManagedHubState'
import { usePrismFamilies, usePrismHubVisible } from '@/hooks/useModelSetup'
import {
  useFoundryLocalHub,
  useFoundryLocalHubVisible,
} from '@/hooks/useFoundryLocalHub'
import { useLiteRtLmHub, useLiteRtLmHubVisible } from '@/hooks/useLiteRtLmHub'
import { useGeniexHub, useGeniexHubVisible } from '@/hooks/useGeniexHub'
import {
  UNKNOWN_HUB_STATE,
  unservedCheckpoint,
} from '@/lib/managed-engine/hub-state'
import { hubKey, managedEngine } from '@/lib/managed-engines'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  applyHubFilters,
  hasLikeData,
  hubFormats,
  huggingFaceQueries,
  isUncensoredModel,
  modelDownloadSizeText,
  modelFitsBudget,
  normalizeHubFilters,
  parseHubEngine,
  readHubFilters,
  sortModels,
  writeHubFilters,
  type HubFilterState,
  type HubSortKey,
} from '@/lib/hub-filters'
import {
  collectInstalledModels,
  filterInstalledBySearch,
  findInstalledLocalModel,
  withInstalledAtomicTools,
  LLAMACPP_PROVIDERS,
  quantModelIds,
  withStaffPicks,
} from '@/lib/hub-installed'
import { isAnyDecisionHostSupported } from '@/lib/decision/platform'
import { isEmbeddingHostSupported } from '@/lib/embedding/engine'
import {
  HUB_CATEGORIES,
  isHubCategory,
  type HubCategory,
} from '@/lib/hub-media'
import { getMemoryBudgetBytes, modelFormat, type ModelFormat } from '@/lib/model-card'
import {
  foundryLocalRows,
  liteRtLmRows,
  geniexRows,
  hubListSources,
  managedBrowseRows,
  managedSearchRows,
  type ManagedPrefilterContext,
} from '@/lib/managed-engine/hub-feed'
import { hubRepoId, hubSupportsTools } from '@/lib/hub-model-facts'
import { modelEngineIds } from '@/lib/hub-model-engines'
import { atomicEngineDiscoveryCards } from '@/services/models/hf-catalog'
import { extractModelName, isAtomicChatRepo } from '@/lib/models'
import {
  matchesSplashFormat,
  mergeSplashModels,
  splashHubCards,
  withSplashProfiles,
} from '@/services/splash/catalog'
import { SplashJobDetails } from '@/containers/hub/SplashDownloadOptions'
import { isSplashJobId } from '@/services/splash/install'
import { unifiedModelCatalog } from '@/services/unified-model-catalog'
import { PlatformFeatures } from '@/lib/platform/const'
import { PlatformFeature } from '@/lib/platform/types'
import { getModelSearchService } from '@/services/model-search'
import type { GpuFacts } from '@/services/managed-environment/types'
import { normalizeRepository } from '@/services/managed-models/models'
import {
  selectEnvironment,
  useManagedEnvironmentStore,
} from '@/stores/managed-environment-store'
import { useModelCatalogStore } from '@/stores/model-catalog-store'
import type { DiffusionModality } from '@/services/diffusion/types'
import type { CatalogModel, HuggingFaceFeedSort } from '@/services/models/types'
import type {
  StaffPick,
  StaffPickFormat,
} from '@/services/staff-picks-registry'
import { useShallow } from 'zustand/shallow'
import {
  getHubEngine,
  getHubFormat,
  getHubSearchQuery,
  getSplashHubFormat,
  setHubEngine,
  setHubFormat,
  setHubSearchQuery,
  setSplashHubFormat,
} from './hub-session'

type SearchParams = {
  source?: string
  target?: string
  repo?: string
  /** Format or the curated Atomic Engine filter requested by a provider page. */
  engine?: ModelFormat | 'atomic-engine'
  provider?: string
  splashJob?: string
  q?: string
  /**
   * Repo id of the open row; in the Images and Video categories, the id of
   * the catalog family; in Audio, Decision and Embedding, the catalog id of
   * the model.
   */
  model?: string
  /** Absent means Chat: every link into the Hub from a chat asks for one. */
  category?: HubCategory
  /**
   * "Installed on this device" in the Text category. In the URL so the
   * sidebar's Downloads row can open it and stay highlighted while it is on.
   */
  installed?: boolean
}

/** A row of the table, plus the provenance the row needs to render. */
type HubListItem = LocalModelTableItem

/** The Hub's sort dropdown, in Hugging Face's own vocabulary. */
const FEED_SORT_FOR: Record<HubSortKey, HuggingFaceFeedSort> = {
  'recommended': 'trending',
  'downloads': 'downloads',
  'likes': 'likes',
  'last-modified': 'lastModified',
}

/** One empty list for every render without a snapshot: a fresh `[]` would re-render forever. */
const NO_GPUS: GpuFacts[] = []

/**
 * A managed engine's prefilter can leave a whole page with nothing to show; after
 * this many such pages in a row the feed stops asking on its own, rather than
 * paging through every safetensors repository on Hugging Face.
 */
const MANAGED_EMPTY_PAGES_LIMIT = 3

// Base (non-instruction-tuned) Gemma 4 MLX builds (e.g.
// `mlx-community/gemma-4-12B-4bit`, converted from `google/gemma-4-12B`)
// ship no chat template and behave as raw text-completion models when used
// in chat — garbled output (stray markup / wrong-script tokens) that never
// stops. Only the `-it` instruction-tuned variants are usable. Hide the base
// builds from the MLX catalog/search so they can't be picked by mistake.
function isUnsupportedBaseGemmaMlx(model: CatalogModel) {
  const is_mlx = model.is_mlx ?? model.library_name === 'mlx'
  if (!is_mlx) return false
  const name = (
    extractModelName(model.model_name) ?? model.model_name
  ).toLowerCase()
  if (!/gemma[-_]?4/.test(name)) return false
  const isInstruct = /(^|[-_])it([-_]|$)/.test(name)
  const isDrafterArtifact =
    name.includes('assistant') ||
    name.includes('eagle3') ||
    name.includes('speculator') ||
    name.includes('dflash') ||
    name.includes('-mtp')
  return !isInstruct && !isDrafterArtifact
}

// A card with safetensors weights and nothing a llama.cpp or MLX provider
// loads: what the managed engines (vLLM, TensorRT-LLM) serve.
function isSafetensorsCheckpoint(model: CatalogModel) {
  return (
    modelFormat(model) === 'gguf' &&
    !model.quants?.length &&
    (model.num_safetensors ?? 0) > 0
  )
}

export const Route = createFileRoute(route.hub.index as any)({
  component: HubRoute,
  validateSearch: (search: Record<string, unknown>): SearchParams => ({
    source: typeof search.source === 'string' ? search.source : undefined,
    target: typeof search.target === 'string' ? search.target : undefined,
    repo: typeof search.repo === 'string' ? search.repo : undefined,
    engine: search.engine === 'atomic-engine' ? search.engine : parseHubEngine(search.engine),
    provider: search.provider === 'splash' ? 'splash' : undefined,
    splashJob: typeof search.splashJob === 'string' && isSplashJobId(search.splashJob) ? search.splashJob : undefined,
    q: typeof search.q === 'string' ? search.q : undefined,
    model: typeof search.model === 'string' ? search.model : undefined,
    category: isHubCategory(search.category) ? search.category : undefined,
    installed:
      search.installed === true || search.installed === 'true'
        ? true
        : undefined,
  }),
})

// Module-level cache (survives the Hub route remount on back-navigation) that
// preserves list scroll; `q` ties the offset to the search it belongs to.
const hubScrollCache: { q: string; offset: number } = { q: '', offset: 0 }

type HubLocation = {
  search: SearchParams
  navigate: (options: {
    to: string
    search: SearchParams | ((prev: SearchParams) => SearchParams)
    replace?: boolean
  }) => void
}

const HubLocationContext = createContext<HubLocation | null>(null)
function useHubLocation() {
  const location = useContext(HubLocationContext)
  if (!location) throw new Error('Missing Hub location')
  return location
}

function HubRoute() {
  const navigate = useNavigate()
  const search = Route.useSearch()
  return (
    <HubLocationContext.Provider value={{ search, navigate }}>
      <HubContent />
    </HubLocationContext.Provider>
  )
}

// Keep search, filters and detail navigation inside the first-run window.
// The app router only changes when the user commits a model or skips setup.
export function EmbeddedHub({ agent = false }: { agent?: boolean } = {}) {
  const [search, setSearch] = useState<SearchParams>({})
  const navigate = useCallback<HubLocation['navigate']>(
    ({ search }) => setSearch(search),
    []
  )
  return (
    <HubLocationContext.Provider value={{ search, navigate }}>
      {agent ? <ChatHub agent /> : <HubContent />}
    </HubLocationContext.Provider>
  )
}

function HubContent() {
  const { navigate, search: hubSearch } = useHubLocation()
  const {
    category: categorySearchParam,
    splashJob,
    source,
    target,
    q,
    model,
  } = hubSearch
  const serviceHub = useServiceHub()
  const decisionApiSupported = serviceHub.decision().isSupported()
  const embeddingApiSupported = serviceHub.embedding().isSupported()
  const cpuArch = useHardware((s) => s.hardwareData.cpu.arch)
  // Image and video models need the local media engine, decision models a
  // TurboQuant or llama.cpp build for this machine, embedding models a
  // llama.cpp one; with none the Hub stays the chat catalog it always was,
  // switch and all.
  const mediaSupported = PlatformFeatures[PlatformFeature.MEDIA_GENERATION]
  const decisionSupported =
    PlatformFeatures[PlatformFeature.LOCAL_INFERENCE] &&
    decisionApiSupported &&
    isAnyDecisionHostSupported(cpuArch)
  const embeddingSupported =
    PlatformFeatures[PlatformFeature.LOCAL_INFERENCE] &&
    embeddingApiSupported &&
    isEmbeddingHostSupported(cpuArch)
  // The voice model is the one dictation runs on: it is offered wherever voice
  // input is, media engine or not.
  const voiceSupported =
    PlatformFeatures[PlatformFeature.VOICE_INPUT] &&
    serviceHub.voice().isSupported()
  // Audio models are offered wherever the Audios page is; the list itself
  // says when the core or this computer cannot run them yet.
  const audioSupported = PlatformFeatures[PlatformFeature.AUDIO_GENERATION]
  const categories = useMemo(
    () =>
      HUB_CATEGORIES.filter((c) =>
        c === 'drafters' || c === 'loras'
          ? PlatformFeatures[PlatformFeature.LOCAL_INFERENCE] &&
            !(typeof IS_IOS !== 'undefined' && IS_IOS) &&
            !(typeof IS_ANDROID !== 'undefined' && IS_ANDROID)
          : c === 'decision'
            ? decisionSupported
            : c === 'embedding'
              ? embeddingSupported
              : c === 'voice'
                ? voiceSupported
                : c === 'audio'
                  ? audioSupported
                  : c === 'chat' || mediaSupported
      ),
    [
      mediaSupported,
      decisionSupported,
      embeddingSupported,
      voiceSupported,
      audioSupported,
    ]
  )
  const category: HubCategory =
    categorySearchParam && categories.includes(categorySearchParam)
      ? categorySearchParam
      : 'chat'

  const changeCategory = useCallback(
    (next: HubCategory) => {
      void navigate({
        to: route.hub.index,
        // The selection belongs to the category it was made in.
        search: (prev: SearchParams) => ({
          ...prev,
          source: undefined,
          target: undefined,
          q:
            next === 'drafters' ||
            prev.category === 'drafters' ||
            next === 'loras' ||
            prev.category === 'loras'
              ? undefined
              : prev.q,
          category: next === 'chat' ? undefined : next,
          model: undefined,
          repo: undefined,
        }),
        replace: true,
      })
    },
    [navigate]
  )

  const onFindLoras = categories.includes('loras')
    ? (source: string) =>
        void navigate({
          to: route.hub.index,
          search: { category: 'loras', source },
        })
    : undefined
  const setDrafterTarget = useCallback(
    (checkpoint: string) => {
      void navigate({
        to: route.hub.index,
        search: (prev: SearchParams) => ({ ...prev, target: checkpoint }),
        replace: true,
      })
    },
    [navigate]
  )
  const categoryTabs =
    categories.length > 1 ? (
      <HubCategorySelect
        categories={categories}
        value={category}
        onChange={changeCategory}
      />
    ) : undefined

  if (splashJob) return <SplashJobDetails key={splashJob} id={splashJob} />

  if (category === 'loras')
    return (
      <LorasHub
        model={model}
        onImported={(row) => {
          if (q || ((source || target) && row.target !== target)) {
            void navigate({
              to: route.hub.index,
              search: { category: 'loras', model },
              replace: true,
            })
          }
        }}
        source={source}
        tabs={categoryTabs}
        target={target}
        q={q}
        onQuery={(value) =>
          void navigate({
            to: route.hub.index,
            search: (prev: SearchParams) => ({
              ...prev,
              q: value || undefined,
            }),
            replace: true,
          })
        }
        onClear={() =>
          void navigate({
            to: route.hub.index,
            search: (prev: SearchParams) => ({
              ...prev,
              source: undefined,
              target: undefined,
            }),
            replace: true,
          })
        }
      />
    )
  if (category === 'drafters')
    return (
      <DraftersHub
        onViewModel={(repo) =>
          navigate({
            to: route.hub.index,
            search: { model: repo, repo, engine: 'gguf' },
          })
        }
        tabs={categoryTabs}
        source={source}
        target={target}
        onTarget={setDrafterTarget}
        q={q ?? ''}
        onQuery={(next) =>
          void navigate({
            to: route.hub.index,
            search: (prev: SearchParams) => ({ ...prev, q: next || undefined }),
            replace: true,
          })
        }
        onClear={() =>
          void navigate({
            to: route.hub.index,
            search: (prev: SearchParams) => ({
              ...prev,
              source: undefined,
              target: undefined,
            }),
            replace: true,
          })
        }
      />
    )
  if (category === 'chat')
    return <ChatHub categoryTabs={categoryTabs} onFindLoras={onFindLoras} />
  if (category === 'decision') {
    return <DecisionHubContent categoryTabs={categoryTabs} />
  }
  if (category === 'embedding') {
    return <EmbeddingHubContent categoryTabs={categoryTabs} />
  }
  if (category === 'voice') {
    return <VoiceHubContent categoryTabs={categoryTabs} />
  }
  if (category === 'audio') {
    return <AudioHubContent categoryTabs={categoryTabs} />
  }
  return (
    <MediaHubContent
      onFindLoras={onFindLoras}
      key={category}
      modality={category}
      categoryTabs={categoryTabs}
    />
  )
}

function DecisionHubContent({ categoryTabs }: { categoryTabs?: ReactNode }) {
  const { navigate, search: hubSearch } = useHubLocation()
  const { q: querySearchParam, model: modelSearchParam } =
    hubSearch
  const [query, setQuery] = useState(querySearchParam ?? getHubSearchQuery())

  const changeQuery = useCallback(
    (next: string) => {
      setQuery(next)
      setHubSearchQuery(next)
      void navigate({
        to: route.hub.index,
        search: (prev: SearchParams) => ({
          ...prev,
          q: next.trim() || undefined,
        }),
        replace: true,
      })
    },
    [navigate]
  )

  const selectModel = useCallback(
    (modelId: string | null) => {
      void navigate({
        to: route.hub.index,
        search: (prev: SearchParams) => ({
          ...prev,
          model: modelId ?? undefined,
        }),
        replace: modelId === null,
      })
    },
    [navigate]
  )

  return (
    <DecisionHub
      categoryTabs={categoryTabs}
      query={query}
      onQueryChange={changeQuery}
      selectedModelId={modelSearchParam ?? null}
      onSelectModel={selectModel}
    />
  )
}

function EmbeddingHubContent({ categoryTabs }: { categoryTabs?: ReactNode }) {
  const { navigate, search: hubSearch } = useHubLocation()
  const { q: querySearchParam, model: modelSearchParam } =
    hubSearch
  const [query, setQuery] = useState(querySearchParam ?? getHubSearchQuery())

  const changeQuery = useCallback(
    (next: string) => {
      setQuery(next)
      setHubSearchQuery(next)
      void navigate({
        to: route.hub.index,
        search: (prev: SearchParams) => ({
          ...prev,
          q: next.trim() || undefined,
        }),
        replace: true,
      })
    },
    [navigate]
  )

  const selectModel = useCallback(
    (modelId: string | null) => {
      void navigate({
        to: route.hub.index,
        search: (prev: SearchParams) => ({
          ...prev,
          model: modelId ?? undefined,
        }),
        replace: modelId === null,
      })
    },
    [navigate]
  )

  return (
    <EmbeddingHub
      categoryTabs={categoryTabs}
      query={query}
      onQueryChange={changeQuery}
      selectedModelId={modelSearchParam ?? null}
      onSelectModel={selectModel}
    />
  )
}

function VoiceHubContent({ categoryTabs }: { categoryTabs?: ReactNode }) {
  const { navigate, search: hubSearch } = useHubLocation()
  const { q: querySearchParam, model: modelSearchParam } =
    hubSearch
  const [query, setQuery] = useState(querySearchParam ?? getHubSearchQuery())

  const changeQuery = useCallback(
    (next: string) => {
      setQuery(next)
      setHubSearchQuery(next)
      void navigate({
        to: route.hub.index,
        search: (prev: SearchParams) => ({
          ...prev,
          q: next.trim() || undefined,
        }),
        replace: true,
      })
    },
    [navigate]
  )

  const selectModel = useCallback(
    (modelId: string | null) => {
      void navigate({
        to: route.hub.index,
        search: (prev: SearchParams) => ({
          ...prev,
          model: modelId ?? undefined,
        }),
        replace: modelId === null,
      })
    },
    [navigate]
  )

  return (
    <VoiceHub
      categoryTabs={categoryTabs}
      query={query}
      onQueryChange={changeQuery}
      selectedModelId={modelSearchParam ?? null}
      onSelectModel={selectModel}
    />
  )
}

function AudioHubContent({ categoryTabs }: { categoryTabs?: ReactNode }) {
  const { navigate, search: hubSearch } = useHubLocation()
  const { q: querySearchParam, model: modelSearchParam } =
    hubSearch
  const [query, setQuery] = useState(querySearchParam ?? getHubSearchQuery())

  const changeQuery = useCallback(
    (next: string) => {
      setQuery(next)
      setHubSearchQuery(next)
      void navigate({
        to: route.hub.index,
        search: (prev: SearchParams) => ({
          ...prev,
          q: next.trim() || undefined,
        }),
        replace: true,
      })
    },
    [navigate]
  )

  const selectModel = useCallback(
    (modelId: string | null) => {
      void navigate({
        to: route.hub.index,
        search: (prev: SearchParams) => ({
          ...prev,
          model: modelId ?? undefined,
        }),
        replace: modelId === null,
      })
    },
    [navigate]
  )

  return (
    <AudioHub
      categoryTabs={categoryTabs}
      query={query}
      onQueryChange={changeQuery}
      selectedModelId={modelSearchParam ?? null}
      onSelectModel={selectModel}
    />
  )
}

function MediaHubContent({
  onFindLoras,
  modality,
  categoryTabs,
}: {
  modality: DiffusionModality
  onFindLoras?: (source: string) => void
  categoryTabs?: ReactNode
}) {
  const { navigate, search: hubSearch } = useHubLocation()
  const { q: querySearchParam, model: modelSearchParam } =
    hubSearch
  // One search box for every category: switching keeps what was typed.
  const [query, setQuery] = useState(querySearchParam ?? getHubSearchQuery())

  const changeQuery = useCallback(
    (next: string) => {
      setQuery(next)
      setHubSearchQuery(next)
      void navigate({
        to: route.hub.index,
        search: (prev: SearchParams) => ({
          ...prev,
          q: next.trim() || undefined,
        }),
        replace: true,
      })
    },
    [navigate]
  )

  const selectFamily = useCallback(
    (familyId: string | null) => {
      void navigate({
        to: route.hub.index,
        search: (prev: SearchParams) => ({
          ...prev,
          model: familyId ?? undefined,
        }),
        replace: familyId === null,
      })
    },
    [navigate]
  )

  return (
    <MediaHub
      onFindLoras={onFindLoras}
      modality={modality}
      categoryTabs={categoryTabs}
      query={query}
      onQueryChange={changeQuery}
      selectedFamilyId={modelSearchParam ?? null}
      onSelectFamily={selectFamily}
    />
  )
}

function ChatHub({
  agent,
  categoryTabs,
  onFindLoras,
}: {
  agent?: boolean
  categoryTabs?: ReactNode
  onFindLoras?: (source: string) => void
}) {
  const { t } = useTranslation()
  const { navigate, search: hubSearch } = useHubLocation()
  const serviceHub = useServiceHub()
  const listScrollRef = useRef<HTMLDivElement>(null)
  const huggingfaceToken = useGeneralSetting((state) => state.huggingfaceToken)
  const scanLocalModelsEnabled = useGeneralSetting((s) => s.scanLocalModels)
  const {
    q: querySearchParam,
    model: modelSearchParam,
    repo: repoSearchParam,
    engine: engineSearchParam,
    provider: providerSearchParam,
    installed: installedSearchParam,
  } = hubSearch

  const linkedRepo =
    modelSearchParam && repoSearchParam === modelSearchParam
      ? modelSearchParam
      : null

  const catalogSnapshot = useModelCatalogStore((s) => s.catalog)
  const catalogIndexPayload = useModelCatalogStore((s) => s.index)

  const { sources, fetchSources, loading } = useModelSources(
    useShallow((state) => ({
      sources: state.sources,
      fetchSources: state.fetchSources,
      loading: state.loading,
    }))
  )

  const providers = useModelProvider((state) => state.providers)
  const setProviders = useModelProvider((state) => state.setProviders)
  const splashAvailable = providers.some(({ provider }) => provider === 'splash')
  const [splashCatalog, setSplashCatalog] = useState<Awaited<
    ReturnType<typeof unifiedModelCatalog>
  >>()
  useEffect(() => {
    if (!splashAvailable) return
    let active = true
    void unifiedModelCatalog()
      .then((catalog) => {
        if (active) setSplashCatalog(catalog)
      })
      .catch((error) => console.warn('Splash catalog unavailable', error))
    return () => {
      active = false
    }
  }, [splashAvailable])

  const { total_memory, gpus, cpuArch } = useHardware(
    useShallow((s) => ({
      total_memory: s.hardwareData.total_memory,
      gpus: s.hardwareData.gpus,
      cpuArch: s.hardwareData.cpu.arch,
    }))
  )
  const budgetBytes = useMemo(
    () => getMemoryBudgetBytes({ total_memory, gpus }),
    [total_memory, gpus]
  )

  const [searchValue, setSearchValue] = useState(
    querySearchParam ?? (linkedRepo || agent ? '' : getHubSearchQuery())
  )
  const [debouncedSearchValue, setDebouncedSearchValue] = useState(searchValue)
  // Every managed engine's state in the Hub (vLLM, TensorRT-LLM), each by its own plan.
  const managedHubs = useManagedHubStates()
  const visibleManaged = managedHubs
    .filter((entry) => entry.hub.visible)
    .map((entry) => entry.engine.id)
    .join(',')
  // Sort and toggles are saved; the format is GGUF on every launch and kept only for this one
  // (`hub-session.ts`). A format this machine does not offer (yet) reads as GGUF.
  const [storedFilters, setFilters] = useState<HubFilterState>(() => {
    const saved = readHubFilters()
    if (agent) return { ...saved, formats: ['gguf'], toolsOnly: true, uncensored: false }
    const format = getHubFormat()
    return format
      ? {
          ...saved,
          formats: [format],
          engine: getHubEngine() ?? undefined,
          splashFormat: getSplashHubFormat(),
        }
      : saved
  })
  const prismHubVisible = usePrismHubVisible()
  const foundryLocalHubVisible = useFoundryLocalHubVisible()
  const liteRtLmHubVisible = useLiteRtLmHubVisible()
  const geniexHubVisible = useGeniexHubVisible()
  const fastFlowLmHubVisible = useFastFlowLmHubVisible()
  const availableFormats = useMemo(
    () =>
      hubFormats({
        mlx: IS_MACOS,
        managed: visibleManaged === '' ? [] : visibleManaged.split(','),
        prism: prismHubVisible,
        foundryLocal: foundryLocalHubVisible,
        liteRtLm: liteRtLmHubVisible,
        geniex: geniexHubVisible,
        fastFlowLm: fastFlowLmHubVisible,
        strata:
          IS_TAURI &&
          !IS_IOS &&
          !IS_ANDROID &&
          (!IS_MACOS || cpuArch === 'aarch64' || cpuArch === 'arm64'),
      }),
    [
      visibleManaged,
      prismHubVisible,
      foundryLocalHubVisible,
      liteRtLmHubVisible,
      geniexHubVisible,
      fastFlowLmHubVisible,
      cpuArch,
    ]
  )
  const hubEngines = useHubEngines(availableFormats)
  const filters = useMemo(() => {
    const normalized = normalizeHubFilters(storedFilters, availableFormats)
    if (
      (normalized.engine === 'atomic-engine' &&
        !hubEngines.some((engine) => engine.id === 'atomic-engine')) ||
      (normalized.engine === 'splash' && !splashAvailable)
    ) {
      return { ...normalized, engine: undefined }
    }
    return normalized
  }, [storedFilters, availableFormats, hubEngines, splashAvailable])
  const splashSelected =
    filters.engine === 'splash' ||
    (providerSearchParam === 'splash' && splashAvailable)
  const activeFormat = splashSelected ? undefined : filters.formats[0]
  const showOnlyDownloaded = installedSearchParam === true
  const setShowOnlyDownloaded = useCallback(
    (checked: boolean) => {
      void navigate({
        to: route.hub.index,
        search: (prev: SearchParams) => ({
          ...prev,
          installed: checked || undefined,
        }),
        replace: true,
      })
    },
    [navigate]
  )
  const [isSearching, setIsSearching] = useState(false)
  const [hfSearching, setHfSearching] = useState(false)
  const [huggingFaceRepo, setHuggingFaceRepo] = useState<CatalogModel | null>(
    null
  )
  const [hfCandidates, setHfCandidates] = useState<CatalogModel[]>([])
  const [deepLinkedModel, setDeepLinkedModel] = useState<CatalogModel | null>(
    null
  )
  const hfCandidatesFetchedForRef = useRef<string>('')
  const exactRepoTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const updateFilters = useCallback((next: HubFilterState) => {
    setFilters(next)
    if (agent) return
    setHubFormat(next.formats[0] ?? null)
    setHubEngine(next.engine ?? null)
    setSplashHubFormat(next.splashFormat)
    writeHubFilters(next)
  }, [agent])

  // A link into the Hub that names a format (`?engine=`) opens on it, as if it
  // were picked from the filter, then leaves the URL: coming back to this page
  // must not undo a format chosen since. Kept as named: a format not offered
  // (yet — the provider list may still be loading) reads as GGUF meanwhile.
  useEffect(() => {
    const selectSplash = providerSearchParam === 'splash' && splashAvailable
    if (!selectSplash && !engineSearchParam) return
    const linkedFilters = engineSearchParam === 'atomic-engine'
      ? { ...storedFilters, formats: ['gguf' as const], engine: 'atomic-engine' as const }
      : engineSearchParam ? { ...storedFilters, formats: [engineSearchParam] } : storedFilters
    updateFilters(selectSplash ? { ...linkedFilters, engine: 'splash', splashFormat: undefined } : linkedFilters)
    void navigate({
      to: route.hub.index,
      search: (prev: SearchParams) => ({
        ...prev, engine: undefined, provider: selectSplash ? undefined : prev.provider,
      }),
      replace: true,
    })
    // Once per link: the filters it overrides are not a reason to apply it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineSearchParam, providerSearchParam, splashAvailable])

  // MiniSearch resolves a query against ~3k models in single-digit ms, so a
  // long debounce only leaves the previous query's results on screen — read
  // as a flicker. Clearing the field bypasses the debounce entirely.
  useEffect(() => {
    if (searchValue === '') {
      setDebouncedSearchValue('')
      return
    }
    const handler = setTimeout(() => setDebouncedSearchValue(searchValue), 80)
    return () => clearTimeout(handler)
  }, [searchValue])

  useEffect(() => {
    void fetchSources()
  }, [fetchSources])

  // Re-list engines on Hub enter / window focus so a deleted external file
  // shows its broken badge.
  useEffect(() => {
    if (!scanLocalModelsEnabled) return
    let cancelled = false
    const refresh = () => {
      serviceHub
        .providers()
        .getProviders()
        .then((fetched) => {
          if (!cancelled) setProviders(fetched)
        })
        .catch(() => {})
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      cancelled = true
      window.removeEventListener('focus', refresh)
    }
  }, [scanLocalModelsEnabled, serviceHub, setProviders])

  // The curated list carries a GGUF and an MLX entry per model. Showing both
  // at once would list every model twice, so MLX picks surface only once the
  // user narrows the format filter to MLX alone.
  const picksFormat: StaffPickFormat =
    filters.formats.length === 1 && filters.formats[0] === 'mlx'
      ? 'mlx'
      : 'gguf'
  const staffPickItems = useStaffPicks(sources, picksFormat)
  // A managed engine's format (vLLM, TensorRT-LLM) lists its descriptor's
  // curated models and a narrowed feed of any safetensors repository instead of
  // the picks and the catalog.
  const listSources = hubListSources(activeFormat ?? 'gguf')
  const managedSelected = managedEngine(activeFormat)
  const managedFormat = managedSelected !== undefined
  const managedHub =
    managedHubs.find((entry) => entry.engine.id === managedSelected?.id)?.hub ??
    UNKNOWN_HUB_STATE
  // PrismML lists the Bonsai families of the core's model rules: no picks, no
  // catalog, no Hugging Face feed or search.
  const prismFormat = activeFormat === 'atomic-prism'
  const prismFamilies = usePrismFamilies(prismFormat)
  // Foundry Local lists conf's curated models, then Microsoft's catalog: no picks, no catalog, no
  // Hugging Face feed or search (change add-foundry-local).
  const foundryFormat = activeFormat === 'foundry-local'
  const foundryLocal = useFoundryLocalHub(foundryFormat && !showOnlyDownloaded)
  // LiteRT-LM lists conf's curated models, then its Hugging Face organisations' repositories, which
  // its own client reads: the GGUF feed and search are not asked (change add-litert-lm-runtime).
  const liteRtFormat = activeFormat === 'litert-lm'
  const liteRtLm = useLiteRtLmHub(
    liteRtFormat && !showOnlyDownloaded,
    debouncedSearchValue.trim()
  )
  // GenieX lists conf's curated GGUF models and AI Hub bundles, then the Hugging Face GGUF
  // repositories the catalog search finds, read by its own client (change add-geniex-runtime).
  const strataFormat = activeFormat === 'strata'
  const showStrataRecommended =
    IS_MACOS &&
    availableFormats.includes('strata') &&
    activeFormat === 'gguf' &&
    !filters.engine &&
    !debouncedSearchValue.trim() &&
    !filters.uncensored
  const strata = useStrataHub(
    !showOnlyDownloaded && (strataFormat || showStrataRecommended),
    IS_MACOS && strataFormat && !showOnlyDownloaded
  )
  const fastFlowLmFormat = activeFormat === 'fastflowlm'
  const fastFlowLm = useFastFlowLmHub(fastFlowLmFormat && !showOnlyDownloaded)
  const geniexFormat = activeFormat === 'geniex'
  const geniex = useGeniexHub(
    geniexFormat && !showOnlyDownloaded,
    debouncedSearchValue.trim()
  )
  // Formats whose list is their own: nothing is asked of Hugging Face under them.
  const atomicSelected = filters.engine === 'atomic-engine'
  const ownListFormat =
    atomicSelected ||
    prismFormat ||
    foundryFormat ||
    liteRtFormat ||
    geniexFormat ||
    strataFormat ||
    fastFlowLmFormat

  // Under a managed engine's format the engine's state comes first: what blocks
  // it, or nothing at all until the core has answered. "Downloaded" lists what
  // is on disk whatever the format, so it is never replaced.
  const managedPanel: 'blocked' | 'checking' | null =
    !managedFormat || showOnlyDownloaded
      ? null
      : managedHub.state === 'blocked'
        ? 'blocked'
        : managedHub.state === 'unknown'
          ? 'checking'
          : null

  // Uncensored builds are a search of their own: the curated picks carry none,
  // so the filter opens the whole catalog plus Hugging Face even with no query.
  const isSearchMode =
    debouncedSearchValue.length > 0 || showOnlyDownloaded || filters.uncensored

  // Under the picks, the rest of Hugging Face in the order the sort dropdown
  // names — its own trending score by default — a page at a time.
  const feed = useHuggingFaceFeed(
    listSources.feedFormat,
    FEED_SORT_FOR[filters.sort],
    !isSearchMode && !managedPanel && !ownListFormat
  )
  const uncensoredQueries = useMemo(
    () => huggingFaceQueries(debouncedSearchValue, true),
    [debouncedSearchValue]
  )
  const uncensoredFeed = useHuggingFaceFeed(
    listSources.feedFormat,
    FEED_SORT_FOR[filters.sort],
    filters.uncensored && !managedPanel && !ownListFormat,
    uncensoredQueries[0] ?? ''
  )
  const abliteratedFeed = useHuggingFaceFeed(
    listSources.feedFormat,
    FEED_SORT_FOR[filters.sort],
    filters.uncensored &&
      !managedPanel &&
      !ownListFormat &&
      uncensoredQueries.length > 1,
    uncensoredQueries[1] ?? ''
  )

  // The curated models of the engine's descriptor, and what narrows the feed:
  // its architectures and this machine's cards.
  const managedCurated = useManagedCurated(
    managedSelected?.id ?? '',
    managedFormat && !managedPanel ? managedHub.descriptorId : null
  )
  const managedGpus = useManagedEnvironmentStore(
    (state) => selectEnvironment(state)?.gpus ?? NO_GPUS
  )
  const managedContext = useMemo<ManagedPrefilterContext>(
    () => ({
      engineId: managedSelected?.id ?? '',
      supportedArchitectures: managedCurated.supportedArchitectures,
      gpus: managedGpus,
    }),
    [managedSelected?.id, managedCurated.supportedArchitectures, managedGpus]
  )

  // ---- Staff picks mode -------------------------------------------------

  const staffPickModels = useMemo(
    () =>
      staffPickItems
        .filter((item) => item.model !== null)
        .map((item) => item.model as CatalogModel),
    [staffPickItems]
  )

  const pickByRepo = useMemo(() => {
    const map = new Map<string, StaffPick>()
    for (const item of staffPickItems) {
      if (item.model) map.set(item.model.model_name, item.pick)
    }
    return map
  }, [staffPickItems])

  // ---- Search mode ------------------------------------------------------

  const searchMatches = useMemo(() => {
    const searchService = getModelSearchService()
    searchService.configure(catalogSnapshot, catalogIndexPayload)
    if (debouncedSearchValue.length === 0) return sources
    const scored = searchService.search(debouncedSearchValue, { limit: 500 })
    if (scored.length === 0) return []
    const bySource = new Map(sources.map((m) => [m.model_name, m]))
    const ordered: CatalogModel[] = []
    const seen = new Set<string>()
    for (const hit of scored) {
      if (seen.has(hit.model_name)) continue
      const original = bySource.get(hit.model_name)
      if (!original) continue
      seen.add(hit.model_name)
      ordered.push(original)
    }
    return ordered
  }, [debouncedSearchValue, catalogSnapshot, catalogIndexPayload, sources])

  // Every locally installed model, not the catalog narrowed down to the ones it
  // happens to carry: a model imported by hand or found by the local scan has
  // no catalog entry to filter to.
  //
  // Reading `providers` reactively (rather than via `getState()`) is what makes
  // a downloaded/deleted model appear or vanish immediately (ATO-180).
  //
  // The staff picks claim their downloads too: onboarding offers picks the
  // catalog does not index, and the Hub must recognise the file it fetched.
  const installedCatalog = useMemo(
    () => withStaffPicks(sources, staffPickModels),
    [sources, staffPickModels]
  )
  const installedModels = useMemo(
    () =>
      showOnlyDownloaded
        ? collectInstalledModels(installedCatalog, providers)
        : [],
    [showOnlyDownloaded, installedCatalog, providers]
  )

  const installedResults = useMemo(
    () => filterInstalledBySearch(installedModels, debouncedSearchValue),
    [installedModels, debouncedSearchValue]
  )

  const catalogResults = useMemo(
    () =>
      listSources.catalog
        ? searchMatches.filter((model) => !isUnsupportedBaseGemmaMlx(model))
        : [],
    [listSources.catalog, searchMatches]
  )

  // A repository typed in full under a managed engine's format is shown as it is, whatever
  // the prefilter would say: the core's verdict in its card is the answer. A
  // bare word is not one — the lookup behind it finds GGUF repositories.
  const managedExactRepo = useMemo<CatalogModel | null>(() => {
    if (!managedFormat || !huggingFaceRepo) return null
    const typed = normalizeRepository(debouncedSearchValue).toLowerCase()
    if (huggingFaceRepo.model_name.toLowerCase() !== typed) return null
    return { ...huggingFaceRepo, is_mlx: false, is_managed: true }
  }, [managedFormat, huggingFaceRepo, debouncedSearchValue])

  // Exact-repo lookup: the user pasted a full `owner/name`.
  const fetchExactRepo = useCallback(
    (rawValue: string) => {
      const normalized = rawValue.trim()
      if (normalized.length < 3) return

      setIsSearching(true)
      if (exactRepoTimeoutRef.current) {
        clearTimeout(exactRepoTimeoutRef.current)
      }
      exactRepoTimeoutRef.current = setTimeout(async () => {
        try {
          const repoInfo = await serviceHub
            .models()
            .fetchHuggingFaceRepo(normalized, huggingfaceToken)
          if (repoInfo) {
            setHuggingFaceRepo(
              serviceHub.models().convertHfRepoToCatalogModel(repoInfo)
            )
          }
        } catch (error) {
          console.error('Error fetching repository info:', error)
        } finally {
          setIsSearching(false)
        }
      }, 500)
    },
    [serviceHub, huggingfaceToken]
  )

  // Long-tail Hugging Face fallback (Path B): fan out to HF's public search
  // when the curated catalog returns sparse hits for a non-trivial query.
  // Uncensored has cursor-based feeds of its own above; keeping it out of this
  // one-shot path removes the old 20-results-per-term ceiling.
  useEffect(() => {
    // Behind a managed engine's panel nothing is listed, so nothing is asked;
    // PrismML lists its own families only.
    if (showOnlyDownloaded || managedPanel || ownListFormat) {
      setHfCandidates((current) => (current.length > 0 ? [] : current))
      hfCandidatesFetchedForRef.current = ''
      return
    }
    if (filters.uncensored) {
      setHfCandidates((current) => (current.length > 0 ? [] : current))
      hfCandidatesFetchedForRef.current = ''
      setHfSearching(false)
      return
    }
    const query = debouncedSearchValue.trim()
    if (query.length < 3 || (!splashSelected && catalogResults.length >= 5)) {
      if (catalogResults.length >= 5) setHfCandidates([])
      return
    }
    const queries = huggingFaceQueries(query, false)
    const formats = splashSelected
      ? (['gguf', 'mlx', 'safetensors'] as const)
      : [managedFormat ? ('safetensors' as const) : undefined]
    const cacheKey =
      `${splashSelected ? formats.join(',') : listSources.feedFormat}\n${queries.join('\n')}`.toLowerCase()
    if (hfCandidatesFetchedForRef.current === cacheKey) return
    hfCandidatesFetchedForRef.current = cacheKey

    // A managed format's hits are narrowed by the prefilter afterwards, so it asks for more.
    const limit = managedFormat ? 30 : 10
    let cancelled = false
    let settled = false
    setHfSearching(true)
    const requests = queries.flatMap((q) =>
      formats.map((format) =>
        serviceHub
          .models()
          .searchHuggingFaceCandidates(q, huggingfaceToken, limit, format)
      )
    )
    const results = splashSelected
      ? Promise.allSettled(requests).then((outcomes) =>
          outcomes.flatMap((result) =>
            result.status === 'fulfilled' ? [result.value] : []
          )
        )
      : Promise.all(requests)
    results
      .then((batches) => {
        if (cancelled) return
        if (splashSelected) {
          setHfCandidates(batches.flat().filter(({ model_name }) => !!model_name))
          return
        }
        const seen = new Set(catalogResults.map((m) => m.model_name))
        if (huggingFaceRepo) seen.add(huggingFaceRepo.model_name)
        const merged: CatalogModel[] = []
        for (const candidate of batches.flat()) {
          if (!candidate.model_name || seen.has(candidate.model_name)) continue
          seen.add(candidate.model_name)
          merged.push(candidate)
        }
        setHfCandidates(merged)
      })
      .catch(() => {
        if (!cancelled) setHfCandidates([])
      })
      .finally(() => {
        settled = true
        if (!cancelled) setHfSearching(false)
      })
    return () => {
      cancelled = true
      setHfSearching(false)
      // A run superseded mid-flight (the catalog finished loading, say) drops
      // its answer, so let the next run ask again instead of hitting the cache.
      if (!settled) hfCandidatesFetchedForRef.current = ''
    }
  }, [
    debouncedSearchValue,
    catalogResults,
    showOnlyDownloaded,
    filters.uncensored,
    serviceHub,
    huggingfaceToken,
    huggingFaceRepo,
    managedFormat,
    splashSelected,
    managedPanel,
    ownListFormat,
    listSources.feedFormat,
  ])

  // ---- Unified list -----------------------------------------------------

  const listItems = useMemo<HubListItem[]>(() => {
    if (managedPanel) return []
    if (splashSelected && !showOnlyDownloaded) {
      const exact = huggingFaceRepo ? [huggingFaceRepo] : []
      const inputs = isSearchMode
        ? [
            ...exact,
            ...catalogResults,
            ...hfCandidates,
            ...uncensoredFeed.models,
            ...abliteratedFeed.models,
          ]
        : [...staffPickModels, ...sources, ...feed.models]
      const filtersMatch = splashHubCards(inputs, splashCatalog).filter(
        (model) => matchesSplashFormat(model, filters.splashFormat) &&
          (!filters.uncensored || isUncensoredModel(model))
      )
      const query = debouncedSearchValue.trim().toLowerCase()
      const exactMatches = new Set(inputs.map((model) => hubRepoId(model).toLowerCase()))
      const cards = filtersMatch.filter((model) => !query ||
        exactMatches.has(hubRepoId(model).toLowerCase()) ||
        [model.model_name, model.description, ...(model.splashProfiles ?? []).map(({ id }) => id)]
          .some((value) => value.toLowerCase().includes(query))
      )
      return sortModels(cards, filters.sort).map((model) => ({
        model,
        fromHuggingFace: Boolean(model.splashCandidate),
      }))
    }
    if (atomicSelected) {
      const cards = filterInstalledBySearch(
        [...atomicEngineDiscoveryCards().values()],
        debouncedSearchValue
      )
      const installed = showOnlyDownloaded
        ? cards.filter((model) =>
            model.quants?.some((q) =>
              findInstalledLocalModel(
                providers,
                quantModelIds(model, q.model_id),
                ['atomic-engine', ...LLAMACPP_PROVIDERS]
              )
            )
          )
        : cards
      return applyHubFilters(installed, filters, { applyFitFilter: false }).map(
        (model) => ({
          model: withInstalledAtomicTools(model, providers),
          pick: pickByRepo.get(model.model_name),
        })
      )
    }
    if (showOnlyDownloaded) {
      // The format and fit filters describe what to look for in the catalog;
      // applied here they would hide models the user already has on disk.
      // Uncensored is about the model itself, so it still narrows the list.
      const installed = filters.uncensored
        ? installedResults.filter(isUncensoredModel)
        : installedResults
      return sortModels(installed, filters.sort).map((model) => {
        const pick = pickByRepo.get(model.model_name)
        // The installed file's reported capability supersedes the staff pick.
        if (!pick?.categories) return { model, pick }
        return { model, pick: { ...pick, categories: [
          ...pick.categories.filter((category) => category !== 'tools'),
          ...(model.tools ? ['tools' as const] : []),
        ] } }
      })
    }

    if (foundryFormat) {
      // Curated first, then Microsoft's catalog, each narrowed by name. Sizes are a variant's, not
      // a GGUF quant's, so the fit filter does not apply; the card shows each variant's verdict.
      const rows = foundryLocalRows({
        curated: foundryLocal.curated,
        catalog: foundryLocal.catalog,
        query: debouncedSearchValue,
      })
      return rows.map((row) => ({
        model: row.model,
        section: t(
          row.section === 'curated'
            ? 'hub:foundryLocal.curated'
            : 'hub:foundryLocal.microsoftCatalog'
        ),
      }))
    }

    if (liteRtFormat) {
      // Curated first, then Hugging Face, each narrowed by name. Sizes are a variant's file, so the
      // fit filter does not apply; the card shows each variant's verdict.
      const rows = liteRtLmRows({
        curated: liteRtLm.curated,
        huggingFace: liteRtLm.huggingFace,
        query: debouncedSearchValue,
      })
      return rows.map((row) => ({
        model: row.model,
        section: t(
          row.section === 'curated'
            ? 'hub:liteRtLm.curated'
            : 'hub:liteRtLm.huggingFace'
        ),
      }))
    }

    if (strataFormat) {
      const words = debouncedSearchValue.toLowerCase().split(/\s+/).filter(Boolean)
      return strata.models
        .filter((model) => words.every((word: string) =>
          [model.model_name, model.description, ...(model.strataVariants?.map((variant) => variant.name) ?? [])]
            .join(' ').toLowerCase().includes(word)
        ))
        .map((model) => ({
          model,
          section: 'Strata',
          strataDiskBlocked: model.strataVariants
            ? model.strataVariants.every((variant) => strata.diskBlocked.has(variant.variant_id))
            : !!model.strata && strata.diskBlocked.has(model.strata.variant_id),
        }))
    }

    if (fastFlowLmFormat) {
      const words = debouncedSearchValue
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
      return fastFlowLm.models
        .filter((model) =>
          words.every((word: string) =>
            `${model.model_name} ${model.description}`
              .toLowerCase()
              .includes(word)
          )
        )
        .map((model) => ({ model, section: t('hub:fastflowlm.catalog') }))
    }

    if (geniexFormat) {
      // The GGUF shelf (curated, then Hugging Face) and the AI Hub shelf for this chip, each
      // narrowed by name. Sizes are a model's own file or bundle, so the fit filter does not apply;
      // the card shows the core's verdict per device.
      const rows = geniexRows({
        curated: geniex.curated,
        huggingFace: geniex.huggingFace,
        bundles: geniex.bundles,
        chip: geniex.chip,
        query: debouncedSearchValue,
      })
      return rows.map((row) => ({
        model: row.model,
        section: t(
          row.section === 'gguf'
            ? 'hub:geniex.shelfGguf'
            : 'hub:geniex.shelfAiHub'
        ),
      }))
    }

    if (prismFormat) {
      // A search narrows the families by name; fit and Uncensored apply as
      // they do to any GGUF.
      const query = debouncedSearchValue.trim().toLowerCase()
      const matching = query
        ? prismFamilies.models.filter(
            (model) =>
              model.model_name.toLowerCase().includes(query) ||
              model.description.toLowerCase().includes(query)
          )
        : prismFamilies.models
      const filtered = applyHubFilters(
        matching,
        { ...filters, formats: ['gguf'] },
        { budgetBytes, applyFitFilter: true }
      )
      return filtered.map((model) => ({
        model,
        section: t('hub:prismCurated'),
      }))
    }

    if (!isSearchMode && managedFormat) {
      // The feed waits for the descriptor's architectures: narrowed only once
      // they arrive, its rows would vanish under the pointer.
      const rows = managedBrowseRows({
        curated: managedCurated.models,
        feed: managedCurated.loading ? [] : feed.models,
        context: managedContext,
      })
      return rows.map((row) => ({
        model: row.model,
        fromHuggingFace: row.section !== 'curated',
        section: t(
          row.section === 'curated' && managedSelected
            ? hubKey(managedSelected)('curated')
            : 'hub:feedTitle'
        ),
      }))
    }

    if (!isSearchMode) {
      const filtered = applyHubFilters(staffPickModels, filters, {
        budgetBytes,
        applyFitFilter: true,
      })
      const picks: HubListItem[] = filtered.map((model) => ({
        model,
        pick: pickByRepo.get(model.model_name),
        section: t('hub:staffPicks'),
      }))
      if (showStrataRecommended && strata.recommended) {
        picks.push({
          model: strata.recommended,
          section: t('hub:staffPicks'),
        })
      }

      // Include AtomicChat builds from the catalog even when they are absent
      // from the first page of the global Hugging Face listing.
      const taken = new Set(
        staffPickModels.map((m) => m.model_name.toLowerCase())
      )
      const bySource = new Map(
        sources.map((m) => [m.model_name.toLowerCase(), m])
      )
      const catalogBuilds = sources.filter(
        (model) =>
          isAtomicChatRepo(model) &&
          modelFormat(model) === picksFormat &&
          (picksFormat === 'mlx'
            ? model.safetensors_files?.length
            : model.quants?.length)
      )
      const atomicModels: CatalogModel[] = []
      const communityModels: CatalogModel[] = []
      for (const entry of [...catalogBuilds, ...feed.models]) {
        const key = entry.model_name.toLowerCase()
        if (taken.has(key)) continue
        taken.add(key)
        const model =
          bySource.get(key) ?? feed.details.get(entry.model_name) ?? entry
        if (isUnsupportedBaseGemmaMlx(model)) continue
        // A size the row does not know yet cannot fail the fit filter.
        if (
          filters.onlyFitting &&
          budgetBytes > 0 &&
          modelDownloadSizeText(model) !== undefined &&
          !modelFitsBudget(model, budgetBytes)
        ) {
          continue
        }
        if (isAtomicChatRepo(model)) atomicModels.push(model)
        else communityModels.push(model)
      }
      const feedRows = [
        ...sortModels(atomicModels, filters.sort),
        ...communityModels,
      ].map((model) => ({
        model,
        fromHuggingFace: true,
        section: t('hub:feedTitle'),
      }))
      return [...picks, ...feedRows]
    }

    const seen = new Set(catalogResults.map((m) => m.model_name))
    const head: CatalogModel[] =
      huggingFaceRepo &&
      !seen.has(huggingFaceRepo.model_name) &&
      catalogResults.length < 5
        ? [huggingFaceRepo]
        : []
    for (const model of head) seen.add(model.model_name)

    // A managed row keeps its listing entry: a card fetched for the same
    // repository as a GGUF or MLX row carries none of its architectures.
    const pagedUncensored = !filters.uncensored
      ? []
      : managedFormat
        ? [...uncensoredFeed.models, ...abliteratedFeed.models]
        : [...uncensoredFeed.models, ...abliteratedFeed.models].map(
            (model) => uncensoredFeed.details.get(model.model_name) ?? model
          )

    if (managedFormat) {
      const rows = managedSearchRows({
        exact: managedExactRepo,
        candidates: filters.uncensored ? pagedUncensored : hfCandidates,
        context: managedContext,
      })
      const exact = rows
        .filter((row) => row.section === 'exact')
        .map((row) => row.model)
      // The memory-budget fit is a GGUF reading of system memory; managed
      // weights were already weighed against the cards by the prefilter.
      const found = applyHubFilters(
        rows.filter((row) => row.section !== 'exact').map((row) => row.model),
        filters,
        { applyFitFilter: false }
      )
      return [...exact, ...found].map((model) => ({
        model,
        fromHuggingFace: true,
        section: filters.uncensored ? t('hub:uncensored') : undefined,
      }))
    }
    // A search hit carries no file list, so the detail panel has nothing to
    // offer for download until the card fetched for the selected row replaces
    // it — the same swap the feed and the uncensored listing make.
    const tailSource = filters.uncensored
      ? pagedUncensored
      : hfCandidates.map((model) => feed.details.get(model.model_name) ?? model)
    const tail = tailSource.filter((candidate) => {
      if (
        seen.has(candidate.model_name) ||
        isUnsupportedBaseGemmaMlx(candidate)
      ) {
        return false
      }
      seen.add(candidate.model_name)
      return true
    })

    const hfNames = new Set([
      ...head.map((m) => m.model_name),
      ...tail.map((m) => m.model_name),
    ])

    const filtered = applyHubFilters(
      [...head, ...catalogResults, ...tail],
      filters,
      { budgetBytes, applyFitFilter: true }
    )

    return filtered.map((model) => ({
      model,
      fromHuggingFace: hfNames.has(model.model_name),
      section: filters.uncensored ? t('hub:uncensored') : undefined,
    }))
  }, [
    managedPanel,
    splashSelected,
    splashCatalog,
    managedFormat,
    prismFormat,
    prismFamilies.models,
    foundryFormat,
    foundryLocal.curated,
    foundryLocal.catalog,
    liteRtFormat,
    liteRtLm.curated,
    liteRtLm.huggingFace,
    strataFormat,
    strata.models,
    strata.recommended,
    strata.diskBlocked,
    showStrataRecommended,
    fastFlowLmFormat,
    fastFlowLm.models,
    geniexFormat,
    geniex.curated,
    geniex.huggingFace,
    geniex.bundles,
    geniex.chip,
    debouncedSearchValue,
    managedCurated.models,
    managedCurated.loading,
    managedContext,
    managedSelected,
    managedExactRepo,
    isSearchMode,
    showOnlyDownloaded,
    installedResults,
    atomicSelected,
    providers,
    picksFormat,
    staffPickModels,
    pickByRepo,
    catalogResults,
    huggingFaceRepo,
    hfCandidates,
    uncensoredFeed.models,
    uncensoredFeed.details,
    uncensoredFeed.detailsVersion,
    abliteratedFeed.models,
    abliteratedFeed.detailsVersion,
    filters,
    budgetBytes,
    sources,
    feed.models,
    feed.details,
    // The details map keeps its identity; its version is what changes.
    feed.detailsVersion,
    t,
  ])

  const showLikesSort = useMemo(
    () => hasLikeData(listItems.map((item) => item.model)),
    [listItems]
  )

  // ---- Selection --------------------------------------------------------

  const selectedRepo = modelSearchParam ?? null

  const selectedItem = useMemo<HubListItem | null>(() => {
    if (!selectedRepo) return null
    const matches = (model: CatalogModel) =>
      model.model_name.toLowerCase() === selectedRepo.toLowerCase() ||
      (linkedRepo !== null &&
        hubRepoId(model).toLowerCase() === linkedRepo.toLowerCase())
    const listed = listItems.find((item) => matches(item.model))
    const cached =
      listed?.model ??
      (strata.recommended && matches(strata.recommended)
        ? strata.recommended
        : undefined) ??
      (splashAvailable ? splashHubCards([], splashCatalog).find(matches) : undefined) ??
      sources.find(matches)
    const resolved = deepLinkedModel && matches(deepLinkedModel) ? deepLinkedModel : null
    const model = splashSelected && cached && resolved
      ? mergeSplashModels(cached, resolved)
      : cached ?? resolved
    if (!model) return null

    const item = listed ?? { model, pick: pickByRepo.get(selectedRepo) }
    if (splashAvailable) {
      const enriched = withSplashProfiles(model, splashCatalog)
      if (enriched.splashProfiles?.length || enriched.splashCandidate) {
        return { ...item, model: enriched }
      }
    }
    // A link carries no format. Resolve bare safetensors the same way for a
    // cached card and a freshly fetched one. Keep an engine-specific card intact.
    if (
      (cached && repoSearchParam !== selectedRepo) ||
      !isSafetensorsCheckpoint(model)
    ) {
      return item
    }
    if (!visibleManaged)
      return { ...item, unserved: unservedCheckpoint(managedHubs) }
    return {
      ...item,
      model: { ...model, is_managed: true },
      format: managedSelected
        ? undefined
        : (visibleManaged.split(',')[0] as ModelFormat),
    }
  }, [
    selectedRepo,
    linkedRepo,
    listItems,
    strata.recommended,
    sources,
    deepLinkedModel,
    pickByRepo,
    repoSearchParam,
    visibleManaged,
    managedSelected,
    managedHubs,
    splashAvailable,
    splashSelected,
    splashCatalog,
  ])

  // Deep link into a repo the catalog does not carry: resolve it from HF once.
  useEffect(() => {
    if (!selectedRepo) return
    const needsSplashDetail = splashSelected && selectedItem?.model.splashCandidate &&
      !selectedItem.model.quants?.length && !selectedItem.model.safetensors_files?.length &&
      deepLinkedModel?.model_name.toLowerCase() !== (repoSearchParam ?? selectedRepo).toLowerCase()
    if (selectedItem && !needsSplashDetail) return
    const fallback =
      RECOMMENDED_MODEL_FALLBACKS[repoSearchParam ?? selectedRepo]
    if (fallback) {
      setDeepLinkedModel(fallback)
      return
    }
    let cancelled = false
    serviceHub
      .models()
      .fetchHuggingFaceRepo(repoSearchParam ?? selectedRepo, huggingfaceToken)
      .then((repo) => {
        if (cancelled || !repo) return
        setDeepLinkedModel(
          serviceHub.models().convertHfRepoToCatalogModel(repo)
        )
      })
      .catch((error) => {
        console.error('Failed to resolve deep-linked model:', error)
      })
    return () => {
      cancelled = true
    }
  }, [
    selectedRepo,
    selectedItem,
    splashSelected,
    deepLinkedModel,
    repoSearchParam,
    serviceHub,
    huggingfaceToken,
  ])

  // Opens a row, or closes the open one (`null`); one row is open at a time.
  const selectModel = useCallback(
    (repoId: string | null) => {
      const el = listScrollRef.current
      if (!agent) {
        hubScrollCache.q = searchValue.trim()
        hubScrollCache.offset = el ? el.scrollTop : 0
      }
      void navigate({
        to: route.hub.index,
        search: (prev: SearchParams) => ({
          ...prev,
          model: repoId ?? undefined,
        }),
        replace: repoId === null,
      })
    },
    [navigate, searchValue, agent]
  )

  // A repository typed in full under a managed format opens its card at once, to
  // show the core's verdict; once per repository, so a row picked afterwards
  // stays picked.
  const openedExactRef = useRef<string | null>(null)
  const exactRepoName = managedExactRepo?.model_name ?? null
  useEffect(() => {
    if (!exactRepoName || openedExactRef.current === exactRepoName) return
    openedExactRef.current = exactRepoName
    if (selectedRepo === exactRepoName) return
    void navigate({
      to: route.hub.index,
      search: (prev: SearchParams) => ({ ...prev, model: exactRepoName }),
      replace: true,
    })
  }, [exactRepoName, selectedRepo, navigate])

  // ---- URL sync ---------------------------------------------------------

  useEffect(() => {
    const current = querySearchParam ?? ''
    const next = debouncedSearchValue.trim()
    if (!agent) setHubSearchQuery(next)
    if (next === current) return
    void navigate({
      to: route.hub.index,
      search: (prev: SearchParams) => ({ ...prev, q: next || undefined }),
      replace: true,
    })
  }, [debouncedSearchValue, querySearchParam, navigate, agent])

  const handleSearchChange = (next: string) => {
    setIsSearching(false)
    setSearchValue(next)
    if (!agent) setHubSearchQuery(next)
    // Only drop the "found outside catalog" card when the new query can not
    // yield a result anyway (matches the `< 3` early return in
    // `fetchExactRepo`); clearing it on every keystroke read as a flicker.
    if (next.trim().length < 3) {
      setHuggingFaceRepo(null)
    }
    // A format with its own list asks Hugging Face nothing.
    if (!showOnlyDownloaded && !ownListFormat) {
      fetchExactRepo(next)
    }
  }

  // ---- Rows on screen ---------------------------------------------------

  // Restore the saved scroll offset once the list is populated after
  // back-navigation; the container can still be growing (clamping an early
  // `scrollTop`), so re-apply across a few frames until it sticks.
  const didRestoreScroll = useRef(false)
  const hasListItems = listItems.length > 0
  useEffect(() => {
    // A repository link reveals its own card, even if the previous visit saved an offset.
    if (agent || linkedRepo) {
      didRestoreScroll.current = true
      return
    }
    if (didRestoreScroll.current) return
    if (!hasListItems) return

    const target = hubScrollCache.offset
    const matchesQuery = hubScrollCache.q === (querySearchParam ?? '')
    if (target <= 0 || !matchesQuery) {
      didRestoreScroll.current = true
      return
    }

    let attempts = 0
    let frame: number
    const apply = () => {
      const el = listScrollRef.current
      if (!el) return
      didRestoreScroll.current = true
      hubScrollCache.offset = 0
      el.scrollTop = target
      attempts += 1
      if (Math.abs(el.scrollTop - target) > 2 && attempts < 12) {
        frame = requestAnimationFrame(apply)
      }
    }
    frame = requestAnimationFrame(apply)
    return () => cancelAnimationFrame(frame)
  }, [hasListItems, querySearchParam, linkedRepo, agent])

  // Whether the end of the list is on screen, as the table last measured it.
  // A ref, so a page that has just arrived is counted before the next is asked
  // for; the tick re-runs the paging below when the end comes into view.
  const endVisibleRef = useRef(false)
  const [endVisibleTick, setEndVisibleTick] = useState(0)
  const reportEndVisible = useCallback((visible: boolean) => {
    endVisibleRef.current = visible
    if (visible) setEndVisibleTick((tick) => tick + 1)
  }, [])

  // The next page is asked for while the end of the list is on screen. Feed
  // entries and list rows when a managed format's page last arrived, and how
  // many pages in a row added no row (see MANAGED_EMPTY_PAGES_LIMIT).
  const managedFeedPages = useRef({ format: '', feed: 0, rows: 0, empty: 0 })
  useEffect(() => {
    if (listItems.length === 0) return
    if (filters.uncensored) {
      if (endVisibleRef.current) {
        uncensoredFeed.loadMore()
        abliteratedFeed.loadMore()
      }
      return
    }
    if (isSearchMode) return
    if (managedFormat) {
      // vLLM and TensorRT-LLM share one feed but not one prefilter: pages one emptied may fill
      // rows for the other, so the count starts over with the format.
      const format = managedSelected?.id ?? ''
      if (managedFeedPages.current.format !== format) {
        managedFeedPages.current = { format, feed: 0, rows: 0, empty: 0 }
      }
      const seen = managedFeedPages.current
      if (feed.models.length !== seen.feed) {
        seen.empty = listItems.length > seen.rows ? 0 : seen.empty + 1
        seen.feed = feed.models.length
        seen.rows = listItems.length
      }
    }
    if (
      endVisibleRef.current &&
      !(
        managedFormat &&
        managedFeedPages.current.empty >= MANAGED_EMPTY_PAGES_LIMIT
      )
    ) {
      feed.loadMore()
    }
  }, [
    isSearchMode,
    managedFormat,
    managedSelected?.id,
    filters.uncensored,
    listItems.length,
    endVisibleTick,
    feed,
    uncensoredFeed,
    abliteratedFeed,
  ])

  // The rows on screen, as the table reports them: the Hugging Face rows among
  // them that still lack a size get their card fetched, a couple at a time, so
  // a fast scroll costs what it shows.
  const [visibleRows, setVisibleRows] = useState('')
  const reportVisibleRows = useCallback(
    (modelIds: string[]) => setVisibleRows(modelIds.join('\n')),
    []
  )
  const visibleFeedRepos = useMemo(() => {
    if (!visibleRows) return ''
    const byName = new Map(
      listItems.map((item) => [item.model.model_name, item])
    )
    return visibleRows
      .split('\n')
      .filter((id) => {
        const item = byName.get(id)
        return (
          !!item?.fromHuggingFace &&
          // A managed row needs no file sizes: its card asks the engines.
          !item.model.is_managed &&
          modelDownloadSizeText(item.model) === undefined
        )
      })
      .join('\n')
  }, [visibleRows, listItems])
  useEffect(() => {
    if (!visibleFeedRepos) return
    const repos = visibleFeedRepos.split('\n')
    if (filters.uncensored) {
      uncensoredFeed.ensureDetails(repos)
      abliteratedFeed.ensureDetails(repos)
      return
    }
    if (isSearchMode) return
    feed.ensureDetails(repos)
  }, [
    visibleFeedRepos,
    filters.uncensored,
    isSearchMode,
    feed,
    uncensoredFeed,
    abliteratedFeed,
  ])

  // An open feed row needs its card whether or not it is still on screen: its
  // download options come from it.
  useEffect(() => {
    if (!selectedItem?.fromHuggingFace) return
    const model = selectedItem.model
    if (model.is_managed) return
    if (modelDownloadSizeText(model) !== undefined) return
    feed.ensureDetails([model.model_name])
  }, [selectedItem, feed])

  // Hearts and the engine narrow what the list found; an open row stays on
  // screen even when they would hide it (a link can open any model), first.
  const onlyLiked = useModelLikes((state) => state.onlyLiked)
  const liked = useModelLikes((state) => state.liked)
  const availableEngineIds = useMemo(
    () => new Set(hubEngines.map((engine) => engine.id)),
    [hubEngines]
  )
  // The installed list holds every format: each of its rows reads as its own.
  const tableFormat = showOnlyDownloaded ? undefined : activeFormat
  const tableItems = useMemo(() => {
    let rows = splashAvailable && !splashSelected
      ? listItems.map((item) => ({ ...item, model: withSplashProfiles(item.model, splashCatalog) }))
      : listItems
    if (onlyLiked) {
      const ids = splashSelected ? new Set(liked.map((id) => id.toLowerCase())) : undefined
      rows = rows.filter(({ model }) =>
        ids ? ids.has(model.model_name.toLowerCase()) : liked.includes(model.model_name)
      )
    }
    if (filters.toolsOnly) rows = rows.filter(hubSupportsTools)
    const engine = filters.engine
    if (engine) {
      rows = rows.filter((item) =>
        modelEngineIds(item.model, tableFormat).includes(engine)
      )
    }
    if (
      !atomicSelected &&
      selectedItem &&
      (!filters.toolsOnly || (showOnlyDownloaded
        ? rows.some((item) => item.model.model_name === selectedItem.model.model_name)
        : hubSupportsTools(selectedItem))) &&
      (!engine ||
        modelEngineIds(selectedItem.model, tableFormat).includes(engine))
    ) {
      const index = rows.findIndex(
        (item) => item.model.model_name === selectedItem.model.model_name
      )
      if (index < 0) return [{ ...selectedItem, section: undefined }, ...rows]
      if (rows[index] !== selectedItem) {
        rows = [...rows]
        rows[index] = selectedItem
      }
    }
    return rows
  }, [
    listItems,
    onlyLiked,
    liked,
    filters.engine,
    filters.toolsOnly,
    showOnlyDownloaded,
    tableFormat,
    selectedItem,
    atomicSelected,
    splashAvailable,
    splashSelected,
    splashCatalog,
  ])

  const showLinkedCard = !!selectedItem && !!linkedRepo
  const isEmpty = tableItems.length === 0
  const uncensoredLoading =
    filters.uncensored && (uncensoredFeed.loading || abliteratedFeed.loading)
  const managedLoading =
    managedFormat && !isSearchMode && (managedCurated.loading || feed.loading)
  const showSkeleton =
    isEmpty &&
    !atomicSelected &&
    (strataFormat
      ? strata.loading
      : fastFlowLmFormat
        ? fastFlowLm.loading
        : prismFormat
          ? prismFamilies.loading
          : foundryFormat
            ? foundryLocal.loading
            : liteRtFormat
              ? liteRtLm.loading
              : geniexFormat
                ? geniex.loading
                : (loading && !isSearchMode) ||
                  hfSearching ||
                  uncensoredLoading ||
                  managedLoading)

  return (
    <div className="grid h-svh w-full min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]">
      <HubSearchToolbar
        modelType={categoryTabs}
        value={searchValue}
        onChange={handleSearchChange}
        placeholder={t('hub:searchPlaceholder')}
        busy={isSearching || hfSearching}
        controls={
          <HubFilters
            state={filters}
            onChange={updateFilters}
            showStrata={availableFormats.includes('strata')}
            showLikesSort={showLikesSort}
            showOnlyDownloaded={showOnlyDownloaded}
            onShowOnlyDownloadedChange={(checked) => {
              setShowOnlyDownloaded(checked)
              if (checked) {
                setHuggingFaceRepo(null)
              } else if (!ownListFormat) {
                fetchExactRepo(searchValue)
              }
            }}
          />
        }
      />

      <div className="col-start-1 row-start-2 flex min-h-0 min-w-0 flex-col">
        <div ref={listScrollRef} className="min-h-0 flex-1 overflow-y-auto p-2">
          {foundryFormat &&
            !showOnlyDownloaded &&
            foundryLocal.catalogUnavailable && (
              <p
                className="px-2 pb-2 text-xs text-muted-foreground"
                role="status"
              >
                {t('hub:foundryLocal.catalogUnavailable')}
              </p>
            )}
          {liteRtFormat &&
            !showOnlyDownloaded &&
            liteRtLm.huggingFaceUnavailable && (
              <p
                className="px-2 pb-2 text-xs text-muted-foreground"
                role="status"
              >
                {t('hub:liteRtLm.huggingFaceUnavailable')}
              </p>
            )}
          {strataFormat && !showOnlyDownloaded && strata.failed && (
            <p
              className="px-2 pb-2 text-xs text-muted-foreground"
              role="status"
            >
              {t('hub:strata.catalogUnavailable')}
            </p>
          )}
          {geniexFormat &&
            !showOnlyDownloaded &&
            geniex.qualcommUnavailable && (
              <p
                className="px-2 pb-2 text-xs text-muted-foreground"
                role="status"
              >
                {t('hub:geniex.qualcommUnavailable')}
              </p>
            )}
          {geniexFormat &&
            !showOnlyDownloaded &&
            geniex.huggingFaceUnavailable && (
              <p
                className="px-2 pb-2 text-xs text-muted-foreground"
                role="status"
              >
                {t('hub:geniex.huggingFaceUnavailable')}
              </p>
            )}
          {managedPanel === 'blocked' && !showLinkedCard ? (
            managedSelected && (
              <ManagedHubBlocked
                engine={managedSelected}
                blockers={managedHub.blockers}
              />
            )
          ) : managedPanel === 'checking' && !showLinkedCard ? (
            managedSelected && <ManagedHubChecking engine={managedSelected} />
          ) : showSkeleton ? (
            <div className="flex animate-pulse flex-col gap-2">
              {[...Array(6)].map((_, index) => (
                <div key={index} className="h-16 rounded-lg bg-muted" />
              ))}
            </div>
          ) : isEmpty ? (
            <HubNoResults
              message={
                onlyLiked
                  ? t('hub:noLikedModels')
                  : !isSearchMode &&
                      !atomicSelected &&
                      filters.onlyFitting &&
                      !managedFormat &&
                      !foundryFormat &&
                      !liteRtFormat &&
                      !geniexFormat &&
                      !strataFormat
                    ? t('hub:noFittingPicks')
                    : t('hub:noModels')
              }
              onClearSearch={
                searchValue.length > 0
                  ? () => handleSearchChange('')
                  : undefined
              }
            />
          ) : (
            <LocalModelTable
              onFindLoras={onFindLoras}
              onFindDspark={(source) =>
                void navigate({
                  to: route.hub.index,
                  search: { category: 'drafters', source },
                })
              }
              items={tableItems}
              scrollElementRef={listScrollRef}
              initialScrollOffset={
                !agent && !linkedRepo && hubScrollCache.q === searchValue.trim()
                  ? hubScrollCache.offset
                  : 0
              }
              selected={selectedItem?.model.model_name ?? selectedRepo}
              revealSelected={showLinkedCard}
              onSelect={selectModel}
              budgetBytes={budgetBytes}
              format={tableFormat}
              atomicSelected={atomicSelected}
              splashSelected={splashSelected}
              availableEngines={availableEngineIds}
              onVisibleRowsChange={reportVisibleRows}
              onEndVisibleChange={reportEndVisible}
            />
          )}
          {!isSearchMode && !isEmpty && feed.loading && (
            <p
              className="flex items-center justify-center gap-2 py-3 text-xs text-muted-foreground"
              role="status"
            >
              <Loader className="size-3 animate-spin" />
              {t('hub:feedLoading')}
            </p>
          )}
          {filters.uncensored && !isEmpty && uncensoredLoading && (
            <p
              className="flex items-center justify-center gap-2 py-3 text-xs text-muted-foreground"
              role="status"
            >
              <Loader className="size-3 animate-spin" />
              {t('hub:feedLoading')}
            </p>
          )}
          {!isSearchMode && !isEmpty && !feed.loading && feed.error && (
            <p className="py-3 text-center text-xs text-muted-foreground">
              {t('hub:feedFailed')}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
