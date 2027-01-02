import { LoraPicker } from '@/containers/LoraPicker'
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
} from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  IconChevronDown,
  IconChevronRight,
  IconPhotoVideo,
  IconSettings,
  IconSparkles,
} from '@/components/icons/tabler'
import { useShallow } from 'zustand/shallow'

import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  collapsiblePanelAnimation,
} from '@/components/ui/collapsible'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { route } from '@/constants/routes'
import { useTauriDragDrop } from '@/containers/chatInput/useTauriDragDrop'
import { ImageApiSettingsCard } from '@/containers/images/ImageApiSettingsCard'
import { ImageField, ImageFieldHint } from '@/containers/images/ImageField'
import { ImageGenerateButton } from '@/containers/images/ImageGenerateButton'
import { ImageModelPicker } from '@/containers/images/ImageModelPicker'
import { ImageParamSlider } from '@/containers/images/ImageParamSlider'
import { AdvancedSelect } from '@/containers/images/AdvancedSelect'
import { MediaPromptCard } from '@/containers/images/MediaStudio'
import { ImageSeedField } from '@/containers/images/ImageSeedField'
import { ImageSourceDropzone } from '@/containers/images/ImageSourceDropzone'
import { MediaSettingsHeading } from '@/containers/images/MediaSettingsHeading'
import { MediaPageHeading } from '@/containers/images/MediaPageHeading'
import { useImageEngine } from '@/hooks/useImageEngine'
import { isMini } from '@/lib/video/magi2'
import { useRemoteMediaForm } from '@/hooks/useRemoteMediaForm'
import {
  IMAGE_IDLE_UNLOAD_OPTIONS,
  IMAGE_OFFLOAD_OVERRIDES,
  useImageSetting,
  type ImageEngineOverride,
  type ImageEvictPolicy,
  type ImageOffloadOverride,
} from '@/hooks/useImageSetting'
import { useVideoForm } from '@/hooks/useVideoForm'
import { useVideoGeneration } from '@/hooks/useVideoGeneration'
import { useVideoSetting } from '@/hooks/useVideoSetting'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { cn } from '@/lib/utils'
import { durationOptions } from '@/lib/video/duration'
import { useImageGenerationStore } from '@/stores/image-generation-store'
import { ConfirmVideoExceedsMemory } from './ConfirmVideoExceedsMemory'
import { VideoDurationSelect } from './VideoDurationSelect'
import { VideoEstimateLine } from './VideoEstimateLine'
import { RemoteVideoOptionsFields } from './RemoteVideoOptionsFields'
import { VideoResolutionSelect } from './VideoResolutionSelect'

/** Until a model reports its presets: LTX's landscape default. */
const FALLBACK_PRESETS: readonly [number, number][] = [[768, 512]]
const FALLBACK_STEPS: [number, number] = [1, 50]
const FALLBACK_LATTICE = { fps: 24, min: 9, max: 257, step: 8, offset: 1 }
const MINI_FRAME_LIMITS = { maxBytes: 16 * 1024 * 1024, maxSide: 4096 }

type VideoPromptFormProps = {
  className?: string
  modelsOpen?: boolean
  onModelsOpenChange?: (open: boolean) => void
}

/**
 * The left column of the Video page: the same column as Images with the
 * video knobs — a resolution preset, a duration, the fixed frame rate, steps,
 * guidance, the seed — and the same Advanced fold. The load-time options
 * (memory, engine, evicting chat, idle unload) are the Images settings: one
 * engine, one resident model, so one set of rules.
 */
export const VideoPromptForm = memo(function VideoPromptForm({
  className,
  modelsOpen: controlledModelsOpen,
  onModelsOpenChange,
}: VideoPromptFormProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const form = useVideoForm(
    useShallow((state) => ({
      prompt: state.prompt,
      negativePrompt: state.negativePrompt,
      negativeOpen: state.negativeOpen,
      width: state.width,
      height: state.height,
      frames: state.frames,
      steps: state.steps,
      cfgScale: state.cfgScale,
      guidance: state.guidance,
      seedText: state.seedText,
      patch: state.patch,
      resetToDefaults: state.resetToDefaults,
      adoptModel: state.adoptModel,
    }))
  )
  const { advancedOpen, setAdvancedOpen } = useVideoSetting(
    useShallow((state) => ({
      advancedOpen: state.advancedOpen,
      setAdvancedOpen: state.setAdvancedOpen,
    }))
  )
  const {
    keepModelLoaded,
    setKeepModelLoaded,
    idleUnloadMinutes,
    setIdleUnloadMinutes,
    offloadOverride,
    setOffloadOverride,
    engineOverride,
    setEngineOverride,
    evictChatModel,
    setEvictChatModel,
  } = useImageSetting(
    useShallow((state) => ({
      keepModelLoaded: state.keepModelLoaded,
      setKeepModelLoaded: state.setKeepModelLoaded,
      idleUnloadMinutes: state.idleUnloadMinutes,
      setIdleUnloadMinutes: state.setIdleUnloadMinutes,
      offloadOverride: state.offloadOverride,
      setOffloadOverride: state.setOffloadOverride,
      engineOverride: state.engineOverride,
      setEngineOverride: state.setEngineOverride,
      evictChatModel: state.evictChatModel,
      setEvictChatModel: state.setEvictChatModel,
    }))
  )
  const engine = useImageEngine()
  const applyIdleSettings = useImageGenerationStore(
    (state) => state.applyIdleSettings
  )
  const generation = useVideoGeneration()
  // The picked model's, known from the catalog before it starts: the
  // controls it needs are there at once and do not appear on load.
  const { capabilities, targetFamilyId, remote, remoteOptions } = generation
  const mini = isMini(remote?.target)
  const remoteParams = remote?.descriptor.params
  const setRemoteWorkflow = useRemoteMediaForm(
    (state) => state.setVideoWorkflow
  )
  const firstFrame = useRemoteMediaForm((state) => state.firstFrame)
  const setFirstFrame = useRemoteMediaForm((state) => state.setFirstFrame)
  const [internalModelsOpen, setInternalModelsOpen] = useState(false)
  const modelsOpen = controlledModelsOpen ?? internalModelsOpen
  const setModelsOpen = onModelsOpenChange ?? setInternalModelsOpen

  // A model was picked or loaded: the draft becomes its. Starting the
  // picked model changes nothing the user set, only the model's report.
  useEffect(() => {
    if (targetFamilyId && capabilities)
      form.adoptModel(targetFamilyId, capabilities)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetFamilyId, capabilities])

  const presets = capabilities?.resolutionPresets ?? FALLBACK_PRESETS
  const lattice = capabilities
    ? { fps: capabilities.fps, ...capabilities.frames }
    : FALLBACK_LATTICE
  const durations = useMemo(
    () =>
      durationOptions(lattice, undefined, [
        ...(capabilities ? [capabilities.frames.default] : []),
        form.frames,
      ]),
    // The lattice is derived from the capabilities object, which is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [capabilities, form.frames]
  )
  const [minSteps, maxSteps] = capabilities?.ranges.steps ?? FALLBACK_STEPS
  const showNegative = remote
    ? remoteParams?.negative_prompt === true
    : (capabilities?.supportsNegativePrompt ?? false)
  const showSeed = !remote || remoteParams?.seed === true
  // A family distilled to run at cfg 1 has no classifier-free guidance to
  // tune (LTX); Wan runs at cfg 5 with a negative prompt, so it gets the knob.
  const showGuidance =
    !capabilities ||
    capabilities.defaults.cfgScale > 1 ||
    capabilities.supportsNegativePrompt
  const showDistilledGuidance = capabilities?.supportsGuidance ?? false
  const busy = generation.generating
  const remoteWorkflows = remote?.descriptor.workflows
  // Mini and provider models can accept a first frame when their profile offers it.
  const workflow = generation.request.workflow ?? 'create'
  const target = remote?.target
  const pickFrame = useCallback(
    (frame: typeof firstFrame) => {
      // The file dialog may finish after another model was selected.
      if (target && useVideoSetting.getState().selectedRemote === target) setFirstFrame(frame)
    },
    [target, setFirstFrame]
  )
  const [dragOver, setDragOver] = useState(false)
  useTauriDragDrop({
    enabled: mini && workflow === 'image-to-video' && !busy && !firstFrame,
    onDragOver: () => setDragOver(true),
    onDragLeave: () => setDragOver(false),
    onDrop: (paths) => {
      const path = paths.find((file) => file.toLowerCase().endsWith('.png'))
      if (path) pickFrame({ path, width: 0, height: 0 })
    },
  })
  const modes = ([
    { id: 'create', icon: IconSparkles, title: t('videos:workflow.textToVideo') },
    { id: 'image-to-video', icon: IconPhotoVideo, title: t('videos:workflow.imageToVideo.title') },
  ] as const).filter(({ id }) =>
    remoteWorkflows ? remoteWorkflows.includes(id) : id === 'create'
  )
  const idleLabel = (minutes: number) =>
    minutes === 0
      ? t('settings:media.idleNever')
      : t('settings:media.idleMinutes', { minutes })
  const memoryLabel = (value: ImageOffloadOverride) =>
    t(
      value === 'auto'
        ? 'images:form.memoryAuto'
        : value === 'none'
          ? 'images:form.memoryNone'
          : value === 'group'
            ? 'images:form.memoryGroup'
            : 'images:form.memoryModel'
    )
  const engineLabel = (value: ImageEngineOverride) =>
    value === 'auto'
      ? t('settings:media.engineAuto')
      : value === 'sd-cpp'
        ? 'stable-diffusion.cpp'
        : 'diffusers'
  const evictLabel = (value: ImageEvictPolicy) =>
    value === 'always'
      ? t('settings:media.evictAlways')
      : t('settings:media.evictWhenNeeded')

  const setKeep = (value: boolean) => {
    setKeepModelLoaded(value)
    void applyIdleSettings()
  }

  const setIdle = (minutes: number) => {
    setIdleUnloadMinutes(minutes)
    void applyIdleSettings()
  }

  const onPromptKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        if (generation.canGenerate) void generation.generate()
      }
    },
    [generation]
  )

  return (
    <form
      className={cn('flex min-h-0 flex-1 flex-col', className)}
      onSubmit={(event) => {
        event.preventDefault()
        if (generation.canGenerate) void generation.generate()
      }}
      data-testid="video-prompt-form"
    >
      <div
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5 [scrollbar-gutter:stable]"
        data-media-form-scroller
        data-testid="video-form-scroller"
      >
        <div className="flex flex-col gap-4">
          <MediaPageHeading
            title={t('videos:page.title')}
            subtitle={t('videos:page.subtitle')}
            testIdPrefix="video"
          />
          {modes.length === 2 ? (
            <div
              role="group"
              aria-label={t('videos:workflow.choose')}
              data-testid="video-workflow-select"
              data-mode={workflow}
              className="grid min-w-0 grid-cols-2 gap-1 rounded-full bg-(--chat-input-fill) p-1"
            >
              {modes.map(({ id, icon: Icon, title }) => (
                <Button
                  key={id}
                  type="button"
                  size="sm"
                  variant={workflow === id ? 'default' : 'ghost'}
                  aria-pressed={workflow === id}
                  title={title}
                  disabled={busy}
                  className="min-w-0 px-2"
                  data-testid={`video-workflow-option-${id}`}
                  onClick={() => setRemoteWorkflow(id)}
                >
                  <Icon aria-hidden="true" />
                  <span className="truncate">{title}</span>
                </Button>
              ))}
            </div>
          ) : modes.length === 1 ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="video-workflow-title">
              {workflow === 'create' ? <IconSparkles size={16} /> : <IconPhotoVideo size={16} />}
              {modes[0].title}
            </div>
          ) : null}
        </div>

        {remote && workflow === 'image-to-video' && (
          <ImageField label={mini ? t('videos:mini.firstFrame') : t('videos:remote.firstFrame')}>
            <ImageSourceDropzone
              path={firstFrame?.path ?? null}
              pngLimits={mini ? MINI_FRAME_LIMITS : undefined}
              dragOver={mini && dragOver}
              onPick={pickFrame}
              disabled={busy}
              caption={
                firstFrame
                  ? `${firstFrame.width}×${firstFrame.height}`
                  : undefined
              }
              testId="video-first-frame"
            />
          </ImageField>
        )}

        <MediaPromptCard testId="video-prompt-card">
          <ImageModelPicker
            open={modelsOpen}
            onOpenChange={setModelsOpen}
            modality="video"
          />
          {!remote && generation.targetArtifactId && (
            <LoraPicker
              key={generation.targetArtifactId}
              model={generation.targetArtifactId}
              mode="video"
              disabled={generation.generating}
            />
          )}
          <ImageField htmlFor="video-prompt" label={t('videos:form.prompt')}>
            <Textarea
              id="video-prompt"
              value={form.prompt}
              placeholder={t('videos:form.promptPlaceholder')}
              onChange={(event) => form.patch({ prompt: event.target.value })}
              onKeyDown={onPromptKeyDown}
              rows={3}
              className="min-h-20 resize-none rounded-xl bg-background px-3.5 py-2.5"
            />
          </ImageField>
          <ImageGenerateButton
            generating={generation.generating}
            stopRequested={generation.stopRequested}
            disabledReason={generation.disabledReason}
            modality="video"
            imageCount={1}
            onGenerate={() => void generation.generate()}
            onStop={() => void generation.stop()}
          />
          <VideoEstimateLine estimate={generation.estimate} />
          {/* Portalled out of the form: its buttons never submit it. */}
          <ConfirmVideoExceedsMemory {...generation.confirmation} />
        </MediaPromptCard>

        {showNegative && (
          <Collapsible
            open={form.negativeOpen}
            onOpenChange={(open) => form.patch({ negativeOpen: open })}
            className="flex flex-col gap-1.5"
          >
            <div className="flex items-center gap-1">
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  {t('videos:form.negativePrompt')}
                  <IconChevronDown
                    size={14}
                    className={cn(
                      'transition-transform',
                      form.negativeOpen && 'rotate-180'
                    )}
                  />
                </button>
              </CollapsibleTrigger>
              <ImageFieldHint>{t('videos:form.negativeHint')}</ImageFieldHint>
            </div>
            <CollapsibleContent className={collapsiblePanelAnimation}>
              <Textarea
                id="video-negative-prompt"
                aria-label={t('videos:form.negativePrompt')}
                value={form.negativePrompt}
                placeholder={t('videos:form.negativePlaceholder')}
                onChange={(event) =>
                  form.patch({ negativePrompt: event.target.value })
                }
                onKeyDown={onPromptKeyDown}
                rows={2}
                className="min-h-16 resize-none rounded-2xl px-4 py-3"
              />
            </CollapsibleContent>
          </Collapsible>
        )}

        {/* Reset sits over what it puts back; the prompts stay. */}
        <MediaSettingsHeading
          label={t('common:settings')}
          resetLabel={t('videos:form.reset')}
          resetHint={t('videos:form.resetHint')}
          onReset={
            remote
              ? () => {
                  useRemoteMediaForm.setState({ video: {} })
                  if (mini) form.patch({ seedText: '' })
                }
              : capabilities
                ? () => form.resetToDefaults(capabilities)
                : undefined
          }
          disabled={busy}
          testIdPrefix="video"
        />

        {mini && (
          <p className="text-xs text-muted-foreground" data-testid="magi2-profile">{t('videos:mini.profile')}</p>
        )}
        {remote && remoteOptions && (
          <RemoteVideoOptionsFields
            descriptor={remote.descriptor}
            options={remoteOptions}
            disabled={busy}
          />
        )}

        {/* The presets, frame lattice, rate and sampling are the local engine's. */}
        {!remote && (
          <>
            <VideoResolutionSelect
              width={form.width}
              height={form.height}
              presets={presets}
              disabled={busy}
              onChange={(size) => form.patch(size)}
            />

            <VideoDurationSelect
              frames={form.frames}
              options={durations}
              disabled={busy}
              onChange={(frames) => form.patch({ frames })}
            />

            {/* The rate is the model's own; it is shown, not chosen. */}
            <div className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-1 text-xs font-medium text-muted-foreground">
                <span className="truncate">{t('videos:form.frameRate')}</span>
                <ImageFieldHint>
                  {t('videos:form.frameRateHint')}
                </ImageFieldHint>
              </span>
              <span
                className="shrink-0 font-mono text-sm tabular-nums"
                data-testid="video-frame-rate"
              >
                {t('videos:form.fps', { fps: lattice.fps })}
              </span>
            </div>

            <div className="flex flex-col gap-3.5 pt-1">
              <ImageParamSlider
                id="video-steps"
                label={t('videos:form.steps')}
                description={t('videos:form.stepsHint')}
                value={form.steps}
                min={minSteps}
                max={maxSteps}
                step={1}
                disabled={busy}
                onChange={(steps) => form.patch({ steps })}
              />
              {showGuidance && (
                <ImageParamSlider
                  id="video-guidance"
                  label={t('videos:form.guidance')}
                  description={t('videos:form.guidanceHint')}
                  value={form.cfgScale}
                  min={1}
                  max={20}
                  step={0.5}
                  disabled={busy}
                  onChange={(cfgScale) => form.patch({ cfgScale })}
                />
              )}
              {showDistilledGuidance && (
                <ImageParamSlider
                  id="video-distilled-guidance"
                  label={t('videos:form.distilledGuidance')}
                  description={t('videos:form.distilledGuidanceHint')}
                  value={
                    form.guidance ?? capabilities?.defaults.guidance ?? 3.5
                  }
                  min={0}
                  max={20}
                  step={0.5}
                  disabled={busy}
                  onChange={(guidance) => form.patch({ guidance })}
                />
              )}
            </div>
          </>
        )}

        {showSeed && (
          <ImageSeedField
            id="video-seed"
            value={form.seedText}
            disabled={busy}
            onChange={(seedText) => form.patch({ seedText })}
          />
        )}

        {!remote && (
          <Collapsible
            open={advancedOpen}
            onOpenChange={setAdvancedOpen}
            className="mt-1"
          >
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="flex min-h-9 w-full items-center gap-2 rounded-xl bg-secondary/50 px-3 py-2 text-left transition-colors hover:bg-secondary"
                data-testid="video-advanced-toggle"
              >
                <span className="min-w-0 flex-1 text-sm font-medium">
                  {t('videos:form.advanced')}
                </span>
                <IconChevronDown
                  size={16}
                  className={cn(
                    'shrink-0 text-muted-foreground transition-transform',
                    advancedOpen && 'rotate-180'
                  )}
                />
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent
              className={cn(
                collapsiblePanelAnimation,
                'duration-250 ease-out will-change-[height] motion-reduce:animate-none motion-reduce:duration-0'
              )}
              data-testid="video-advanced-panel"
            >
              <div className="flex flex-col gap-3 pt-3">
                <AdvancedSelect
                  label={t('images:form.memory')}
                  hint={t('images:form.memoryHint')}
                  value={offloadOverride}
                  options={IMAGE_OFFLOAD_OVERRIDES.map((value) => [
                    value,
                    memoryLabel(value),
                  ])}
                  onChange={setOffloadOverride}
                />
                {engine.engineChoices.length > 1 && (
                  <AdvancedSelect
                    label={t('settings:media.engineOverride')}
                    hint={t('images:form.engineHint')}
                    value={engineOverride}
                    options={(
                      ['auto', ...engine.engineChoices] as ImageEngineOverride[]
                    ).map((value) => [value, engineLabel(value)])}
                    onChange={setEngineOverride}
                  />
                )}
                <AdvancedSelect
                  label={t('images:form.evictChat')}
                  hint={t('settings:media.evictChatDescription')}
                  value={evictChatModel}
                  options={(['whenNeeded', 'always'] as ImageEvictPolicy[]).map(
                    (value) => [value, evictLabel(value)]
                  )}
                  onChange={setEvictChatModel}
                />
                <AdvancedSelect
                  label={t('settings:media.idleUnload')}
                  hint={t('settings:media.idleUnloadDescription')}
                  value={idleUnloadMinutes}
                  disabled={keepModelLoaded}
                  options={IMAGE_IDLE_UNLOAD_OPTIONS.map((minutes) => [
                    minutes,
                    idleLabel(minutes),
                  ])}
                  onChange={setIdle}
                />
                <div className="flex h-8 items-center justify-between gap-3">
                  <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
                    {t('settings:media.keepLoaded')}
                    <ImageFieldHint>
                      {t('settings:media.keepLoadedDescription')}
                    </ImageFieldHint>
                  </span>
                  <Switch
                    checked={keepModelLoaded}
                    onCheckedChange={setKeep}
                    aria-label={t('settings:media.keepLoaded')}
                  />
                </div>
                <ImageApiSettingsCard variant="embedded" resource="videos" />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-full justify-between rounded-full"
                  onClick={() => void navigate({ to: route.settings.media })}
                >
                  <span className="flex items-center gap-2">
                    <IconSettings size={14} className="text-muted-foreground" />
                    {t('images:form.mediaSettings')}
                  </span>
                  <IconChevronRight size={14} />
                </Button>
              </div>
            </CollapsibleContent>
          </Collapsible>
        )}
      </div>
    </form>
  )
})

export default VideoPromptForm
