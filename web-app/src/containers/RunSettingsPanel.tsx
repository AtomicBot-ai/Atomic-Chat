import { scrollFade } from '@/components/ui/scroll-fade'
import { activeSparkProfile } from '@/lib/active-spark'
import { isDeepSeek1214, requiresR2 } from '@/lib/atomic-engine-model-id'
import { checkDeepSeek1214 } from '@/lib/atomic-engine-check'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'
import { useAppState } from '@/hooks/useAppState'
import { requiresPositiveRepeatPenalty } from '@/lib/model-sampling'
import { SparkSettings } from './SparkSettings'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { ChevronDown, RotateCcw, X } from '@/components/icons/lucide'
import { IconChevronDown, IconCirclePlus } from '@/components/icons/tabler'

import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { AvatarEmoji } from '@/containers/AvatarEmoji'
import { LoraPicker } from '@/containers/LoraPicker'
import { useChatSessions } from '@/stores/chat-session-store'
import { DrafterPicker } from '@/containers/DrafterPicker'
import { ModelSettingsList } from '@/containers/ModelSetting'
import { getModelSettingEntries } from '@/lib/model-setting-entries'
import { ParametersSection } from '@/containers/ParametersSection'
import AddEditAssistant from '@/containers/dialogs/AddEditAssistant'
import { useAssistant } from '@/hooks/useAssistant'
import { useEffectiveAssistant } from '@/hooks/useEffectiveAssistant'
import {
  formatContextSize,
  useModelContextLength,
} from '@/hooks/useModelContextLength'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  RUN_SETTINGS_SAMPLING_KEYS,
  withDefaultSampling,
} from '@/lib/sampling-defaults'
import { cn } from '@/lib/utils'
import { isLocalEngineProvider } from '@/lib/cloud-providers'
import { toast } from 'sonner'

type RunSettingsPanelProps = {
  presentation?: 'panel' | 'popover'
  isGenerating?: boolean
  onClose: () => void
}

function SettingsAvatar({ assistant }: { assistant: Assistant }) {
  return (
    <span aria-hidden className="grid shrink-0 place-items-center">
      <AvatarEmoji
        avatar={assistant.avatar}
        name={assistant.name}
        imageClassName="size-4 object-contain"
        textClassName="text-sm"
      />
    </span>
  )
}

const INLINE_MODEL_SETTING_KEYS = ['ctx_len', 'auto_increase_ctx_len'] as const

const HEADER_ICON_BUTTON =
  'flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/70 outline-none ring-sidebar-ring transition-colors hover:bg-sidebar-foreground/8 hover:text-sidebar-foreground focus-visible:ring-2'

function Section({
  title,
  action,
  children,
  defaultOpen = true,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
  defaultOpen?: boolean
}) {
  return (
    <Collapsible defaultOpen={defaultOpen}>
      <div className="flex flex-wrap items-center gap-x-2">
        <CollapsibleTrigger className="group flex min-h-8 flex-1 items-center gap-1.5 rounded-md text-left text-sm font-medium hover:text-muted-foreground">
          <span>{title}</span>
          <ChevronDown
            aria-hidden
            className="size-3.5 shrink-0 motion-safe:transition-transform group-data-[state=closed]:-rotate-90"
          />
        </CollapsibleTrigger>
        {action}
      </div>
      <CollapsibleContent className="pt-2">{children}</CollapsibleContent>
    </Collapsible>
  )
}

/**
 * Shared by the composer popover and the fallback sidebar: which assistant answers, how much
 * context the local model loads with (plus its other load-time options), and
 * the assistant's sampling. Sampling and the assistant persist through the
 * assistant store; model settings through the provider store, restarting a
 * loaded model when needed.
 */
export function RunSettingsPanel({
  presentation = 'panel',
  onClose,
  isGenerating = false,
}: RunSettingsPanelProps) {
  const { t } = useTranslation()
  const inPopover = presentation === 'popover'
  const {
    assistants,
    activeAssistant,
    selectAssistant,
    updateParam,
    updateInstructions,
  } = useEffectiveAssistant()
  const addAssistant = useAssistant((state) => state.addAssistant)
  const updateAssistant = useAssistant((state) => state.updateAssistant)
  const context = useModelContextLength()
  const showContext = context.available && !!context.contextSetting
  const chatActive = useChatSessions(
    (s) =>
      Object.values(s.requestActive).some(Boolean) ||
      Object.values(s.sessions).some((session) => session.isStreaming)
  )
  const showDrafter =
    !IS_IOS && !IS_ANDROID && context.provider?.provider === 'llamacpp-upstream'
  const outputLimitId = useId()
  const advancedId = useId()
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const hasAdvancedSettings =
    context.selectedModel &&
    context.provider &&
    getModelSettingEntries(
      context.selectedModel,
      context.provider.provider,
      INLINE_MODEL_SETTING_KEYS
    ).length > 0
  const [createAssistantOpen, setCreateAssistantOpen] = useState(false)
  const spark = activeSparkProfile(
    context.provider?.provider ?? '',
    context.selectedModel
  )

  const selectedId = context.selectedModel?.id
  const deepSeekId = context.provider?.provider === 'atomic-engine' &&
    selectedId && isDeepSeek1214(selectedId) ? selectedId : undefined
  const build = useEngineVersionsStore((s) => deepSeekId && s.engines['atomic-engine']?.active)
  const active = useAppState((s) => deepSeekId && s.activeModels.includes(deepSeekId))
  const [mayaId, setMayaId] = useState<string>()
  useEffect(() => {
    setMayaId(undefined)
    if (!deepSeekId || requiresR2(deepSeekId)) return
    let current = true
    void checkDeepSeek1214(deepSeekId)
      .then((model) => {
        if (current && model?.runtime === 'maya-ds4') setMayaId(deepSeekId)
      })
      .catch(() => undefined)
    return () => {
      current = false
    }
  }, [deepSeekId, build, active])
  const exposesLocalSampling =
    !spark &&
    (!deepSeekId || mayaId === deepSeekId) &&
    Boolean(context.provider && isLocalEngineProvider(context.provider))

  // A new assistant made from here is meant for the chat at hand, so it
  // becomes the active one straight away instead of only landing in Settings.
  const handleCreateAssistant = (assistant: Assistant) => {
    addAssistant(assistant)
    selectAssistant(assistant)
    setCreateAssistantOpen(false)
  }

  // Back to what a new assistant starts with, for when the sliders have been
  // dragged somewhere that no longer answers well. Sampling only: the
  // assistant, its prompt and the model's load options stay as they are.
  const handleResetSampling = () => {
    if (!activeAssistant) return
    updateAssistant({
      ...activeAssistant,
      parameters: withDefaultSampling(activeAssistant.parameters),
      sampling_overridden: false,
    })
    toast.success(t('chat:runSettings.resetSuccess'), {
      description: t('chat:runSettings.resetSuccessDescription'),
    })
  }

  const modelScope = (
    <p
      className={cn(
        'text-xs leading-snug text-muted-foreground',
        inPopover ? 'mb-4' : 'mb-3'
      )}
    >
      {t('chat:runSettings.modelScope')}
    </p>
  )
  const contextControls = showContext && (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm text-muted-foreground">
          {t('assistants:contextSize')}
        </span>
        <span className="font-mono text-xs tabular-nums">
          {formatContextSize(context.draft)}
        </span>
      </div>
      {context.fitAvailable && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            {t('assistants:contextSizeFit')}
          </span>
          <Switch
            aria-label={t('assistants:contextSizeFit')}
            checked={context.fitEnabled}
            onCheckedChange={context.setFit}
          />
        </div>
      )}
      <Slider
        aria-label={t('assistants:contextSize')}
        className="w-full"
        disabled={context.fitEnabled}
        value={[
          Math.min(
            Math.max(context.draft, context.sliderMin),
            context.sliderMax
          ),
        ]}
        min={context.sliderMin}
        max={context.sliderMax}
        step={context.sliderStep}
        onValueChange={([value]) => context.setDraft(value)}
        onValueCommit={([value]) => context.commit(value)}
      />
      {context.deviceLimit && (
        <p
          className="text-xs leading-normal text-muted-foreground"
          data-testid="run-settings-device-max"
        >
          {context.deviceLimit.trainedCtx
            ? t('assistants:contextSizeDeviceMaxBelowTrained', {
                size: formatContextSize(context.deviceLimit.maxCtx),
                trained: formatContextSize(context.deviceLimit.trainedCtx),
              })
            : t('assistants:contextSizeDeviceMax', {
                size: formatContextSize(context.deviceLimit.maxCtx),
              })}
        </p>
      )}
      <p className="text-xs leading-normal text-muted-foreground">
        {context.fitEnabled
          ? t('assistants:contextSizeFitOn')
          : t('assistants:contextSizeHint')}
      </p>
    </div>
  )
  const closeLabel = t('chat:runSettings.close')

  const resetSampling = exposesLocalSampling && (
    <Button
      variant={inPopover ? 'ghost' : 'outline'}
      size={inPopover ? 'xs' : 'sm'}
      className={
        inPopover
          ? 'text-muted-foreground'
          : 'h-8 w-full justify-center gap-1.5 text-xs'
      }
      disabled={!activeAssistant}
      onClick={handleResetSampling}
    >
      <RotateCcw className="size-3.5" />
      {t('chat:runSettings.resetSampling')}
    </Button>
  )

  return (
    <div className={inPopover ? 'flex min-h-0 flex-col' : 'h-full p-2 pl-0'}>
      <aside
        className={cn(
          'assistant-settings-pane flex min-h-0 min-w-0 flex-col overflow-hidden text-foreground',
          !inPopover &&
            'h-full rounded-[18px] border border-foreground/10 bg-[#fafafa] shadow-sm dark:bg-[#29292d]'
        )}
      >
        <div
          className={cn(
            'shrink-0 space-y-2 overflow-hidden [scrollbar-gutter:stable]',
            inPopover ? 'px-4 py-3' : 'p-3'
          )}
        >
          <div className="flex min-h-8 items-center justify-between gap-2">
            <h2 className="min-w-0 wrap-anywhere text-base font-medium leading-tight">
              {t('chat:runSettings.title')}
            </h2>
            <button
              type="button"
              className={HEADER_ICON_BUTTON}
              aria-label={closeLabel}
              title={closeLabel}
              onClick={onClose}
            >
              <X className="size-4" />
            </button>
          </div>
          {!inPopover && resetSampling}
        </div>

        <div
          ref={inPopover ? scrollFade : undefined}
          className={cn(
            'min-h-0 flex-1 overflow-auto [scrollbar-gutter:stable]',
            inPopover
              ? 'assistant-settings-scroll menu-scroll-fade space-y-5 px-4 pt-1 pb-5'
              : 'space-y-3 p-3 pt-0'
          )}
        >
          <section className="space-y-3">
            {/* Assistant: whose persona and sampling this chat uses. */}
            <div className="space-y-1.5">
              <div className="text-sm font-medium">
                {t('chat:runSettings.assistant')}
              </div>
              <p className="text-xs leading-normal text-muted-foreground">
                {t('chat:runSettings.assistantScope')}
              </p>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="assistant-settings-field h-9 w-full justify-between gap-2 rounded-xl border-transparent bg-foreground/5 shadow-none"
                  >
                    <span className="flex items-center gap-2 truncate">
                      {activeAssistant ? (
                        <SettingsAvatar assistant={activeAssistant} />
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                      <span className="truncate">
                        {activeAssistant?.name ?? t('assistants:none')}
                      </span>
                    </span>
                    <IconChevronDown
                      size={14}
                      className="text-muted-foreground"
                    />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="w-(--radix-dropdown-menu-trigger-width) max-h-64 overflow-y-auto"
                >
                  <DropdownMenuItem
                    className={!activeAssistant ? 'bg-accent' : ''}
                    onClick={() => selectAssistant(undefined)}
                  >
                    <span className="text-muted-foreground">—</span>
                    <span>{t('assistants:none')}</span>
                  </DropdownMenuItem>
                  {assistants.length > 0 ? (
                    assistants.map((assistant) => (
                      <DropdownMenuItem
                        key={assistant.id}
                        className={
                          activeAssistant?.id === assistant.id
                            ? 'bg-accent'
                            : ''
                        }
                        onClick={() => selectAssistant(assistant)}
                      >
                        <SettingsAvatar assistant={assistant} />
                        <span className="truncate">
                          {assistant.name || t('assistants:none')}
                        </span>
                      </DropdownMenuItem>
                    ))
                  ) : (
                    <DropdownMenuItem disabled>
                      <span className="text-muted-foreground">
                        {t('assistants:noAssistants')}
                      </span>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => setCreateAssistantOpen(true)}
                  >
                    <IconCirclePlus
                      size={14}
                      className="text-muted-foreground"
                    />
                    <span>{t('assistants:addAssistant')}</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <AddEditAssistant
                open={createAssistantOpen}
                onOpenChange={setCreateAssistantOpen}
                editingKey={null}
                onSave={handleCreateAssistant}
              />
            </div>

            {context.provider?.provider === 'atomic-engine' && activeAssistant && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor={outputLimitId} className="min-w-0 text-sm font-medium">
                    {t('assistants:maxOutputTokens')}
                  </label>
                  <Input
                    id={outputLimitId}
                    aria-describedby={outputLimitId + '-hint'}
                    inputMode="numeric"
                    placeholder={t('common:auto')}
                    value={activeAssistant.atomic_engine_max_output_tokens ?? ''}
                    onChange={({ currentTarget: { value } }) => {
                      if (value && (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))) return
                      updateAssistant(
                        {
                          ...activeAssistant,
                          atomic_engine_max_output_tokens: value ? Number(value) : undefined,
                        },
                        { debounce: true }
                      )
                    }}
                    className="assistant-settings-field h-8 w-28 text-right tabular-nums"
                  />
                </div>
                <p id={outputLimitId + '-hint'} className="text-xs leading-normal text-muted-foreground">
                  {t('assistants:atomicOutputHint')}
                </p>
              </div>
            )}

            {/* System prompt of the active assistant; the next message sends it. */}
            <Section title={t('assistants:instructions')} defaultOpen={false}>
              <Textarea
                aria-label={t('assistants:instructions')}
                id="run-settings-system-prompt"
                value={activeAssistant?.instructions ?? ''}
                onChange={(event) => updateInstructions(event.target.value)}
                placeholder={t('assistants:enterInstructions')}
                disabled={!activeAssistant}
                className="assistant-settings-field max-h-48 min-h-20 resize-none border-secondary bg-secondary/30 px-2.5 py-1.5 text-xs md:text-xs"
              />
              <p className="text-xs leading-normal text-muted-foreground">
                {t('assistants:instructionsDateHint')}
              </p>
            </Section>
          </section>

          {/* Model: only local engines expose a context knob and load options. */}
          {spark && context.selectedModel && (
            <Section title={t('chat:runSettings.model')}>
              {modelScope}
              <SparkSettings
                key={context.selectedModel.id}
                model={context.selectedModel}
                profile={spark}
                disabled={chatActive || isGenerating}
              />
            </Section>
          )}
          {!spark &&
            (showContext || showDrafter) &&
            context.provider &&
            context.selectedModel && (
              <Section title={t('chat:runSettings.model')}>
                {modelScope}
                <div className="space-y-4">
                  {!inPopover && contextControls}
                  {showDrafter && (
                    <>
                      <DrafterPicker
                        inPopover={inPopover}
                        key={context.selectedModel.id}
                        model={context.selectedModel.id}
                      />
                      <LoraPicker
                        inPopover={inPopover}
                        key={'lora:' + context.selectedModel.id}
                        mode="chat"
                        model={context.selectedModel.id}
                        disabled={chatActive || isGenerating}
                      />
                    </>
                  )}
                  {hasAdvancedSettings && (
                    <div>
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm text-muted-foreground">
                            {t('chat:runSettings.advancedSettings')}
                          </div>
                          <p className="text-xs leading-normal text-muted-foreground/70">
                            {t('chat:runSettings.advancedSettingsHint')}
                          </p>
                        </div>
                        <Switch
                          aria-label={t('chat:runSettings.advancedSettings')}
                          aria-controls={advancedId}
                          checked={advancedOpen}
                          onCheckedChange={setAdvancedOpen}
                        />
                      </div>
                      <div id={advancedId} hidden={!advancedOpen}>
                        {advancedOpen && (
                          <ModelSettingsList
                            model={context.selectedModel}
                            provider={context.provider}
                            excludeKeys={INLINE_MODEL_SETTING_KEYS}
                            className="space-y-5 pt-4 text-sm"
                          />
                        )}
                      </div>
                    </div>
                  )}
                  {inPopover && contextControls}
                </div>
              </Section>
            )}

          {/* Sampling is a local-engine control. Cloud and subscription APIs
              own or ignore these values, so showing sliders there promised a
              request contract the provider never received. */}
          {exposesLocalSampling && (
            <Section
              title={t('assistants:paramCategory.sampling')}
              action={inPopover && resetSampling}
            >
              <ParametersSection
                parameters={activeAssistant?.parameters ?? {}}
                positiveRepeatPenalty={requiresPositiveRepeatPenalty(
                  context.provider?.provider ?? '',
                  context.selectedModel?.id ?? ''
                )}
                onChange={updateParam}
                paramKeys={RUN_SETTINGS_SAMPLING_KEYS}
                className={cn(
                  '[&>div:first-child>div:first-child]:hidden',
                  !activeAssistant && 'pointer-events-none opacity-50'
                )}
              />
            </Section>
          )}
        </div>
      </aside>
    </div>
  )
}
