import { SetupChoices } from './SetupChoices'
import { useEffect, useRef, useState } from 'react'
import { ExtensionManager } from '@/lib/extension'
import type { OptimalBackendCacheRecord } from '@/hooks/useBackendUpdater'
import { ArrowLeft, ArrowRight, Cpu } from '@/components/icons/setup'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { getServiceHub } from '@/hooks/useServiceHub'
import {
  activateOnboardingEngine,
  installOnboardingEngine,
} from '@/lib/onboarding/install-engine'
import { FastFlowLmPreparation } from '@/containers/fastflowlm/FastFlowLmPreparation'
import {
  hardwareChoiceAvailable,
  type HardwareModel,
} from '@/lib/onboarding/hardware-models'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { cancelDownload } from '@/lib/downloadCancellation'
import { hardwareTaskId } from '@/lib/onboarding/install-hardware-model'
import { useMlxEngineInstallStore } from '@/services/engine-builds/mlx'
import { useHardware } from '@/hooks/useHardware'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { fitsBundledEngine, onboardingEngines } from '@/lib/onboarding/engines'
import {
  LOCAL_LLAMACPP_EXTENSION_NAME,
  LOCAL_LLAMACPP_PROVIDER,
  getProviderTitle,
} from '@/lib/utils'
import { checkAtomicEngineModel } from '@/lib/hub-model-engines'
import { matchesAtomicQuant } from '@/lib/atomic-engine-model-id'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'
import { useOnboardingStore } from '@/stores/onboarding-store'

type GpuBuild = { recommendedBackend: string; recommendedCategory: string }
type GpuProbe = {
  refreshOptimalBackendCache?: () => Promise<OptimalBackendCacheRecord | null>
}

export function EngineStep({
  finish,
  back,
}: {
  finish: (provider: string, action: string) => void
  back: () => void
}) {
  const { t } = useTranslation()
  const choice = useOnboardingStore((state) => state.choice)
  const providers = useModelProvider((state) => state.providers)
  const setup = useOnboardingStore((state) => state.engineSetup)
  const installing = setup?.status === 'running'
  const mlxProgress = useMlxEngineInstallStore((state) => state.progress)
  const [bytes, setBytes] = useState<typeof mlxProgress>(null)
  const arch = useHardware((state) => state.hardwareData.cpu.arch)
  const engines = useEngineVersionsStore((state) => state.engines)
  const [gpu, setGpu] = useState<GpuBuild | null>(null)
  const picked = useOnboardingStore((state) => state.selectedEngine)
  const loading = useEngineVersionsStore((state) => state.loading)
  const [warning, setWarning] = useState(false)
  const handedOff = useRef(false)
  const compatible = fitsBundledEngine(choice)

  useEffect(() => {
    void useEngineVersionsStore.getState().refresh()
    if (!compatible || !(IS_WINDOWS || IS_LINUX)) return
    let current = true
    const extension = ExtensionManager.getInstance().getByName(
      LOCAL_LLAMACPP_EXTENSION_NAME
    ) as GpuProbe | undefined
    void extension
      ?.refreshOptimalBackendCache?.()
      .then((record) => {
        if (
          current &&
          record?.detectionKind === 'gpu' &&
          record.recommendedBackend &&
          record.recommendedBackend !== record.currentBackend
        )
          setGpu({
            recommendedCategory:
              record.recommendedCategory ??
              record.idealBackendId ??
              record.recommendedBackend,
            recommendedBackend: record.recommendedBackend,
          })
      })
      .catch(() => {
        /* Hardware detection is optional for the bundled build. */
      })
    return () => {
      current = false
    }
  }, [compatible])

  const atomicBuild = engines['atomic-engine']?.active
  const atomicBuildKey = atomicBuild && JSON.stringify(atomicBuild)
  const [verified, setVerified] = useState<{
    choice: typeof choice
    build: string
  } | null>(null)
  useEffect(() => {
    if (!choice || !compatible || !atomicBuildKey) return
    let current = true
    void checkAtomicEngineModel(choice.modelId)
      .then(({ quants }) => {
        if (current && matchesAtomicQuant(quants, choice.matchIds))
          setVerified({ choice, build: atomicBuildKey })
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [choice, compatible, atomicBuildKey])

  const [checked, setChecked] = useState<{
    choice: typeof choice
    models: HardwareModel[]
  } | null>(null)
  useEffect(() => {
    if (!choice?.hardwareModels?.length) return
    let current = true
    void Promise.all(
      choice.hardwareModels.map(async (entry) => {
        const shown = providers.some(
          (p) => p.provider === entry.provider && p.active !== false
        )
        if (!shown) return null
        const ok = await hardwareChoiceAvailable(
          entry,
          choice.source === 'library' && choice.provider === entry.provider
        ).catch(() => false)
        return ok ? entry : null
      })
    ).then((results) => {
      if (current)
        setChecked({
          choice,
          models: results.filter((m): m is HardwareModel => !!m),
        })
    })
    return () => {
      current = false
    }
  }, [choice, providers])
  const checkingNative =
    !!choice?.hardwareModels?.length && checked?.choice !== choice
  const nativeRows = checked?.choice === choice ? checked.models : []
  const rows = onboardingEngines({
    choice,
    hardwareModels: nativeRows,
    engines,
    gpu,
    providers: providers.map((p) => p.provider),
    atomicSupported:
      !!verified &&
      verified.choice === choice &&
      verified.build === atomicBuildKey,
    appleSilicon:
      IS_MACOS && (arch === 'arm64' || arch === 'aarch64' || IS_ARM64),
  })
  const selected =
    setup?.option ?? rows.find((row) => row.description === picked) ?? rows[0]
  const transferId = selected?.hardwareModel
    ? hardwareTaskId(selected.hardwareModel)
    : null
  const transfer = useDownloadStore((state) =>
    transferId ? state.downloads[transferId] : undefined
  )
  const enterChat = (id: string, action: string) => {
    useOnboardingStore.setState({ engineSetup: null })
    activateOnboardingEngine(id)
    finish(id, action)
  }
  const skip = () =>
    enterChat(
      LOCAL_LLAMACPP_PROVIDER,
      compatible ? 'use_bundled' : 'confirm_incompatible'
    )
  const action = selected?.hardwareModel
    ? 'use_' + selected.id
    : 'install_' + selected?.description
  const apply = async () => {
    if (!selected || installing) return
    if (!selected.install && !selected.hardwareModel) {
      enterChat(selected.id, 'use_' + selected.id)
      return
    }
    setBytes(null)
    const ready = await installOnboardingEngine(selected, t, setBytes)
    if (ready && !handedOff.current) finish(selected.id, action)
  }
  const progress = selected?.id === 'mlx' ? mlxProgress : bytes
  const percent = progress?.total
    ? Math.min(100, Math.floor((100 * progress.transferred) / progress.total))
    : null
  const shownRows =
    installing && !rows.some((row) => row.description === selected.description)
      ? [selected, ...rows]
      : rows

  return (
    <>
      <h1 tabIndex={-1}>{t('onboarding:engine.title')}</h1>
      <p className="ob-lead">
        {choice
          ? t('onboarding:engine.forModel', { model: choice.title })
          : t('onboarding:engine.forDevice')}
      </p>
      <div className="ob-model-catalog">
        <SetupChoices
          role="group"
          aria-label={t('onboarding:engine.title')}
        >
          {shownRows.map((row, index) => (
            <button
              key={row.description}
              type="button"
              className="ob-model"
              aria-pressed={selected?.description === row.description}
              tabIndex={(selected ? selected.description === row.description : index === 0) ? 0 : -1}
              disabled={installing}
              onClick={() => {
                useOnboardingStore.setState({ selectedEngine: row.description })
                useOnboardingStore.setState({ engineSetup: null })
              }}
            >
              <span className="ob-model-icon">
                <Cpu size={20} aria-hidden />
              </span>
              <span className="ob-model-text">
                <strong>
                  {getProviderTitle(row.id)}
                  {row.hardwareModel &&
                    row.id !== 'strata' &&
                    row.id !== 'splash' &&
                    ' · NPU'}
                  {row.hardware && ` · ${row.hardware}`}
                </strong>
                <small className="ob-model-tagline">
                  {t(`onboarding:engine.${row.description}`)}
                </small>
                <small className="ob-model-meta">
                  {installing && row.description === selected.description
                    ? [
                        t('onboarding:engine.installing'),
                        percent !== null && percent + '%',
                      ]
                        .filter(Boolean)
                        .join(' ')
                    : t(
                        row.hardwareModel && choice?.source !== 'library'
                          ? 'onboarding:engine.prepareModel'
                          : row.install
                            ? 'onboarding:engine.needsInstall'
                            : 'onboarding:model.readyHere'
                      )}
                </small>
                {installing && row.description === selected.description && (
                  <span
                    className="ob-engine-progress"
                    data-slot="progress"
                    role="progressbar"
                    aria-label={getProviderTitle(selected.id)}
                    aria-valuenow={percent ?? undefined}
                  >
                    <span
                      className="ob-progress-fill"
                      data-slot="progress-indicator"
                      style={
                        percent === null
                          ? undefined
                          : { transform: `translateX(-${100 - percent}%)` }
                      }
                    />
                  </span>
                )}
              </span>
              <i className="ob-radio" aria-hidden />
            </button>
          ))}
        </SetupChoices>
        {!shownRows.length && (
          <p role="status" className="ob-note">
            {t(
              loading || checkingNative
                ? 'common:loading'
                : 'onboarding:engine.noBuild'
            )}
          </p>
        )}
        {setup?.status === 'environment' && selected?.id === 'fastflowlm' && (
          <FastFlowLmPreparation />
        )}
        {installing && transfer && transferId && (
          <div className="ob-note" role="status">
            {Math.round(transfer.progress * 100)}%{' '}
            <button
              type="button"
              className="ob-text"
              onClick={() =>
                cancelDownload(
                  { id: transferId, name: choice?.title ?? transferId },
                  getServiceHub()
                )
              }
            >
              {t('common:cancelDownload')}
            </button>
          </div>
        )}
        {setup?.status === 'failed' && (
          <p role="alert" className="ob-note">
            {setup.error || t('onboarding:engine.installFailed')}
          </p>
        )}
      </div>
      {installing ? (
        <footer className="ob-engine-actions">
          <div className="ob-engine-background">
            <strong>{t('onboarding:engine.noWait')}</strong>
            <span>{t('onboarding:engine.background')}</span>
          </div>
          <button
            type="button"
            className="ob-primary"
            onClick={() => {
              if (handedOff.current) return
              handedOff.current = true
              finish(selected.id, action)
            }}
          >
            {t('onboarding:engine.openApp')}
            <ArrowRight size={16} aria-hidden />
          </button>
        </footer>
      ) : (
        <footer className="ob-engine-actions">
          <button
            type="button"
            className="ob-text"
            onClick={() => {
              useOnboardingStore.setState({ engineSetup: null })
              back()
            }}
          >
            <ArrowLeft size={15} aria-hidden />
            {t('onboarding:back')}
          </button>
          <div>
            {selected?.description !== 'bundled' && (
              <button
                type="button"
                className={selected ? 'ob-secondary' : 'ob-primary'}
                data-testid="onboarding-use-bundled"
                onClick={() => (compatible ? skip() : setWarning(true))}
              >
                {t('onboarding:engine.keepBundled')}
              </button>
            )}
            {selected && (
              <button
                type="button"
                className="ob-primary"
                data-testid={
                  selected.description === 'bundled'
                    ? 'onboarding-use-bundled'
                    : undefined
                }
                disabled={checkingNative && !picked}
                onClick={() =>
                  selected.description === 'bundled' ? skip() : void apply()
                }
              >
                {t(
                  selected.hardwareModel && choice?.source !== 'library'
                    ? 'onboarding:engine.prepareModel'
                    : selected.install
                      ? 'onboarding:engine.install'
                      : 'onboarding:engine.openChat'
                )}
                <ArrowRight size={16} aria-hidden />
              </button>
            )}
          </div>
        </footer>
      )}
      <Dialog open={warning} onOpenChange={setWarning}>
        <DialogContent>
          <DialogTitle>{t('onboarding:engine.warningTitle')}</DialogTitle>
          <DialogDescription>
            {t(
              choice?.hardwareModels?.length && !compatible
                ? 'onboarding:engine.hardwareWarning'
                : 'onboarding:engine.warning',
              { model: choice?.title }
            )}
          </DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={() => setWarning(false)}>
              {t('onboarding:engine.stay')}
            </Button>
            <Button onClick={skip}>{t('onboarding:engine.openAnyway')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
