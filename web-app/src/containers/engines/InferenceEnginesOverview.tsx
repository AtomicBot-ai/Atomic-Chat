import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  ChevronDown,
  AudioLines,
  Clapperboard,
  Cpu,
  Download,
  RefreshCircle,
  Mic,
  Refresh,
} from '@/components/icons/providers'
import { MonitorOff, Rocket } from '@/components/icons/lucide'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  VOICE_MODEL_ID,
  VOICE_MODEL_NAME,
  VOICE_PROVIDER,
} from '@/constants/voice'
import HeaderPage from '@/containers/HeaderPage'
import ProvidersAvatar from '@/containers/ProvidersAvatar'
import { VoiceSettingsPanel } from '@/containers/VoiceSettingsPanel'
import { AudioEngineNotice } from '@/containers/audios/AudioEngineNotice'
import { EngineDetail } from '@/containers/engines/EngineDetail'
import { MediaSettingsPanel } from '@/containers/images/MediaSettingsPanel'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { downloadStageLabel } from '@/lib/downloadFormat'
import { engineUpdateTaskId } from '@/services/engines/update'
import { useBackendUpdater } from '@/hooks/useBackendUpdater'
import { installEngineUpdate } from '@/hooks/useEngineUpdate'
import {
  backendUpdaterConfigFor,
  offersOptimalBackend,
  useFindOptimalBackend,
} from '@/hooks/useFindOptimalBackend'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { isLocalEngineProvider } from '@/lib/cloud-providers'
import { engineSettingsLink } from '@/lib/engine-settings-link'
import {
  engineUpdateOfferFrom,
  type EngineUpdateOffer,
} from '@/lib/engineUpdateOffer'
import { InstalledEngineBuilds } from '@/containers/engines/InstalledEngineBuilds'
import { extractModelErrorMessage } from '@/lib/modelErrorMessage'
import { PlatformFeatures } from '@/lib/platform/const'
import { isEngineExcluded } from '@/lib/platform/engine'
import { PlatformFeature } from '@/lib/platform/types'
import { sortProvidersForSettings } from '@/lib/providerOrder'
import {
  isEngineUnsupported,
  refreshAppManagedProviders,
} from '@/lib/provider-visibility'
import { cn, getProviderTitle } from '@/lib/utils'
import {
  ENGINE_IDS,
  type EngineId,
  type EngineVersions,
} from '@/services/engines/types'
import { useAudioGenerationStore } from '@/stores/audio-generation-store'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'

/** The media engine's name, as Settings → Media names it. */
const MEDIA_ENGINE_NAME = 'stable-diffusion.cpp'
const MEDIA_ENGINE: EngineId = 'sd-cpp'
const AUDIO_ENGINE: EngineId = 'audio-cpp'

/**
 * The local language engines this machine lists: MLX and Splash on macOS, the
 * TurboQuant fork behind its platform flag, and the managed engines once
 * their extension shows them (`refreshAppManagedProviders`). Cloud providers,
 * Ollama and custom endpoints live under Cloud providers.
 */
function excludedOnPlatform(id: string): boolean {
  return (
    isEngineExcluded(id) ||
    (!IS_MACOS && (id === 'mlx' || id === 'splash')) ||
    (id === 'llamacpp' && !PlatformFeatures[PlatformFeature.TURBOQUANT_ENGINE])
  )
}

function isListedEngine(provider: ModelProvider): boolean {
  return (
    isLocalEngineProvider(provider) && !excludedOnPlatform(provider.provider)
  )
}

/** "N models · Build b10840", the build only when the core named one. */
function joinFacts(parts: Array<string | false | undefined>): string {
  return parts.filter(Boolean).join(' · ')
}

/**
 * What a row says about its engine's build: the core's answer
 * (`useEngineVersionsStore`), nothing while none came for it.
 * `noActiveBuild`: builds are installed, but none is the one the next load
 * runs; "Not installed" is for an engine with no build at all.
 */
type UpdateStatus =
  | 'updating'
  | 'available'
  | 'upToDate'
  | 'noActiveBuild'
  | 'notInstalled'
  | 'unavailable'

function updateStatusOf(
  versions: EngineVersions | undefined,
  updating: boolean
): UpdateStatus | null {
  if (updating) return 'updating'
  if (!versions) return null
  if (!versions.active)
    return versions.builds.length > 0 ? 'noActiveBuild' : 'notInstalled'
  return engineUpdateOfferFrom(versions) ? 'available' : 'upToDate'
}

function StatusLabel({ status }: { status: UpdateStatus }) {
  const { t } = useTranslation()
  return (
    <span
      role="status"
      data-status={status}
      className={cn(
        'shrink-0 whitespace-nowrap text-xs',
        status === 'available'
          ? 'text-amber-600 dark:text-amber-400'
          : 'text-muted-foreground'
      )}
    >
      {t(`providers:overview.updateStatus.${status}`)}
    </span>
  )
}

function Group({
  title,
  icon,
  children,
}: {
  title: string
  icon: ReactNode
  children: ReactNode
}) {
  return (
    <section className="space-y-3" aria-label={title}>
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        {icon}
        <span className="min-w-0 truncate">{title}</span>
      </h2>
      <ul className="space-y-3">{children}</ul>
    </section>
  )
}

function UnavailableEngines({
  engines,
}: {
  engines: { provider: EngineId }[]
}) {
  const { t } = useTranslation()
  const title = t('providers:overview.unavailable')
  const [open, setOpen] = useState(false)
  const section = useRef<HTMLElement>(null)

  // This is the last section. Reveal it at full height before the first paint
  // so the scroll can start immediately, even at the bottom of the page.
  useLayoutEffect(() => {
    if (!open) return
    section.current?.scrollIntoView({
      block: 'start',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'instant'
        : 'smooth',
    })
  }, [open])

  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <section ref={section} aria-label={title}>
        <h2>
          <CollapsibleTrigger className="group flex min-h-8 w-full items-center gap-2 rounded-md text-left text-sm font-semibold outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring">
            <MonitorOff size={16} aria-hidden className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">{title}</span>
            <ChevronDown
              size={16}
              aria-hidden
              className="mr-5.5 shrink-0 motion-safe:transition-transform group-data-[state=open]:rotate-180"
            />
          </CollapsibleTrigger>
        </h2>
        <CollapsibleContent>
          <ul className="space-y-3 pt-3">
            {engines.map((engine) => (
              <li
                key={engine.provider}
                className="management-panel flex min-h-16 items-center gap-3 p-4"
              >
                <div
                  aria-hidden
                  className="flex size-6 shrink-0 items-center justify-center text-muted-foreground"
                >
                  <ProvidersAvatar provider={engine} />
                </div>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {getProviderTitle(engine.provider)}
                </span>
                <StatusLabel status="unavailable" />
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      </section>
    </Collapsible>
  )
}

/**
 * "Find optimal backend" on a llama.cpp row (Windows and Linux): its own
 * backend updater, routed to the row's provider.
 */
function FindOptimalBackendButton({ providerName }: { providerName: string }) {
  const config = useMemo(
    () => ({
      ...backendUpdaterConfigFor(providerName),
      // The engine's page and the global dialog own the one-time recheck.
      postUpgradeRecheckEnabled: false,
    }),
    [providerName]
  )
  const optimal = useFindOptimalBackend(providerName, useBackendUpdater(config))
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={optimal.busy}
      onClick={() => void optimal.find()}
    >
      {optimal.busy ? (
        <RefreshCircle size={14} className="animate-spin" />
      ) : (
        <Rocket size={14} />
      )}
      <span>{optimal.label}</span>
    </Button>
  )
}

/**
 * The audio row's settings: what stands between this computer and the engine
 * (Install with its size, the download's progress, no build for this
 * computer, a core without audio), the same notice as the Audios studio's,
 * then the installed builds. Without the notice a computer with no build
 * unfolds to nothing and has no way to install one here.
 */
function AudioEnginePanel() {
  useEffect(() => {
    void useAudioGenerationStore.getState().bind()
  }, [])
  return (
    <>
      <AudioEngineNotice />
      <InstalledEngineBuilds engine={AUDIO_ENGINE} />
    </>
  )
}

/**
 * One engine: its name and facts, whether its build is current, "Update"
 * while the core offers one, and its settings unfolding underneath.
 */
function EngineRow({
  testId,
  taskId,
  icon,
  name,
  description,
  status,
  onUpdate,
  actions,
  reveal,
  children,
}: {
  testId: string
  taskId?: string
  icon: ReactNode
  name: string
  description: string
  status: UpdateStatus | null
  /** Shown while an update is offered. */
  onUpdate?: () => void
  /** Engine-specific buttons left of the chevron. */
  actions?: ReactNode
  /**
   * Set when the page was opened for this engine: the row unfolds and is
   * scrolled to, and again whenever the key changes (a later link to the same
   * engine, after the person folded it).
   */
  reveal?: string
  children: ReactNode
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(reveal !== undefined)
  const panelId = useId()
  const rowRef = useRef<HTMLLIElement>(null)
  const transfer = useDownloadStore((s) => taskId ? s.downloads[taskId] : undefined)
  const updating = status === 'updating' || !!transfer

  useEffect(() => {
    if (reveal === undefined) return
    setOpen(true)
    rowRef.current?.scrollIntoView?.({ block: 'start' })
  }, [reveal])

  return (
    <li ref={rowRef} data-testid={testId} className="management-panel">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <span className="flex size-6 shrink-0 items-center justify-center text-muted-foreground">
          {icon}
        </span>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen(!open)}
          className="min-h-(--control-height) min-w-24 flex-1 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="block truncate text-sm font-medium">{name}</span>
          <span className="mt-1 block truncate text-xs text-muted-foreground">
            {description}
          </span>
        </button>
        {updating ? (
          <span role="status" data-status="updating" className="text-xs tabular-nums text-muted-foreground">
            {downloadStageLabel(t, transfer?.stage) ?? [
              t('common:downloading'),
              transfer && transfer.total > 0 && Math.round(transfer.progress * 100) + '%',
            ].filter(Boolean).join(' · ')}
          </span>
        ) : status && <StatusLabel status={status} />}
        {onUpdate && status === 'available' && !updating && (
          <Button
            size="sm"
            variant="outline"
            aria-label={t('providers:overview.updateEngine', { name })}
            onClick={onUpdate}
          >
            <Download size={14} />
            <span>{t('providers:overview.update')}</span>
          </Button>
        )}
        {actions}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={t(
            open
              ? 'providers:overview.collapseSettings'
              : 'providers:overview.expandSettings',
            { name }
          )}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown
            size={16}
            className={cn(
              'motion-safe:transition-transform',
              open && 'rotate-180'
            )}
          />
        </Button>
      </div>
      {open && (
        <div
          id={panelId}
          role="region"
          aria-label={t('providers:overview.settingsOf', { name })}
          className="px-4 pb-4 pt-1"
        >
          {children}
        </div>
      )}
    </li>
  )
}

/**
 * Models Hub → Inference engines: group usable engines by purpose, then
 * list unavailable engines. A row says whether the engine's build is current
 * and offers the core's update; its settings unfold underneath — a language
 * engine's are its page's, without the models. "Check for updates" asks the
 * core again for every engine; on Windows and Linux the llama.cpp rows also
 * offer "Find optimal backend". Engines have no start or stop of their own:
 * one runs while a model is loaded on it. `openEngine` opens on that
 * engine's row unfolded (`engineSettingsLink`); with `engineUpdate` its
 * managed setup asks to confirm the update.
 */
export function InferenceEnginesOverview({
  openEngine,
  engineUpdate = false,
}: { openEngine?: string; engineUpdate?: boolean } = {}) {
  const { t } = useTranslation()
  const serviceHub = useServiceHub()
  const navigate = useNavigate()
  const providers = useModelProvider((state) => state.providers)
  const versions = useEngineVersionsStore((state) => state.engines)
  const checking = useEngineVersionsStore((state) => state.loading)
  const showMedia = PlatformFeatures[PlatformFeature.MEDIA_GENERATION]
  const showVoice = PlatformFeatures[PlatformFeature.VOICE_INPUT]
  // Only a core with the audio module reports this engine; an older one shows
  // no row rather than a broken one.
  const showAudio =
    PlatformFeatures[PlatformFeature.AUDIO_GENERATION] &&
    versions[AUDIO_ENGINE] !== undefined
  // Engines whose update is running: their offer stays until the core's
  // `engine:changed` refreshes the answer.
  const [updating, setUpdating] = useState<ReadonlySet<EngineId>>(new Set())

  // A negative verdict can arrive without any change to the provider store.
  const [checkedVisibility, setCheckedVisibility] = useState(false)
  // Ask gated engines again each time this page opens: a TensorRT-LLM descriptor published since
  // the app started shows the provider here without an update (spec `tensorrt-llm-desktop`).
  useEffect(() => {
    void refreshAppManagedProviders(() => serviceHub.providers().getProviders())
      .then((checked) => {
        if (checked) setCheckedVisibility(true)
      })
      .catch((error) =>
        console.warn('Could not refresh gated providers:', error)
      )
  }, [serviceHub])

  const engines = useMemo(
    () => sortProvidersForSettings(providers.filter(isListedEngine)),
    [providers]
  )

  const statusOf = (engine: string) =>
    updateStatusOf(
      versions[engine as EngineId],
      updating.has(engine as EngineId)
    )

  const applyUpdate = async (engine: EngineId, offer: EngineUpdateOffer) => {
    if (offer.apply === 'reinstall') {
      // A reinstall downloads a large image and asks for consent: the
      // engine's unfolded setup confirms it first, as from the banner.
      await navigate(engineSettingsLink(engine, { engineUpdate: true }))
      return
    }
    setUpdating((held) => new Set(held).add(engine))
    try {
      await installEngineUpdate(offer)
      await useEngineVersionsStore.getState().refresh()
    } catch (error) {
      console.error('Engine update failed:', error)
      toast.error(t('providers:overview.updateFailed'), {
        description: extractModelErrorMessage(error),
      })
    } finally {
      setUpdating((held) => {
        const next = new Set(held)
        next.delete(engine)
        return next
      })
    }
  }

  const updateTask = (engine: string) => {
    const versionsForEngine = versions[engine as EngineId]
    const offer = versionsForEngine && engineUpdateOfferFrom(versionsForEngine)
    return offer ? engineUpdateTaskId(offer.provider, offer.targetVersion) : undefined
  }

  const onUpdate = (engine: string) => {
    const entry = versions[engine as EngineId]
    const offer = entry ? engineUpdateOfferFrom(entry) : null
    if (!offer) return undefined
    return () => void applyUpdate(engine as EngineId, offer)
  }

  // Only actionable rows participate in the update count.
  const listed = useMemo(() => {
    const ids = engines.map((engine) => engine.provider as EngineId)
    if (showMedia) ids.push(MEDIA_ENGINE)
    if (showAudio) ids.push(AUDIO_ENGINE)
    return new Set(ids)
  }, [engines, showMedia, showAudio])

  // Only a populated host snapshot can establish that an engine is absent.
  // Media and audio are desktop-wide capabilities. Missing audio on an old
  // core says nothing about the device. Voice reuses upstream llama.cpp.
  const hasHostSnapshot = Object.keys(versions).length > 0
  const unavailable = sortProvidersForSettings(
    ENGINE_IDS.filter((id) => {
      if (id === MEDIA_ENGINE || id === AUDIO_ENGINE || listed.has(id))
        return false
      return (
        excludedOnPlatform(id) ||
        isEngineUnsupported(id, {
          missingFromHost: hasHostSnapshot && !versions[id],
          checkedVisibility,
        })
      )
    }).map((provider) => ({ provider }))
  )

  const checkForUpdates = async () => {
    await useEngineVersionsStore.getState().refresh({ force: true })
    const { engines: answer, error } = useEngineVersionsStore.getState()
    if (error) {
      toast.error(t('providers:overview.checkFailed'), {
        description: error.message,
      })
      return
    }
    const offered = [...listed].filter((engine) => {
      const entry = answer[engine]
      return entry ? engineUpdateOfferFrom(entry) !== null : false
    })
    if (offered.length === 0) {
      toast.success(t('providers:overview.allUpToDate'))
    } else {
      toast.info(
        t('providers:overview.updatesFound', { count: offered.length })
      )
    }
  }

  const mediaBuild = versions[MEDIA_ENGINE]?.active?.version
  const audioBuild = versions[AUDIO_ENGINE]?.active?.version
  const voiceInstalled = providers.some(
    (provider) =>
      provider.provider === VOICE_PROVIDER &&
      provider.models.some((model) => model.id === VOICE_MODEL_ID)
  )

  return (
    <div className="management-page provider-page flex h-svh w-full min-w-0 flex-col">
      <HeaderPage>
        <div className="flex w-full min-w-0 items-center justify-between gap-3">
          <h1 className="management-title">
            {t('common:navigation.inferenceEngines')}
          </h1>
          <Button
            size="sm"
            variant="outline"
            disabled={checking}
            onClick={() => void checkForUpdates()}
          >
            {checking ? (
              <RefreshCircle size={14} className="animate-spin" />
            ) : (
              <Refresh size={14} />
            )}
            <span>{t('providers:overview.checkForUpdates')}</span>
          </Button>
        </div>
      </HeaderPage>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pb-6">
        <Group
          title={t('providers:overview.language')}
          icon={<Cpu size={16} aria-hidden />}
        >
          {engines.map((provider) => {
            const build =
              versions[provider.provider as EngineId]?.active?.version
            return (
              <EngineRow
                key={provider.provider}
                testId={`engine-row-${provider.provider}`}
                icon={<ProvidersAvatar provider={provider} />}
                name={getProviderTitle(provider.provider)}
                description={joinFacts([
                  provider.models.length === 1
                    ? t('providers:overview.modelCountOne')
                    : t('providers:overview.modelCountOther', {
                        count: provider.models.length,
                      }),
                  build && t('providers:overview.build', { version: build }),
                  !provider.active && t('providers:overview.status.disabled'),
                ])}
                taskId={updateTask(provider.provider)}
                status={statusOf(provider.provider)}
                onUpdate={onUpdate(provider.provider)}
                reveal={
                  provider.provider === openEngine
                    ? `${openEngine}:${engineUpdate ? 'update' : 'settings'}`
                    : undefined
                }
                actions={
                  offersOptimalBackend(provider.provider) && (
                    <FindOptimalBackendButton
                      providerName={provider.provider}
                    />
                  )
                }
              >
                <EngineDetail
                  providerName={provider.provider}
                  embedded
                  engineUpdate={
                    engineUpdate && provider.provider === openEngine
                  }
                />
              </EngineRow>
            )
          })}
        </Group>
        {showMedia && (
          <Group
            title={t('providers:overview.media')}
            icon={<Clapperboard size={16} aria-hidden />}
          >
            <EngineRow
              testId="engine-row-sd-cpp"
              icon={<Clapperboard size={18} />}
              name={MEDIA_ENGINE_NAME}
              description={joinFacts([
                t('providers:overview.mediaDescription'),
                mediaBuild &&
                  t('providers:overview.build', { version: mediaBuild }),
              ])}
              status={statusOf(MEDIA_ENGINE)}
              onUpdate={onUpdate(MEDIA_ENGINE)}
            >
              <MediaSettingsPanel />
            </EngineRow>
          </Group>
        )}
        {showAudio && (
          <Group
            title={t('audios:engine.groupTitle')}
            icon={<AudioLines size={16} aria-hidden />}
          >
            <EngineRow
              testId="engine-row-audio-cpp"
              icon={<AudioLines size={18} />}
              name={getProviderTitle(AUDIO_ENGINE)}
              description={joinFacts([
                t('audios:engine.rowDescription'),
                audioBuild &&
                  t('providers:overview.build', { version: audioBuild }),
              ])}
              taskId={updateTask(AUDIO_ENGINE)}
              status={statusOf(AUDIO_ENGINE)}
              onUpdate={onUpdate(AUDIO_ENGINE)}
            >
              <AudioEnginePanel />
            </EngineRow>
          </Group>
        )}
        {showVoice && (
          <Group
            title={t('providers:overview.voice')}
            icon={<Mic size={16} aria-hidden />}
          >
            {/* Voxtral runs on stock llama.cpp: its build and update are
                that engine's, offered on its row. */}
            <EngineRow
              testId="engine-row-voice"
              icon={<Mic size={18} />}
              name={t('common:voice')}
              description={t('providers:overview.voiceDescription', {
                model: VOICE_MODEL_NAME,
              })}
              status={
                voiceInstalled ? statusOf(VOICE_PROVIDER) : 'notInstalled'
              }
            >
              <VoiceSettingsPanel />
            </EngineRow>
          </Group>
        )}
        {unavailable.length > 0 && <UnavailableEngines engines={unavailable} />}
      </div>
    </div>
  )
}
