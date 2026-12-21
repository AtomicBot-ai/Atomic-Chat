/* eslint-disable @typescript-eslint/no-explicit-any */
import { ComposerBulb } from '@/components/icons/composer'
import { ComposerMenuPointer } from '@/components/ComposerMenuPointer'
import { Search } from 'lucide-react'
import { Popover as PopoverPrimitive } from 'radix-ui'
import {
  Fragment,
  useEffect,
  useState,
  useRef,
  useMemo,
  useCallback,
  memo,
} from 'react'
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { useModelLoad } from '@/hooks/useModelLoad'
import { useModelProvider } from '@/hooks/useModelProvider'
import { cn, getProviderTitle } from '@/lib/utils'
import {
  isLocalEngineProvider,
  isProviderConnected,
} from '@/lib/cloud-providers'
import { PlatformFeatures } from '@/lib/platform/const'
import { PlatformFeature } from '@/lib/platform/types'
import {
  ModelSourceBadge,
  modelSourceLabel,
} from '@/components/ModelSourceBadge'
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconLoader2,
  IconSettings,
  IconX,
} from '@tabler/icons-react'
import { Button } from '@/components/ui/button'
import { drafters } from '@/services/drafters'
import ReasoningEffortPanel from '@/containers/ReasoningEffortPanel'
import { useReasoningEffort } from '@/hooks/useReasoningEffort'
import { useNavigate } from '@tanstack/react-router'
import { route } from '@/constants/routes'
import { engineSettingsLink } from '@/lib/engine-settings-link'
import ProvidersAvatar from '@/containers/ProvidersAvatar'
import { ActiveModelIndicator } from '@/containers/ActiveModelIndicator'
import { useAppState } from '@/hooks/useAppState'
import { ModelSupportStatus } from '@/containers/ModelSupportStatus'
import { Fzf } from 'fzf'
import { localStorageKey } from '@/constants/localStorage'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useFavoriteModel } from '@/hooks/useFavoriteModel'
import { EMBEDDING_MODEL_ID } from '@/constants/models'
import { VOICE_MODEL_ID } from '@/constants/voice'
import { DEFAULT_CTX_LEN } from '@/lib/context-size'
import { useServiceHub } from '@/hooks/useServiceHub'
import { getLastUsedModel } from '@/utils/getModelToStart'
import { isLocalProvider } from '@/utils/registerRemoteProvider'
import { switchToModel } from '@/utils/switchModel'
import {
  compactModelDisplayName,
  modelVariantDetails,
  qualifiedModelDisplayName,
} from '@/lib/model-display-name'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useSidebarDocked } from '@/components/ui/sidebar'
import { useRunSettingsPanel } from '@/stores/run-settings-panel-store'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import {
  formatDownloadReadout,
  isStrataPreparation,
} from '@/lib/downloadFormat'
import { isStrataTaskId } from '@/services/strata/install'
import { cancelDownload } from '@/lib/downloadCancellation'
import { isPausableDownload } from '@/lib/downloadControls'
import {
  pauseOnboardingJob,
  resumeOnboardingJob,
  retryOnboardingJob,
} from '@/lib/onboarding/job-controls'
import {
  usePendingOnboardingModel,
  type PendingOnboardingModel,
} from '@/hooks/usePendingOnboardingModel'
import { downloadKind } from '@/lib/telemetry'
import { isAnswerableModel, isEmbeddingOnlyModel } from '@/lib/answerable-model'
import {
  HuggingFaceAction,
  ModelPickerEmptyState,
} from '@/containers/ModelPickerDownloads'

/** Active local engines and connected remote providers can answer from here. */
const isPickerSection = (provider: ModelProvider): boolean =>
  provider.active &&
  !provider.media_only &&
  (provider.custom_endpoint ||
    !/(?:diffusion|image|video)/i.test(provider.provider)) &&
  (PlatformFeatures[PlatformFeature.TURBOQUANT_ENGINE] ||
    provider.provider !== 'llamacpp') &&
  (isLocalEngineProvider(provider) || isProviderConnected(provider))

const NON_CHAT_CAPABILITIES = new Set([
  'diffusion',
  'embedding',
  'embeddings',
  'image',
  'image-generation',
  'rerank',
  'reranking',
  'speech-to-text',
  'text-embedding',
  'text-to-image',
  'text-to-speech',
  'text-to-video',
  'transcription',
  'video',
  'video-generation',
  'voice',
])

const hasArtifactToken = (id: string): boolean =>
  /(?:^|[/:._-])(?:backend|decision|diffusion|dspark|lora|draft-(?:mtp|dflash|eagle3)|embed(?:ding|dings)?|engine|image|laya|mmproj|projector|rerank(?:er)?|sidecar|stt|tts|video|voice|whisper)(?=$|[/:._-])/i.test(
    id
  )

/** Models used for media, embeddings, transcription, or support cannot chat. */
const isPickerModel = (model: Model, provider: ModelProvider): boolean => {
  const capabilities = new Set(
    (model.capabilities ?? []).map((capability) => capability.toLowerCase())
  )
  return (
    isAnswerableModel(model) &&
    model.id !== VOICE_MODEL_ID &&
    !model.embedding &&
    (provider.custom_endpoint || !hasArtifactToken(model.id)) &&
    ![...capabilities].some((capability) =>
      NON_CHAT_CAPABILITIES.has(capability)
    )
  )
}

/** The global download panel also carries engines, diffusion, and sidecars. */
const isChatModelDownload = (id: string): boolean => {
  if (id === EMBEDDING_MODEL_ID || id === VOICE_MODEL_ID) return false
  if (hasArtifactToken(id)) return false
  return downloadKind(id) === 'model'
}

interface SearchableModel {
  provider: ModelProvider
  model: Model
  searchStr: string
  value: string
}

type PickerModelOptionProps = {
  item: SearchableModel
  selected: boolean
  selectedClassName: string
  /** Favorites mix engines, so each of their rows names its own. */
  showProvider?: boolean
  onSelect: (item: SearchableModel) => void
}

/**
 * One installed model in the list. The name has the first line to itself (two
 * at most); what tells it apart from its siblings — quantization, owner, the
 * app it was found in — sits under it, so a badge never takes the name's width
 * and an ellipsis never eats the quant. The full id is the tooltip and ends
 * the accessible name.
 */
function PickerModelOption({
  item,
  selected,
  selectedClassName,
  showProvider = false,
  onSelect,
}: PickerModelOptionProps) {
  const { t } = useTranslation()
  const { model } = item
  const name = compactModelDisplayName(model)
  const { quant, owner } = modelVariantDetails(model)
  const source = modelSourceLabel(model.source)
  // "ollama/…" found by the Ollama scan: the badge already says where.
  const details = [
    quant,
    model.splashDisplay?.loop ? t('hub:splash.adapter') : undefined,
    owner?.toLowerCase() === source?.toLowerCase() ? undefined : owner,
  ].filter((part): part is string => !!part)
  const spoken = [name, ...details, source].filter(Boolean).join(', ')

  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={model.id === name ? spoken : `${spoken} (${model.id})`}
      title={model.id}
      onClick={() => onSelect(item)}
      className={cn(
        'mx-1 mb-1 flex w-[calc(100%-0.5rem)] min-w-0 items-center gap-2 rounded-sm px-2 py-1.5 text-left transition-all duration-200',
        'hover:bg-secondary/40',
        selected && selectedClassName
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'flex size-4.5 shrink-0 items-center justify-center rounded-full border',
          selected ? 'border-blue-500' : 'border-muted-foreground/40'
        )}
        data-testid={`model-selection-${item.value}`}
      >
        {selected && <span className="size-2 rounded-full bg-blue-500" />}
      </span>
      {showProvider && (
        <div className="shrink-0">
          <ProvidersAvatar provider={item.provider} />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <span
          data-testid="model-option-name"
          className="line-clamp-2 text-sm wrap-anywhere"
        >
          {name}
        </span>
        {(details.length > 0 || source) && (
          <span
            data-testid="model-option-details"
            className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
          >
            {details.length > 0 && (
              <span className="min-w-0 truncate">{details.join(' · ')}</span>
            )}
            <ModelSourceBadge source={model.source} className="shrink-0" />
          </span>
        )}
      </div>
    </button>
  )
}

// Helper functions for localStorage
const setLastUsedModel = (provider: string, model: string) => {
  try {
    localStorage.setItem(
      localStorageKey.lastUsedModel,
      JSON.stringify({ provider, model })
    )
  } catch (error) {
    console.debug('Failed to set last used model in localStorage:', error)
  }
}

// Vision detection asks the backend whether an mmproj sidecar exists next to the
// model file. That answer cannot change while the app runs, so the result is
// cached per model id: opening the model list must not re-probe the whole
// llamacpp library every time.
const visionProbeCache = new Map<string, boolean>()

function composerModelLabel(name: string) {
  const characters = Array.from(name)
  return characters.length > 6
    ? characters.slice(0, 6).join('').trimEnd() + '…'
    : name
}

type DropdownModelProviderProps = {
  className?: string
  compact?: boolean
  standardLayout?: boolean
}

/**
 * The standard composer opens directly on search, with a second trigger for
 * the effort panel. Embedded composers keep a single settings entry point.
 */
type PickerView = 'main' | 'models'

/**
 * What the picker says about the first run's chat model: how its download
 * stands, or Queued while it waits its turn in the run's queue.
 */
const pendingStatusOf = (
  pending: PendingOnboardingModel
): PendingOnboardingModel['status'] | 'queued' =>
  pending.view.state === 'queued' ? 'queued' : pending.status

/**
 * The first run's chat model at the top of the panel until it is ready,
 * whatever is selected meanwhile (a cloud model, say): its progress, and
 * Pause, Resume or Retry, the same controls the run's own strip offers.
 */
function PendingModelDownload({
  pending,
}: {
  pending: PendingOnboardingModel
}) {
  const { t } = useTranslation()
  const serviceHub = useServiceHub()
  const download = useDownloadStore(
    (state) => state.downloads[pending.job.taskId]
  )
  const { job, view } = pending
  const status = pendingStatusOf(pending)
  const readout =
    status === 'interrupted' || status === 'queued'
      ? t(`onboarding-handoff:picker.${status}`)
      : formatDownloadReadout(t, {
          progress: view.progress,
          current: view.currentBytes,
          total: view.totalBytes,
          bytesPerSecond: download?.speed?.bytesPerSecond ?? 0,
          stage: download?.stage,
          paused: status === 'paused',
        })
  const action =
    status === 'interrupted'
      ? {
          label: t('onboarding-handoff:picker.retry'),
          run: () => retryOnboardingJob(job, { serviceHub, t }),
        }
      : status === 'paused'
        ? {
            label: t('onboarding-handoff:picker.resume'),
            run: () => resumeOnboardingJob(job, { serviceHub, t }),
          }
        : status === 'downloading' && isPausableDownload(job.taskId)
          ? {
              label: t('onboarding-handoff:picker.pause'),
              run: () => pauseOnboardingJob(job, serviceHub),
            }
          : null

  return (
    <section
      aria-label={t('onboarding-handoff:picker.section')}
      data-testid="model-picker-pending"
      className="shrink-0 border-b p-3 text-xs"
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <strong className="truncate text-sm font-medium" title={job.title}>
          {job.title}
        </strong>
        <span className="shrink-0 tabular-nums text-muted-foreground">
          {view.percent}%
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={t('onboarding-handoff:picker.progress', {
          name: job.title,
        })}
        aria-valuenow={view.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="my-2 h-1.5 overflow-hidden rounded-full bg-secondary"
      >
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none',
            status === 'interrupted' ? 'bg-destructive' : 'bg-primary'
          )}
          style={{ width: `${view.percent}%` }}
        />
      </div>
      <div className="flex min-w-0 items-center justify-between gap-3">
        <span className="truncate text-muted-foreground" title={readout}>
          {readout}
        </span>
        {action && (
          <button
            type="button"
            className="shrink-0 cursor-pointer text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            onClick={action.run}
          >
            {action.label}
          </button>
        )}
      </div>
    </section>
  )
}

const DropdownModelProvider = memo(function DropdownModelProvider({
  className,
  compact: compactOverride,
  standardLayout = false,
}: DropdownModelProviderProps) {
  const providers = useModelProvider((state) => state.providers)
  const getProviderByName = useModelProvider((state) => state.getProviderByName)
  const selectModelProvider = useModelProvider(
    (state) => state.selectModelProvider
  )
  const selectedProvider = useModelProvider((state) => state.selectedProvider)
  const selectedModel = useModelProvider((state) => state.selectedModel)
  const updateProvider = useModelProvider((state) => state.updateProvider)
  useEffect(() => {
    if (selectedProvider === 'llamacpp-upstream' && selectedModel?.id)
      void drafters.selection(selectedModel.id).catch(() => {})
  }, [selectedProvider, selectedModel?.id])
  const [displayModel, setDisplayModel] = useState<string>('')
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { favoriteModels } = useFavoriteModel()
  const serviceHub = useServiceHub()
  const downloads = useDownloadStore((state) => state.downloads)
  const downloadNames = useDownloadStore(
    (state) => state.downloadOriginByModelId
  )
  const localDownloadingModels = useDownloadStore(
    (state) => state.localDownloadingModels
  )
  const pausedDownloads = useDownloadStore((state) => state.pausedDownloads)
  // The first run's chat model until it is ready: the panel shows its
  // download at the top whatever is selected, and with nothing selected the
  // pill says how far it is instead of "Select a model".
  const pendingDownload = usePendingOnboardingModel()
  const pending = selectedModel?.id ? null : pendingDownload
  // The selection as of the latest render, for the startup check below that
  // reads it after an await.
  const selectedModelRef = useRef(selectedModel)
  selectedModelRef.current = selectedModel

  // Search state
  const [open, setOpen] = useState(false)
  const [searchValue, setSearchValue] = useState('')
  const searchInputRef = useRef<HTMLInputElement>(null)
  const effortTriggerRef = useRef<HTMLButtonElement>(null)
  const returnFocusToEffort = useRef(false)
  const [view, setView] = useState<PickerView>(() =>
    !standardLayout && selectedModel?.id ? 'main' : 'models'
  )
  const { levelLabel: effortLabel, levels } = useReasoningEffort()
  const hasEffort = standardLayout && levels.length > 0
  const effortTitle = t('common:reasoningEffort.title')
  const effortName = t('common:reasoningEffort.ariaLabel', {
    level: effortLabel ?? t('common:reasoningEffort.off'),
  })
  // The pill holds its level while the panel is open: the slider inside
  // changes it on every step, and a label that follows makes the pill under
  // the panel twitch — and, since the panel hangs off the pill, the panel
  // with it. The row and heading inside track the drag; the pill catches up
  // on close.
  const [settledEffortLabel, setSettledEffortLabel] = useState(effortLabel)
  useEffect(() => {
    if (!open) setSettledEffortLabel(effortLabel)
  }, [open, effortLabel])

  // With the sidebar and run settings both open the composer is at its
  // narrowest, so the pill folds down to the model's mark; the name stays on
  // hover and in the panel. With nothing selected there is no mark to fold
  // down to, so "Select a model" stays.
  // The sidebar as it is, not the saved preference: in a window too narrow
  // to dock it, an open sidebar lies over the page and takes no room.
  const leftBarOpen = useSidebarDocked()
  const rightBarOpen = useRunSettingsPanel((state) => state.isOpen)
  const compact =
    (compactOverride ?? (leftBarOpen && rightBarOpen)) && !!selectedModel?.id

  // Helper function to check if a model exists in providers
  // The persisted cloud selection is usable when its provider is on, still
  // connected, and still lists the model.
  const isCloudSelectionUsable = useCallback(
    (providerName: string, modelId: string) => {
      const provider = providers.find((p) => p.provider === providerName)
      if (!provider || provider.active === false) return false
      if (!isProviderConnected(provider)) return false
      return provider.models.some((m) => m.id === modelId)
    },
    [providers]
  )

  const checkModelExists = useCallback(
    (providerName: string, modelId: string) => {
      const provider = providers.find(
        (p) => p.provider === providerName && p.active
      )
      return provider?.models.find((m) => m.id === modelId)
    },
    [providers]
  )

  // Helper function to get context size from model settings
  const getContextSize = useCallback((): number => {
    if (!selectedModel?.settings?.ctx_len?.controller_props?.value) {
      return DEFAULT_CTX_LEN
    }
    return selectedModel.settings.ctx_len.controller_props.value as number
  }, [selectedModel?.settings?.ctx_len?.controller_props?.value])

  const probeVisionCapability = useCallback(
    async (modelId: string): Promise<boolean> => {
      const cached = visionProbeCache.get(modelId)
      if (cached !== undefined) return cached
      try {
        const hasVision = await serviceHub.models().checkMmprojExists(modelId)
        visionProbeCache.set(modelId, hasVision)
        return hasVision
      } catch (error) {
        console.debug('Error checking mmproj for model:', modelId, error)
        return false
      }
    },
    [serviceHub]
  )

  // One store write for the whole batch. Writing per model rewrote the entire
  // `providers` array once per detected model, re-rendering every subscriber
  // (including the open model list) each time.
  const applyVisionCapabilities = useCallback(
    (modelIds: string[]) => {
      if (modelIds.length === 0) return
      const provider = getProviderByName('llamacpp')
      if (!provider) return

      const targets = new Set(modelIds)
      let changed = false
      const updatedModels = provider.models.map((model) => {
        if (!targets.has(model.id)) return model
        const capabilities = model.capabilities || []
        // Respect a manually configured capability list.
        const hasUserConfiguredCapabilities =
          (model as any)._userConfiguredCapabilities === true
        if (capabilities.includes('vision') || hasUserConfiguredCapabilities) {
          return model
        }
        changed = true
        return {
          ...model,
          capabilities: [...capabilities, 'vision'],
          // Mark this as auto-detected, not user-configured
          _autoDetectedVision: true,
        } as any
      })

      if (changed) {
        updateProvider('llamacpp', { models: updatedModels })
      }
    },
    [getProviderByName, updateProvider]
  )

  // Function to check if a llamacpp model has vision capabilities and update model capabilities
  const checkAndUpdateModelVisionCapability = useCallback(
    async (modelId: string) => {
      if (await probeVisionCapability(modelId)) {
        applyVisionCapabilities([modelId])
      }
    },
    [probeVisionCapability, applyVisionCapabilities]
  )

  // Initialize model provider on first mount (no model selected yet)
  useEffect(() => {
    const initializeModel = async () => {
      if (selectedProvider && selectedModel) {
        // A cloud selection survives a launch with preload off (main.tsx). It
        // is only worth keeping while the provider can still answer: a key
        // removed in the meantime would let the composer send into a wall.
        if (
          !isLocalProvider(selectedProvider) &&
          !isCloudSelectionUsable(selectedProvider, selectedModel.id)
        ) {
          selectModelProvider('', '')
        }
        return
      }

      // Skip is an explicit choice to enter with no model this session. An
      // explicit selection above still wins; startup defaults must not undo Skip.
      if (useModelLoad.getState().modelSelectionDeferred) return

      // A deliberate unload leaves the composer empty, including on remount
      // or provider refresh. Last-used/preload must not undo that user choice.
      if (useAppState.getState().userStoppedModels.length > 0) return

      // A failed load leaves the composer empty too (`switchToModel`); putting
      // the last-used model back would only show the one that just failed.
      if (useModelLoad.getState().modelLoadError) return

      const { preloadModelOnStartup } = useGeneralSetting.getState()
      if (!preloadModelOnStartup) {
        // Preload is disabled: don't pre-select the last used model or
        // auto-pick the first local model. Only reflect a model that is
        // already actively running (e.g. started manually earlier in the
        // session); otherwise leave the selector blank.
        try {
          const activeModelIds = await serviceHub.models().getActiveModels()
          // A model selected while the engines were being asked stands: the
          // first run selects its model the moment the download lands, the
          // same moment the new provider list brings this check here.
          if (selectedModelRef.current) return
          // Project indexing loads the embedding model in the same engine, so
          // it is "running" too — and it used to land in the composer as the
          // chat model (AC-01). Only a running model that can chat counts.
          for (const activeModelId of activeModelIds ?? []) {
            const listing = providers.filter(
              (p) =>
                p.active &&
                p.models.some(
                  (m) => m.id === activeModelId && !isEmbeddingOnlyModel(m)
                )
            )
            // The ids above merge every engine, and both llama.cpp providers
            // list the same models folder: the first provider listing a
            // running id need not be the one running it. Taking TurboQuant
            // for a model upstream served loaded it again there (B12), so
            // with more than one candidate each engine is asked.
            let activeProvider: (typeof listing)[number] | undefined =
              listing[0]
            if (listing.length > 1) {
              const serving = await Promise.all(
                listing.map((p) =>
                  serviceHub
                    .models()
                    .getActiveModels(p.provider)
                    .then(
                      (ids) => (ids ?? []).includes(activeModelId),
                      () => false
                    )
                )
              )
              if (selectedModelRef.current) return
              activeProvider = listing.find((_, index) => serving[index])
            }
            if (activeProvider) {
              selectModelProvider(activeProvider.provider, activeModelId)
              setLastUsedModel(activeProvider.provider, activeModelId)
              return
            }
          }
        } catch (error) {
          console.debug('Error checking active models on startup:', error)
        }
        if (selectedModelRef.current) return
        selectModelProvider('', '')
        return
      }

      const lastUsed = getLastUsedModel()
      const lastUsedModel = lastUsed
        ? checkModelExists(lastUsed.provider, lastUsed.model)
        : undefined
      // A last-used embedding model is what the AC-01 bug left behind.
      if (lastUsed && lastUsedModel && !isEmbeddingOnlyModel(lastUsedModel)) {
        selectModelProvider(lastUsed.provider, lastUsed.model)
        if (lastUsed.provider === 'llamacpp') {
          await serviceHub
            .models()
            .checkMmprojExistsAndUpdateOffloadMMprojSetting(
              lastUsed.model,
              updateProvider,
              getProviderByName
            )
          await checkAndUpdateModelVisionCapability(lastUsed.model)
        }
      } else {
        const localProvider = providers.find(
          (p) =>
            (p.provider === 'llamacpp-upstream' ||
              p.provider === 'llamacpp' ||
              p.provider === 'atomic-prism' ||
              p.provider === 'mlx' ||
              p.provider === 'foundry-local' ||
              p.provider === 'litert-lm' ||
              p.provider === 'geniex') &&
            isPickerSection(p) &&
            p.models.some((m) => !isEmbeddingOnlyModel(m))
        )
        if (localProvider && localProvider.models.length > 0) {
          const firstModel = localProvider.models.find(
            (m) => !isEmbeddingOnlyModel(m)
          )
          if (!firstModel) {
            selectModelProvider('', '')
            return
          }
          selectModelProvider(localProvider.provider, firstModel.id)
          setLastUsedModel(localProvider.provider, firstModel.id)
        } else {
          selectModelProvider('', '')
        }
      }
    }

    initializeModel()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    providers,
    selectModelProvider,
    checkModelExists,
    updateProvider,
    getProviderByName,
    checkAndUpdateModelVisionCapability,
  ])

  // Update display model when selection changes
  useEffect(() => {
    if (selectedProvider && selectedModel) {
      setDisplayModel(compactModelDisplayName(selectedModel))
    } else {
      setDisplayModel(t('common:selectAModel'))
    }
  }, [selectedProvider, selectedModel, t])

  // The sweep only cares about llamacpp models whose vision support is still
  // unknown. Keying the effect on that id list rather than on `providers` also
  // stops a detected capability from writing back and re-triggering the sweep.
  const visionSweepIdsKey = useMemo(() => {
    const llamacppProvider = providers.find(
      (p) => p.provider === 'llamacpp' && p.active
    )
    if (!llamacppProvider) return ''
    return llamacppProvider.models
      .filter(
        (model) =>
          !(model.capabilities || []).includes('vision') &&
          (model as any)._userConfiguredCapabilities !== true
      )
      .map((model) => model.id)
      .join('\n')
  }, [providers])

  // Check vision capabilities for llamacpp models that have not been probed yet
  useEffect(() => {
    if (!open || !visionSweepIdsKey) return

    let cancelled = false
    const checkLlamacppModelsForVision = async () => {
      const unprobed = visionSweepIdsKey
        .split('\n')
        .filter((id) => !visionProbeCache.has(id))
      if (unprobed.length === 0) return

      const probed = await Promise.all(
        unprobed.map(
          async (id) => [id, await probeVisionCapability(id)] as const
        )
      )
      if (cancelled) return

      applyVisionCapabilities(
        probed.filter(([, hasVision]) => hasVision).map(([id]) => id)
      )
    }

    void checkLlamacppModelsForVision()
    return () => {
      cancelled = true
    }
  }, [open, visionSweepIdsKey, probeVisionCapability, applyVisionCapabilities])

  // Reset search value when dropdown closes
  const onOpenChange = useCallback(
    (open: boolean) => {
      setOpen(open)
      if (!open) {
        requestAnimationFrame(() => {
          setSearchValue('')
        })
      } else {
        returnFocusToEffort.current = false
        setView(!standardLayout && selectedModel?.id ? 'main' : 'models')
      }
    },
    [selectedModel?.id, standardLayout]
  )

  // The search field takes focus whenever the list comes into view — on an
  // opening that lands on it directly as well as on a step in from the row.
  useEffect(() => {
    if (!open || view !== 'models') return
    const timer = setTimeout(() => {
      searchInputRef.current?.focus()
    }, 100)
    return () => clearTimeout(timer)
  }, [open, view])

  // Clear search and focus input
  const onClearSearch = useCallback(() => {
    setSearchValue('')
    searchInputRef.current?.focus()
  }, [])

  // Create searchable items from all models
  const searchableItems = useMemo(() => {
    const items: SearchableModel[] = []

    providers.forEach((provider) => {
      if (!isPickerSection(provider)) return

      provider.models.forEach((modelItem) => {
        if (!isPickerModel(modelItem, provider)) return

        const capabilities = modelItem.capabilities || []
        const capabilitiesString = capabilities.join(' ')
        const providerTitle = getProviderTitle(provider.provider)

        // Create search string with model id, provider, and capabilities
        const searchStr =
          `${compactModelDisplayName(modelItem)} ${modelItem.id} ${providerTitle} ${provider.provider} ${capabilitiesString}`.toLowerCase()

        items.push({
          provider,
          model: modelItem,
          searchStr,
          value: `${provider.provider}:${modelItem.id}`,
        })
      })
    })

    return items
  }, [providers])

  // Nothing installed to pick. Downloads remain visible above this state.
  const pickerEmpty = searchableItems.length === 0

  const activeDownloads = useMemo(() => {
    const rows = new Map<
      string,
      {
        id: string
        progress: number
        current: number
        total: number
        bytesPerSecond: number
        stage?: { kind: string; attempt: number; maxAttempts: number }
        paused: boolean
      }
    >()
    for (const [downloadKey, download] of Object.entries(downloads)) {
      const id = download.id || download.name || downloadKey
      rows.set(id, {
        id,
        progress: download.progress ?? 0,
        current: download.current ?? 0,
        total: download.total ?? 0,
        bytesPerSecond: download.speed?.bytesPerSecond ?? 0,
        stage: download.stage,
        paused: pausedDownloads.has(id),
      })
    }
    for (const id of localDownloadingModels) {
      if (!rows.has(id)) {
        rows.set(id, {
          id,
          progress: 0,
          current: 0,
          total: 0,
          bytesPerSecond: 0,
          paused: false,
        })
      }
    }
    // The first run's model has its own section at the top of the panel.
    return [...rows.values()].filter(
      (download) =>
        isChatModelDownload(download.id) &&
        download.id !== pendingDownload?.job.taskId
    )
  }, [
    downloads,
    localDownloadingModels,
    pausedDownloads,
    pendingDownload?.job.taskId,
  ])

  // Create Fzf instance for fuzzy search
  const fzfInstance = useMemo(() => {
    return new Fzf(searchableItems, {
      selector: (item) => item.searchStr,
    })
  }, [searchableItems])

  // Get favorite models that are currently available
  const favoriteItems = useMemo(() => {
    const matched = searchableItems.filter((item) =>
      favoriteModels.some((fav) => fav.id === item.model.id)
    )
    // A model id can appear under more than one provider (e.g. llamacpp +
    // llamacpp-upstream). Favorites are keyed by model id, so collapse to a
    // single entry per id — otherwise nicknaming one copy makes the favorite
    // show twice (once as the nickname, once as the raw id). Prefer the copy
    // that carries a user nickname (model.displayName); keep first match
    // otherwise. Map.set on an existing key preserves insertion order.
    const byId = new Map<string, SearchableModel>()
    for (const item of matched) {
      const existing = byId.get(item.model.id)
      if (
        !existing ||
        (!existing.model.displayName && item.model.displayName)
      ) {
        byId.set(item.model.id, item)
      }
    }
    return Array.from(byId.values())
  }, [searchableItems, favoriteModels])

  // Filter models based on search value
  const filteredItems = useMemo(() => {
    if (!searchValue) return searchableItems

    return fzfInstance
      .find(searchValue.toLowerCase())
      .map((result) => result.item)
  }, [searchableItems, searchValue, fzfInstance])

  // Group filtered items by provider, excluding favorites when not searching
  const groupedItems = useMemo(() => {
    const groups: Record<string, SearchableModel[]> = {}

    if (!searchValue) {
      const activeProviders = providers.filter(isPickerSection).sort((a, b) => {
        return a.provider.localeCompare(b.provider)
      })

      activeProviders.forEach((provider) => {
        groups[provider.provider] = []
      })
    }

    // Add the filtered items to their respective groups
    filteredItems.forEach((item) => {
      const providerKey = item.provider.provider
      if (!groups[providerKey]) {
        groups[providerKey] = []
      }

      // When not searching, exclude favorite models from regular provider sections
      const isFavorite = favoriteModels.some((fav) => fav.id === item.model.id)
      if (!searchValue && isFavorite) return // Skip adding this item to regular provider section

      groups[providerKey].push(item)
    })

    // TurboQuant renders last, after every remote provider. Its title
    // ("llama.cpp turboquant") differs from upstream's ("llama.cpp") by a
    // single word, so the two headers sitting back to back read as a
    // duplicate entry. Moving the key here (rather than in the sort above)
    // keeps it at the bottom while searching too.
    const { llamacpp: turboquantGroup, ...otherGroups } = groups
    const ordered = turboquantGroup
      ? { ...otherGroups, llamacpp: turboquantGroup }
      : groups

    // A section is there to pick a model from. An engine with nothing to list
    // — MLX before its first download, a connected provider with an empty
    // catalogue, one whose only model sits in Favorites — is a bare header
    // pushing the engines that do have models down the list. Its settings
    // stay reachable from Settings.
    return Object.fromEntries(
      Object.entries(ordered).filter(([, items]) => items.length > 0)
    )
  }, [filteredItems, providers, searchValue, favoriteModels])

  const handleSelect = useCallback(
    async (searchableModel: SearchableModel) => {
      // Immediately update display to prevent double-click issues
      setDisplayModel(compactModelDisplayName(searchableModel.model))
      setSearchValue('')
      setOpen(false)

      // Optimistically update the global model-provider selection so the
      // provider avatar, capabilities and support-status icons re-render
      // instantly — without waiting for stopAllModels / server restart /
      // registerRemoteProvider to complete inside switchToModel. switchToModel
      // will call this again at the end (idempotent) once the switch is done.
      selectModelProvider(
        searchableModel.provider.provider,
        searchableModel.model.id
      )

      // Fire-and-forget llamacpp mmproj / vision capability checks. These must
      // not block the switch itself.
      if (searchableModel.provider.provider === 'llamacpp') {
        serviceHub
          .models()
          .checkMmprojExistsAndUpdateOffloadMMprojSetting(
            searchableModel.model.id,
            updateProvider,
            getProviderByName
          )
          .catch((error) => {
            console.debug(
              'Error checking mmproj for model:',
              searchableModel.model.id,
              error
            )
          })

        checkAndUpdateModelVisionCapability(searchableModel.model.id).catch(
          (error) => {
            console.debug(
              'Error checking vision capability for model:',
              searchableModel.model.id,
              error
            )
          }
        )
      }

      // Unified switch: stops current engine, (re)starts the Local API Server,
      // registers cloud providers, and synchronises global state.
      switchToModel({
        modelId: searchableModel.model.id,
        providerName: searchableModel.provider.provider,
        serviceHub,
      }).catch((error) => {
        console.error('[DropdownModelProvider] switchToModel failed:', error)
      })
    },
    [
      updateProvider,
      getProviderByName,
      checkAndUpdateModelVisionCapability,
      selectModelProvider,
      serviceHub,
    ]
  )

  // A provider is presentation metadata for a concrete model selection. The
  // store clears both atomically, but this guard also covers hydration and the
  // intentional provider-only local startup state before initialization.
  const provider = selectedModel
    ? getProviderByName(selectedProvider)
    : undefined
  const detailDisplayModel = selectedModel
    ? qualifiedModelDisplayName(selectedModel)
    : displayModel
  const pendingStatus = pending ? pendingStatusOf(pending) : null
  const pendingLabel = pending
    ? pendingStatus === 'interrupted' || pendingStatus === 'queued'
      ? t(`onboarding-handoff:picker.${pendingStatus}`)
      : t(`onboarding-handoff:picker.${pendingStatus}`, {
          percent: pending.view.percent,
        })
    : null
  const pendingName = pending
    ? t('onboarding-handoff:picker.trigger', {
        name: pending.job.title,
        status: pendingLabel,
      })
    : undefined

  if (!providers.length) return null

  const shortName = standardLayout && selectedModel?.id
    ? composerModelLabel(displayModel)
    : displayModel
  const Anchor = standardLayout ? PopoverAnchor : Fragment
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Anchor {...(standardLayout && { asChild: true })}>
        <div
          data-testid="model-picker-pill-shell"
          data-compact={standardLayout ? compact : undefined}
          className={cn(
            'inline-flex h-7 shrink-0 overflow-hidden rounded-full',
            standardLayout
              ? compact
                ? 'w-[var(--compact-model-width,84px)]'
                : 'w-auto max-w-[208px]'
              : pending
                ? 'w-44'
                : compact && selectedModel?.id
                  ? 'w-20'
                  : selectedModel?.id
                    ? 'w-[10.5rem]'
                    : 'w-32',
            className
          )}
        >
          <div className="inline-flex h-7 w-full min-w-0 items-center rounded-full border bg-secondary/40 text-xs transition-colors duration-200 hover:bg-secondary/70">
            {!pending && (
              <ActiveModelIndicator
                dot={standardLayout}
                className={standardLayout ? 'composer-model-status' : 'ml-1.5'}
              />
            )}
            <PopoverTrigger asChild>
              <button
                type="button"
                title={
                  pendingName ??
                  (standardLayout ? detailDisplayModel : selectedModel?.id ?? displayModel)
                }
                aria-label={
                  pendingName ?? (compact || standardLayout ? displayModel : undefined)
                }
                data-test-id="model-picker-trigger"
                onClick={(event) => {
                  if (standardLayout && open && view === 'main') {
                    event.preventDefault()
                    returnFocusToEffort.current = false
                    setView('models')
                  }
                }}
                className={cn(
                  'inline-flex h-full min-w-0 flex-1 items-center justify-center gap-1 rounded-full px-1.5',
                  // Inset: the shell clips to its rounded edge, so a ring drawn
                  // outside the trigger would be cut away and keyboard focus
                  // would vanish from the pill.
                  'outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
                )}
              >
                {pending && (
                  <IconLoader2
                    aria-hidden="true"
                    size={14}
                    data-testid="model-picker-pending-spinner"
                    className={cn(
                      'shrink-0 text-muted-foreground',
                      pendingStatus === 'downloading' &&
                        'animate-spin motion-reduce:animate-none'
                    )}
                  />
                )}
                {!standardLayout && provider && (
                  <div className="shrink-0">
                    <ProvidersAvatar provider={provider} className="size-4" />
                  </div>
                )}
                {(standardLayout || !compact || !selectedModel?.id) && (
                  <span
                    key={pending ? 'pending' : displayModel}
                    className={cn(
                      'truncate font-medium animate-in fade-in-0 duration-150',
                      !selectedModel?.id && 'text-muted-foreground',
                      pending && 'tabular-nums'
                    )}
                  >
                    {pendingLabel ?? shortName}
                  </span>
                )}
                {!standardLayout && settledEffortLabel && (
                  <span
                    className={cn(
                      'text-muted-foreground',
                      compact ? 'truncate' : 'shrink-0'
                    )}
                    title={compact ? settledEffortLabel : undefined}
                  >
                    {settledEffortLabel}
                  </span>
                )}
                <IconChevronDown
                  size={14}
                  className={cn(
                    'text-muted-foreground shrink-0 transition-transform duration-200 ease-out',
                    open && 'rotate-180'
                  )}
                />
              </button>
            </PopoverTrigger>
            {hasEffort && !compact && (
              <button
                type="button"
                ref={effortTriggerRef}
                data-testid="composer-effort-trigger"
                aria-label={effortName}
                aria-haspopup="dialog"
                aria-expanded={open && view === 'main'}
                title={effortName}
                className="flex h-full min-w-0 max-w-[48%] shrink-0 items-center gap-1 rounded-lg px-2 text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => {
                  returnFocusToEffort.current = true
                  if (open && view === 'main') return onOpenChange(false)
                  setView('main')
                  setOpen(true)
                }}
              >
                <ComposerBulb className="shrink-0" />
                <span className="truncate">{effortLabel ?? effortTitle}</span>
              </button>
            )}
          </div>
        </div>
      </Anchor>

      <PopoverContent
        className={cn(
          'w-70 p-0 backdrop-blur-2xl bg-background/95 border',
          standardLayout && 'composer-menu composer-model-menu',
          // The download section sits above either view; the models view
          // then takes the height that is left.
          pendingDownload && 'flex flex-col',
          view === 'main' &&
            'w-[min(22rem,calc(100dvw-2rem))] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto',
          view === 'models' &&
            cn(
              'w-[min(22rem,calc(100dvw-2rem))] max-h-[var(--radix-popover-content-available-height)] overflow-hidden',
              pickerEmpty && !searchValue.trim() && activeDownloads.length === 0
                ? 'max-h-[min(22rem,var(--radix-popover-content-available-height))]'
                : 'h-[min(22rem,var(--radix-popover-content-available-height))]'
            )
        )}
        align="end"
        side="bottom"
        sideOffset={standardLayout ? 3 : 8}
        arrowPadding={standardLayout ? 20 : undefined}
        avoidCollisions
        collisionPadding={16}
        onInteractOutside={(event) => {
          if (
            event.target instanceof Node &&
            effortTriggerRef.current?.contains(event.target)
          ) {
            event.preventDefault()
          } else {
            returnFocusToEffort.current = false
          }
        }}
        onCloseAutoFocus={(event) => {
          if (returnFocusToEffort.current && effortTriggerRef.current) {
            event.preventDefault()
            effortTriggerRef.current.focus()
          }
          returnFocusToEffort.current = false
        }}
      >
        {standardLayout && (
          <PopoverPrimitive.Arrow asChild width={28} height={11} aria-hidden>
            <ComposerMenuPointer />
          </PopoverPrimitive.Arrow>
        )}
        {pendingDownload && <PendingModelDownload pending={pendingDownload} />}
        {view === 'main' ? (
          <div className="model-effort-panel flex min-w-0 flex-col p-3">
            {/* The model row: what is selected, and the way into the list. */}
            <button
              type="button"
              aria-label={t('common:changeModel')}
              data-test-id="model-picker-change"
              onClick={() => setView('models')}
              className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-sm py-1.5 text-left text-sm transition-colors duration-200 hover:bg-secondary/40"
            >
              {standardLayout && (
                <IconChevronLeft
                  size={16}
                  className="shrink-0 text-muted-foreground"
                />
              )}
              {provider && (
                <div className="shrink-0">
                  <ProvidersAvatar provider={provider} />
                </div>
              )}
              <span
                title={detailDisplayModel}
                className={cn(
                  'min-w-0 flex-1 truncate font-medium',
                  !selectedModel?.id && 'text-muted-foreground'
                )}
              >
                {detailDisplayModel}
              </span>
              {/* No level here: the effort heading right below says it. */}
              <ModelSupportStatus
                modelId={selectedModel?.id}
                provider={selectedProvider}
                contextSize={getContextSize()}
                className="shrink-0"
              />
              {!standardLayout && (
                <IconChevronRight
                  size={16}
                  className="ml-auto shrink-0 text-muted-foreground"
                />
              )}
            </button>
            {/* Mounted with the panel, so a fresh open always starts settled. */}
            <ReasoningEffortPanel
              showToggle={standardLayout}
              className="mt-2 min-w-0 border-t pt-3"
            />
          </div>
        ) : (
          <div
            className={cn(
              'flex min-h-0 flex-col',
              pickerEmpty && !searchValue.trim()
                ? 'w-full'
                : pendingDownload
                  ? 'w-full flex-1'
                  : 'size-full'
            )}
          >
            <div className="flex shrink-0 items-center gap-2 px-2 pt-2 pb-1">
              {!standardLayout && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t('common:back')}
                  onClick={() => setView('main')}
                >
                  <IconChevronLeft
                    size={16}
                    className="text-muted-foreground"
                  />
                </Button>
              )}
              <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-full bg-muted/70 px-2.5 focus-within:bg-muted">
                <Search size={15} className="shrink-0 text-muted-foreground" />
                <input
                  ref={searchInputRef}
                  value={searchValue}
                  onChange={(e) => setSearchValue(e.target.value)}
                  placeholder={t('common:searchModels')}
                  aria-label={t('common:searchModels')}
                  className="min-w-0 flex-1 text-sm font-normal outline-0"
                />
                {searchValue.length > 0 && (
                  <button
                    type="button"
                    aria-label={t('hub:clearSearch')}
                    onClick={onClearSearch}
                  >
                    <IconX size={14} className="text-muted-foreground" />
                  </button>
                )}
              </div>
              {hasEffort && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="max-w-[45%]"
                  aria-label={t('common:reasoningEffort.title')}
                  onClick={() => setView('main')}
                >
                  <span className="truncate">{effortLabel ?? effortTitle}</span>
                </Button>
              )}
            </div>

            {/* Model list. With nothing to pick it fills the panel's fixed
                height and scrolls inside it. */}
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className={cn(!pickerEmpty && 'py-1')}>
                {activeDownloads.length > 0 && (
                  <div
                    className="m-1.5 rounded-sm bg-secondary/30 py-1"
                    data-testid="model-picker-downloading"
                  >
                    <div className="px-2 py-1 text-xs font-medium text-muted-foreground">
                      {activeDownloads.some(({ stage }) =>
                        isStrataPreparation(stage)
                      )
                        ? t('common:downloads')
                        : t('common:downloading')}
                    </div>
                    {activeDownloads.map((download) => {
                      const status = formatDownloadReadout(t, download)
                      return (
                        <div
                          key={download.id}
                          className="mx-1 flex min-w-0 items-center gap-2 rounded-sm px-2 py-1.5"
                        >
                          <IconLoader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
                          <div className="min-w-0 flex-1">
                            <div
                              className="truncate text-sm"
                              title={download.id}
                            >
                              {(isStrataTaskId(download.id) &&
                                downloadNames[download.id]) ||
                                qualifiedModelDisplayName({
                                  id: download.id,
                                } as Model)}
                            </div>
                            <div
                              className={cn(
                                'text-xs text-muted-foreground',
                                !isStrataPreparation(download.stage) &&
                                  'truncate'
                              )}
                              title={status}
                            >
                              {status}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="h-auto shrink-0 cursor-pointer px-1 text-xs text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                            onClick={() =>
                              cancelDownload(
                                { id: download.id, name: download.id },
                                serviceHub
                              )
                            }
                          >
                            {t('common:cancel')}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
                {/* Favorites section - only show when browsing installed models. */}
                {!searchValue && favoriteItems.length > 0 && (
                  <div className="bg-secondary/30 rounded-sm m-2 py-1">
                    {/* Favorites header */}
                    <div className="flex items-center gap-1.5 px-2 py-1">
                      <span className="text-sm font-medium text-muted-foreground">
                        {t('common:favorites')}
                      </span>
                    </div>

                    {/* Favorite models */}
                    {favoriteItems.map((searchableModel) => (
                      <PickerModelOption
                        key={`fav-${searchableModel.value}`}
                        item={searchableModel}
                        selected={
                          selectedModel?.id === searchableModel.model.id &&
                          selectedProvider === searchableModel.provider.provider
                        }
                        selectedClassName="bg-secondary/50"
                        showProvider
                        onSelect={handleSelect}
                      />
                    ))}
                  </div>
                )}

                {/* Divider between favorites and regular providers */}
                {favoriteItems.length > 0 && (
                  <div className="border-b mx-2"></div>
                )}

                {/* Regular provider sections */}
                {Object.entries(groupedItems).map(([providerKey, models]) => {
                  const providerInfo = providers.find(
                    (p) => p.provider === providerKey
                  )

                  if (!providerInfo) return null

                  return (
                    <div
                      key={providerKey}
                      className="model-provider-group bg-secondary/30 first:mt-0 rounded-sm my-1.5 mx-1.5 first:mb-0 py-1"
                    >
                      {/* Provider header */}
                      <div className="flex items-center justify-between gap-3 px-2 py-1">
                        {/* `min-w-0` lets long engine titles ellipsise instead
                              of wrapping and pushing the status or gear away. */}
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          <ProvidersAvatar
                            provider={providerInfo}
                            className="size-4.5 shrink-0"
                          />
                          <span
                            className="text-sm font-medium text-muted-foreground min-w-0 truncate"
                            title={getProviderTitle(providerInfo.provider)}
                          >
                            {getProviderTitle(providerInfo.provider)}
                          </span>
                          {providerInfo.provider === selectedProvider && (
                            <span className="size-2 rounded-full bg-green-500 shrink-0" />
                          )}
                        </div>

                        <button
                          type="button"
                          data-test-id={`provider-settings-${providerInfo.provider}`}
                          aria-label={t('common:modelPicker.providerSettings', {
                            provider: getProviderTitle(providerInfo.provider),
                          })}
                          className="size-6 shrink-0 cursor-pointer flex items-center justify-center rounded-sm bg-transparent transition-colors duration-200 ease-in-out hover:bg-secondary-foreground/8 focus-visible:bg-secondary-foreground/8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={(e) => {
                            e.stopPropagation()
                            // A local engine's settings unfold on its row in
                            // Models Hub → Inference engines; a cloud
                            // provider's old route forwards to /cloud.
                            if (isLocalEngineProvider(providerInfo)) {
                              navigate(
                                engineSettingsLink(providerInfo.provider)
                              )
                            } else {
                              navigate({
                                to: route.settings.providers,
                                params: {
                                  providerName: providerInfo.provider,
                                },
                              })
                            }
                            setOpen(false)
                          }}
                        >
                          <IconSettings
                            size={16}
                            className="text-muted-foreground"
                          />
                        </button>
                      </div>

                      {/* Models for this provider */}
                      {models.map((searchableModel) => (
                        <PickerModelOption
                          key={searchableModel.value}
                          item={searchableModel}
                          selected={
                            selectedModel?.id === searchableModel.model.id &&
                            selectedProvider ===
                              searchableModel.provider.provider
                          }
                          selectedClassName="bg-secondary/60 hover:bg-secondary/60"
                          onSelect={handleSelect}
                        />
                      ))}
                    </div>
                  )
                })}

                {pickerEmpty || Object.keys(groupedItems).length === 0 ? (
                  <ModelPickerEmptyState query={searchValue} />
                ) : null}
              </div>
            </div>
            <HuggingFaceAction
              onClick={() => {
                setOpen(false)
                void navigate({ to: route.hub.index })
              }}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
})

export default DropdownModelProvider
