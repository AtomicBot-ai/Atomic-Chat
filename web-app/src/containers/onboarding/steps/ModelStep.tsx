import { SetupChoices } from './SetupChoices'
import { useEffect, useRef, useState } from 'react'
import { EngineManager } from '@janhq/core'
import { Laptop, Sparkles } from '@/components/icons/lucide'
import { ArrowRight, Check } from '@/components/icons/setup'
import { toast } from 'sonner'

import { modelSourceLabel } from '@/components/ModelSourceBadge'
import { ConfirmWontFitDownload } from '@/containers/ConfirmWontFitDownload'
import { FamilyLogoMark } from '@/containers/ModelLogo'
import { fitLabelKey } from '@/containers/SetupScreenHelpers'
import { useConfirmWontFitDownload } from '@/hooks/useConfirmWontFitDownload'
import { useServiceHub } from '@/hooks/useServiceHub'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { useHardwareModels } from '../useHardwareModels'
import {
  hardwareModelInfo,
  snapshotWeightUrl,
  type HardwareRecommendationRequest,
  type HardwareModel,
} from '@/lib/onboarding/hardware-models'
import { startOnboardingDownload } from '@/lib/onboarding/start-download'
import { resolvePrismFile } from '@/lib/onboarding/engines'
import { cancelDownload } from '@/lib/downloadCancellation'
import { extractModelErrorMessage } from '@/lib/modelErrorMessage'
import { isAtomicEngineFile } from '@/lib/hub-model-engines'
import { estimatedMemoryGb } from '@/lib/model-card'
import { HUGGINGFACE_LOGO_SRC, modelFamilyLogoSrc } from '@/lib/model-logo'
import {
  buildRecommendedImpressions,
  captureRecommendedModelsShown,
  captureSetupLocalModelRun,
  captureSetupScreenShown,
} from '@/lib/onboarding-telemetry'
import {
  importCandidatesInBackground,
  providerForCandidate,
} from '@/lib/onboarding/downloads'
import { useModelProvider } from '@/hooks/useModelProvider'
import { cn, formatBytes, getProviderTitle } from '@/lib/utils'
import { useOnboardingStore } from '@/stores/onboarding-store'

import { useModelOptions, type ModelOption } from '../useModelOptions'
import { DeviceModels } from '../DeviceModels'
import { SimpleCards } from '../SimpleCards'
import { flashNextProfiles } from '@/lib/onboarding/flash-next'
import {
  localCopy,
  simpleRecommendations,
} from '@/lib/onboarding/recommendation-cards'
import type { StepProps } from './types'

/** Paths already handed to an engine this session, so none goes twice. */
const importedPaths = new Set<string>()

function weightOf(
  option: ModelOption
): HardwareRecommendationRequest['weights'][number] | undefined {
  if (option.kind === 'download' && option.isMlx) {
    const files = option.catalog.safetensors_files?.map((f) => f.path)
    if (files?.[0])
      return {
        url: files[0],
        revision: option.catalog.revision,
        mlxWeights: files,
      }
    return
  }
  if (option.kind === 'download' && option.variant)
    return {
      url: option.variant.path,
      revision: option.catalog.revision,
      projector: option.mmprojPath,
    }
  if (option.provider !== 'llamacpp-upstream' && option.provider !== 'llamacpp')
    return
  const path =
    option.kind === 'library'
      ? option.path
      : option.kind === 'scan'
        ? option.candidate.path
        : undefined
  const url = snapshotWeightUrl(path)
  if (!url) return
  const projector =
    option.kind === 'scan' ? option.candidate.mmprojPath : undefined
  return {
    url,
    projector: projector && (snapshotWeightUrl(projector) ?? projector),
  }
}

function OptionIcon({ option }: { option: ModelOption }) {
  const src =
    option.iconSrc ??
    (option.kind === 'download' && option.source === 'huggingface'
      ? HUGGINGFACE_LOGO_SRC
      : null)
  // The logo may be an image or a CSS mask. Keep the existing fallback
  // visible until the asset loads, including offline or failed requests.
  const [loaded, setLoaded] = useState<string>()
  useEffect(() => {
    if (!src) return
    const image = new Image()
    image.onload = () => setLoaded(src)
    image.src = src
    return () => {
      image.onload = null
    }
  }, [src])
  if (src && loaded === src)
    return <FamilyLogoMark src={src} className="ob-model-logo" />
  return option.kind === 'download' ? (
    <Sparkles size={20} aria-hidden="true" />
  ) : (
    <Laptop size={20} aria-hidden="true" />
  )
}

/**
 * "Choose your first model": what is already on this machine first, then
 * up to three downloads curated for its tier, then Hugging
 * Face's most downloaded chat models — every row with a line on what it is
 * good for. The list scrolls under a bar that names the choice; Continue
 * starts the download — it carries on through the next steps — or takes the
 * model already here.
 */
export function ModelStep({
  next,
  onAdvanced,
}: Pick<StepProps, 'next'> & { onAdvanced?: () => void }) {
  const simple = !!onAdvanced
  const { t } = useTranslation()
  const serviceHub = useServiceHub()
  const [checking, setChecking] = useState(false)
  const choosing = useRef(false)
  const choice = useOnboardingStore((state) => state.choice)
  const savedKey = useOnboardingStore((state) => state.selectedModelKey)
  // Earlier QA builds offered FLM here. Their selection must not block the restored onboarding.
  const pickedKey =
    savedKey?.startsWith('fastflowlm:') ||
    savedKey?.startsWith('library:fastflowlm:')
      ? null
      : savedKey
  const options = useModelOptions({
    simple,
    keepRecommendation: pickedKey !== null || (!simple && choice !== null),
  })
  const { guardWontFit, confirmation } = useConfirmWontFitDownload()
  const providers = useModelProvider((state) => state.providers)
  const profiles = simple ? flashNextProfiles(options.profile) : undefined
  const { models: availableHardware, matchingWeights } = useHardwareModels(
    [
      ...options.onDevice,
      ...options.recommended,
      ...options.huggingFace,
    ].flatMap((o) => weightOf(o) ?? []),
    options.freeBytes ?? null,
    options.profile
      ? (options.profile.systemRamMib +
          (options.profile.memoryKind === 'vram'
            ? (options.profile.dedicatedVramMib ?? options.profile.vramMib)
            : 0)) *
          1024 ** 2
      : null,
    profiles
  )
  const hardwareOptions: Extract<ModelOption, { kind: 'hardware' }>[] =
    availableHardware.map(
      (entry): Extract<ModelOption, { kind: 'hardware' }> => {
        const { id, name, bytes } = hardwareModelInfo(entry)
        const installed = providers
          .find((p) => p.provider === entry.provider)
          ?.models.some((m) => m.id === id && !m.missing)
        return {
          kind: 'hardware',
          entry,
          key: `hardware:${entry.provider}:${id}`,
          title: name,
          provider: entry.provider,
          matchIds: [id],
          iconSrc:
            entry.provider === 'strata' && entry.simplePick
              ? modelFamilyLogoSrc(name)
              : null,
          installed: !!installed,
          detail: getProviderTitle(entry.provider),
          bytes,
        }
      }
    )
  const nativeLocal = hardwareOptions.filter((option) => option.installed)
  const nativePicks = options.profile?.sparkMemory
    ? []
    : hardwareOptions
        .filter((option) => !option.installed)
        .filter(
          (option, index, list) =>
            list.findIndex((other) => other.provider === option.provider) ===
              index || option.key === pickedKey
        )
  const local = [...nativeLocal, ...options.onDevice].filter(
    // MLX also registers the SNAC audio codec from the Hugging Face cache.
    (item) =>
      item.provider !== 'mlx' ||
      !item.matchIds.some((id) => /(?:^|\/)snac[-_]24khz$/i.test(id))
  )
  const cards = simpleRecommendations(
    options.recommended,
    options.editions ?? [],
    hardwareOptions.find(
      ({ entry }) =>
        entry.provider === 'strata' &&
        entry.simplePick &&
        profiles?.includes(entry.descriptor.variant_id)
    ),
    pickedKey
  )
  const simpleOptions = cards.strata
    ? [...cards.options, cards.strata]
    : cards.options
  const all = simple
    ? [...simpleOptions, ...local]
    : [
        ...nativeLocal,
        ...options.onDevice,
        ...nativePicks,
        ...options.recommended,
        ...options.huggingFace,
      ]
  const chosenKey = choice
    ? all.find(
        (option) =>
          option.provider === choice.provider &&
          option.matchIds.some((id) => choice.matchIds.includes(id))
      )?.key
    : undefined
  const picked = pickedKey
    ? all.find((option) => option.key === pickedKey)
    : simple
      ? all[0]
      : (all.find((option) => option.key === chosenKey) ?? all[0])
  const selected =
    simple && picked?.kind === 'download'
      ? (localCopy(picked, local) ?? picked)
      : picked
  const unavailableSelection = pickedKey !== null && !selected

  // Detected models land in the library whichever way the step is left.
  const detectedRef = useRef(options.detected)
  detectedRef.current = options.detected
  useEffect(
    () => () => {
      const rest = detectedRef.current
        .flatMap((option) => (option.kind === 'scan' ? [option.candidate] : []))
        .filter((candidate) => !importedPaths.has(candidate.path))
      rest.forEach((candidate) => importedPaths.add(candidate.path))
      importCandidatesInBackground(rest, {
        serviceHub,
        onProviders: useModelProvider.getState().setProviders,
      })
    },
    [serviceHub]
  )

  // `setup_screen_shown` once the list is settled and the tier final (the
  // probe answered, or its deadline passed), so it carries the tier the
  // machine really got and how long the probe took; a step left before that
  // reports what it had. Then an impression per row, as the old screen
  // reported them, so the funnel keeps its series.
  const shownRef = useRef(false)
  const impressionsRef = useRef(new Set<string>())
  const screenShownRef = useRef<(() => void) | null>(null)
  screenShownRef.current = () => {
    if (shownRef.current) return
    shownRef.current = true
    captureSetupScreenShown({
      recommendedCount: cards.recommended.length + Number(!!cards.strata),
      rendered: true,
      hardwareTier: options.tier,
      hardwareTierResolved: options.tierReady,
      hardwareTierResolvedMs: options.tierResolvedMs,
      memoryKind: options.profile?.memoryKind ?? null,
      memoryBudgetMib: options.profile?.budgetMib ?? null,
      primaryModelId: cards.recommended[0]?.taskId ?? null,
      detectedLocalModelsCount: options.detected.length,
      detectedSources: [
        ...new Set(
          options.detected.flatMap((option) =>
            option.kind === 'scan' ? [option.candidate.source] : []
          )
        ),
      ],
    })
  }
  const listSettledRef = useRef(false)
  useEffect(
    () => () => {
      if (listSettledRef.current) screenShownRef.current?.()
    },
    []
  )
  useEffect(() => {
    if (!options.ready) return
    if (!shownRef.current) {
      if (options.recommended.length === 0 && options.catalogLoading) return
      listSettledRef.current = true
      if (options.tierFinal) screenShownRef.current?.()
    }
    const fresh = buildRecommendedImpressions({
      pending: [
        ...cards.recommended.map((option) => ({
          startId: option.taskId,
          model: option.catalog,
        })),
        ...(cards.strata ? [{ startId: cards.strata.matchIds[0] }] : []),
      ],
      installed: options.library.flatMap((option) =>
        option.kind === 'library'
          ? [{ startId: option.modelId, provider: option.provider }]
          : []
      ),
      detected: options.detected.flatMap((option) =>
        option.kind === 'scan'
          ? [{ id: option.candidate.id, format: option.candidate.format }]
          : []
      ),
    }).filter((item) => {
      const key = `${item.section}:${item.modelId}:${item.position}`
      if (impressionsRef.current.has(key)) return false
      impressionsRef.current.add(key)
      return true
    })
    if (fresh.length > 0) captureRecommendedModelsShown(fresh)
  }, [options, cards.recommended, cards.strata])

  const takeLocal = (
    option: Extract<ModelOption, { kind: 'scan' | 'library' }>
  ) => {
    if (option.kind === 'scan') {
      const { candidate } = option
      const engine = EngineManager.instance().get(
        providerForCandidate(candidate)
      )
      if (!engine) {
        toast.error(t('setup:localStep.importFailed'))
        return false
      }
      importedPaths.add(candidate.path)
      void engine
        .import(candidate.id, {
          modelPath: candidate.path,
          mmprojPath: candidate.mmprojPath,
          source: candidate.source,
        })
        .catch((error: unknown) => {
          console.error('[onboarding] import failed', error)
          toast.error(t('setup:localStep.importFailed'))
          useOnboardingStore.getState().choose(null)
        })
      captureSetupLocalModelRun({
        trigger: 'manual',
        scanSource: candidate.source,
        format: candidate.format,
        sizeBytes: candidate.sizeBytes ?? null,
        detectedCount: options.detected.length,
      })
    } else {
      captureSetupLocalModelRun({
        trigger: 'installed_recommended',
        providerId: option.provider,
      })
    }
    return true
  }

  const proceed = async () => {
    if (unavailableSelection) return
    if (!selected) {
      next('no_model')
      return
    }
    const store = useOnboardingStore.getState()
    const alreadyChosen =
      store.choice &&
      (store.choice.provider === selected.provider ||
        (selected.kind === 'download' &&
          store.choice.modelId === selected.taskId)) &&
      store.choice.matchIds.some((id) => selected.matchIds.includes(id))
    if (!simple && alreadyChosen) {
      next('continue')
      return
    }
    if (selected.kind === 'hardware') {
      const previous = store.jobs.find((job) => job.kind === 'chat')
      if (previous) {
        if (previous.phase !== 'done')
          cancelDownload(
            { id: previous.taskId, name: previous.taskId },
            serviceHub
          )
        store.dequeue(previous.key)
      }
      store.choose({
        source: selected.installed ? 'library' : 'download',
        provider: selected.provider,
        modelId: selected.matchIds[0]!,
        title: selected.title,
        matchIds: selected.matchIds,
        hardwareModels: [selected.entry],
      })
      next('use_model')
      return
    }
    const weight = weightOf(selected)
    const pending =
      !simple &&
      !options.profile?.sparkMemory &&
      weight &&
      (selected.provider === 'llamacpp-upstream' ||
        selected.provider === 'llamacpp' ||
        selected.provider === 'mlx' ||
        selected.provider === 'atomic-prism')
        ? matchingWeights(
            weight.url,
            weight.revision,
            weight.projector,
            weight.mlxWeights
          )
        : null
    let matching: HardwareModel[] = []
    if (pending) {
      if (choosing.current) return
      choosing.current = true
      setChecking(true)
      try {
        matching = await pending
      } finally {
        choosing.current = false
        setChecking(false)
      }
      const current = useOnboardingStore.getState()
      if (
        current.step !== store.step ||
        current.selectedModelKey !== store.selectedModelKey
      )
        return
    }
    if (selected.kind === 'download') {
      let target: { provider: string; prismBuild?: string | null } = {
        provider: selected.provider,
      }
      if (selected.provider === 'atomic-prism' && selected.variant) {
        if (choosing.current) return
        choosing.current = true
        setChecking(true)
        try {
          target = await resolvePrismFile(
            serviceHub.modelSetup(),
            selected.variant.path
          )
        } catch (error) {
          if (!matching.length) {
            toast.error(extractModelErrorMessage(error))
            return
          }
          target = { provider: 'atomic-prism', prismBuild: null }
        } finally {
          choosing.current = false
          setChecking(false)
        }
        // The user may have skipped this step while the core checked the file.
        const current = useOnboardingStore.getState()
        if (
          current.step !== 'model' ||
          current.selectedModelKey !== store.selectedModelKey
        )
          return
      }
      guardWontFit(
        {
          level: selected.fit,
          name: selected.title,
          reason: selected.fit ? t(fitLabelKey(selected.fit)) : null,
        },
        () => {
          const download = { ...selected, provider: target.provider }
          if (!simple && !matching.length)
            startOnboardingDownload(download, serviceHub)
          useOnboardingStore.getState().choose({
            source: 'download',
            ...((simple || matching.length) && {
              hardwareModels: matching,
              ...(target.prismBuild !== null && { pendingDownload: download }),
            }),
            ...(!options.profile?.sparkMemory &&
              selected.variant &&
              isAtomicEngineFile(selected.catalog, selected.variant.path) && {
                atomicEngineFile: true,
              }),
            ...target,
            modelId: selected.taskId,
            title: selected.title,
            matchIds: selected.matchIds,
          })
          next('download')
        }
      )
      return
    }
    if (!takeLocal(selected)) return
    store.choose({
      source: selected.kind === 'scan' ? 'scan' : 'library',
      ...(matching.length > 0 && { hardwareModels: matching }),
      provider: selected.provider,
      modelId:
        selected.kind === 'scan' ? selected.candidate.id : selected.modelId,
      title: selected.title,
      matchIds: selected.matchIds,
    })
    next('use_model')
  }

  const row = (option: ModelOption, tabStop: boolean) => {
    const checked = option.key === picked?.key
    const meta =
      option.kind === 'hardware' ? (
        <small className="ob-model-meta">
          {option.installed
            ? t('onboarding:model.downloaded')
            : option.bytes
              ? t('onboarding:model.size', { size: formatBytes(option.bytes) })
              : null}
        </small>
      ) : option.kind === 'download' ? (
        option.sizeLabel && (
          <small
            className={cn(
              'ob-model-meta',
              option.fit === 'no' && 'ob-warn-text'
            )}
          >
            {[
              t('onboarding:model.size', { size: option.sizeLabel }),
              estimatedMemoryGb(option.residentBytes ?? option.sizeBytes) !=
                null &&
                t('onboarding:model.aboutMemory', {
                  size: estimatedMemoryGb(
                    option.residentBytes ?? option.sizeBytes
                  ),
                }),
              option.usesSystemRam && t('onboarding:model.cpuOffload'),
              option.fit === 'no' && t(fitLabelKey(option.fit)),
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
        )
      ) : (
        <small className="ob-model-meta">
          <Check size={12} aria-hidden="true" />
          {option.kind === 'scan'
            ? t('onboarding:model.foundIn', {
                source:
                  modelSourceLabel(option.candidate.source) ??
                  option.candidate.source,
              })
            : `${t('onboarding:model.downloaded')} · ${getProviderTitle(option.provider)}`}
        </small>
      )
    return (
      <button
        key={option.key}
        type="button"
        role="radio"
        tabIndex={tabStop ? 0 : -1}
        aria-checked={checked}
        className="ob-model"
        onClick={() => {
          useOnboardingStore.getState().selectModelOption(option.key)
        }}
      >
        <span className="ob-model-icon">
          <OptionIcon option={option} />
        </span>
        <span className="ob-model-text">
          <strong>
            {option.title}
            {option.kind === 'download' && option.source === 'huggingface' && (
              <img
                className="ob-hf-mark"
                src={HUGGINGFACE_LOGO_SRC}
                alt={t('onboarding:model.huggingFace')}
              />
            )}
          </strong>
          <small className="ob-model-tagline">{option.detail}</small>
          {meta}
        </span>
        <i className="ob-radio" aria-hidden="true" />
      </button>
    )
  }

  const section = (id: string, title: React.ReactNode, rows: ModelOption[]) => (
    <section aria-labelledby={id}>
      <h2 className="ob-model-section-title" id={id}>
        {title}
      </h2>
      <SetupChoices role="radiogroup" aria-labelledby={id}>
        {rows.map((option, index) => row(option, option.key === picked?.key ||
          (index === 0 && !rows.some(item => item.key === picked?.key))))}
      </SetupChoices>
    </section>
  )

  const vramMib =
    options.profile?.memoryKind === 'vram'
      ? (options.profile.dedicatedVramMib ?? options.profile.vramMib)
      : 0
  const deviceLine = [
    vramMib > 0 &&
      t('onboarding:model.vram', { size: Number((vramMib / 1024).toFixed(1)) }),
    options.device.memoryGb != null &&
      t('onboarding:model.memory', { size: options.device.memoryGb }),
    options.device.freeGb != null &&
      t('onboarding:model.freeStorage', { size: options.device.freeGb }),
  ]
    .filter(Boolean)
    .join(' · ')

  if (onAdvanced) {
    const downloadSize =
      selected?.kind === 'download'
        ? selected.sizeLabel
        : selected?.kind === 'hardware' && !selected.installed
          ? formatBytes(selected.bytes ?? 0)
          : undefined
    return (
      <>
        <h1 tabIndex={-1}>{t('onboarding:model.title')}</h1>
        <p className="ob-lead">
          {[t('onboarding:model.recommended'), deviceLine]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {!options.ready ? (
          <p role="status">{t('common:loading')}</p>
        ) : (
          <>
            {options.recommended.length > 0 ? (
              <SimpleCards
                recommendations={cards.options}
                strata={cards.strata}
                local={local}
                selected={picked}
                icon={(option) => <OptionIcon option={option} />}
              />
            ) : (
              <p role="status">
                {t(
                  options.catalogLoading
                    ? 'common:loading'
                    : 'onboarding:model.noRecommendations'
                )}
              </p>
            )}
            <DeviceModels
              models={local}
              picked={picked}
              icon={(option) => <OptionIcon option={option} />}
            />
            {unavailableSelection && (
              <p role="alert">{t('hub:fastflowlm.selectionUnavailable')}</p>
            )}
            {selected && (
              <button
                type="button"
                className="ob-primary ob-start"
                disabled={checking}
                onClick={proceed}
              >
                {selected.kind === 'download' || downloadSize
                  ? [t('hub:download'), downloadSize]
                      .filter(Boolean)
                      .join(' · ')
                  : t('hub:useModel')}
              </button>
            )}
          </>
        )}
        <button
          type="button"
          className="ob-text ob-advanced-link"
          disabled={checking}
          onClick={onAdvanced}
        >
          {t('onboarding:advancedSetup')}
        </button>
        <ConfirmWontFitDownload {...confirmation} />
      </>
    )
  }

  const continueLabel = !selected
    ? t('onboarding:model.continueWithout')
    : selected.kind === 'download'
      ? t('onboarding:continue')
      : t('onboarding:model.use', { name: selected.title })

  return (
    <>
      <h1 tabIndex={-1}>{t('onboarding:model.title')}</h1>
      {(options.device.name || deviceLine) && (
        <div className="ob-device">
          <Laptop size={20} aria-hidden="true" />
          <div>
            {options.device.name && <strong>{options.device.name}</strong>}
            {deviceLine && <span>{deviceLine}</span>}
          </div>
        </div>
      )}
      {!options.ready ? (
        <div className="ob-status" role="status">
          {t('common:loading')}
        </div>
      ) : (
        <>
          <div
            className="ob-model-catalog"
            role="region"
            aria-label={t('onboarding:model.choose')}
            tabIndex={0}
          >
            {(nativeLocal.length > 0 || options.onDevice.length > 0) &&
              section('ob-on-device', t('onboarding:model.onDevice'), [
                ...nativeLocal,
                ...options.onDevice,
              ])}
            {nativePicks.length > 0 &&
              section(
                'ob-hardware-models',
                t('onboarding:model.hardwareModels'),
                nativePicks
              )}
            {options.recommended.length > 0 ? (
              section(
                'ob-recommended',
                t('onboarding:model.recommended'),
                options.recommended
              )
            ) : (
              <section aria-labelledby="ob-recommended">
                <h2 className="ob-model-section-title" id="ob-recommended">
                  {t('onboarding:model.recommended')}
                </h2>
                <p className="ob-note">
                  {options.catalogLoading
                    ? t('common:loading')
                    : t('onboarding:model.noRecommendations')}
                </p>
              </section>
            )}
            {options.huggingFace.length > 0 &&
              section(
                'ob-hugging-face',
                <>
                  <img src={HUGGINGFACE_LOGO_SRC} alt="" />
                  {t('onboarding:model.huggingFace')}
                </>,
                options.huggingFace
              )}
          </div>
          {unavailableSelection && (
            <p role="alert" className="ob-note">
              {t('hub:fastflowlm.selectionUnavailable')}
            </p>
          )}
          <div className="ob-model-actionbar">
            <div>
              {selected && (
                <>
                  <strong>{selected.title}</strong>
                  <small>
                    {selected.kind === 'hardware' && !selected.installed
                      ? getProviderTitle(selected.provider)
                      : selected.kind !== 'download'
                        ? t('onboarding:model.readyHere')
                        : selected.sizeLabel &&
                          t('onboarding:model.size', {
                            size: selected.sizeLabel,
                          })}
                  </small>
                </>
              )}
            </div>
            <button
              type="button"
              className="ob-primary"
              disabled={unavailableSelection || checking}
              onClick={proceed}
            >
              <span className="truncate">{continueLabel}</span>
              <ArrowRight size={17} aria-hidden="true" />
            </button>
          </div>
        </>
      )}
      <ConfirmWontFitDownload {...confirmation} />
    </>
  )
}
