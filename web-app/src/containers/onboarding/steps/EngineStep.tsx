import { useEffect, useRef, useState } from 'react'
import { ExtensionManager } from '@/lib/extension'
import type { OptimalBackendCacheRecord } from '@/hooks/useBackendUpdater'
import { ArrowLeft, ArrowRight, Cpu } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { getServiceHub } from '@/hooks/useServiceHub'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { FastFlowLmPreparation } from '@/containers/fastflowlm/FastFlowLmPreparation'
import {
  hardwareChoiceAvailable,
  hardwareModelInfo,
  type HardwareModel,
} from '@/lib/onboarding/hardware-models'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { cancelDownload } from '@/lib/downloadCancellation'
import {
  prepareHardwareModel,
  hardwareTaskId,
} from '@/lib/onboarding/install-hardware-model'
import { startOnboardingDownload } from '@/lib/onboarding/start-download'
import { useHardware } from '@/hooks/useHardware'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useTranslation } from '@/i18n/react-i18next-compat'
import { extractModelErrorMessage } from '@/lib/modelErrorMessage'
import { fitsBundledEngine, onboardingEngines } from '@/lib/onboarding/engines'
import {
  LOCAL_LLAMACPP_EXTENSION_NAME,
  LOCAL_LLAMACPP_PROVIDER,
  getProviderTitle,
} from '@/lib/utils'
import { checkAtomicEngineModel } from '@/lib/hub-model-engines'
import {
  engineBuildTaskId,
  installEngineBuildWithProgress,
} from '@/services/engine-builds/install'
import { installMlxEngine } from '@/services/engine-builds/mlx'
import { switchBackendThroughCore } from '@/services/engines/update'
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
  const [prepareNpu, setPrepareNpu] = useState(false)
  const arch = useHardware((state) => state.hardwareData.cpu.arch)
  const engines = useEngineVersionsStore((state) => state.engines)
  const [gpu, setGpu] = useState<GpuBuild | null>(null)
  const picked = useOnboardingStore((state) => state.selectedEngine)
  const loading = useEngineVersionsStore((state) => state.loading)
  const [installing, setInstalling] = useState(false)
  const [warning, setWarning] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)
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
        if (current && quants.some((q) => choice.matchIds.includes(q)))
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
  const selected = rows.find((row) => row.description === picked) ?? rows[0]
  const transferId = selected?.hardwareModel
    ? hardwareTaskId(selected.hardwareModel)
    : null
  const transfer = useDownloadStore((state) =>
    transferId ? state.downloads[transferId] : undefined
  )
  const enterChat = (id: string, action: string) => {
    const models = useModelProvider.getState()
    if (models.providers.find((p) => p.provider === id)?.active === false) {
      models.updateProvider(id, { active: true })
    }
    if (choice?.pendingDownload) {
      startOnboardingDownload(choice.pendingDownload, getServiceHub())
      useOnboardingStore.setState({
        choice: { ...choice, pendingDownload: undefined },
      })
    }
    finish(id, action)
  }
  const skip = () =>
    enterChat(
      LOCAL_LLAMACPP_PROVIDER,
      compatible ? 'use_bundled' : 'confirm_incompatible'
    )
  const apply = async () => {
    if (!selected || busy.current) return
    setError('')
    if (!selected.install && !selected.hardwareModel) {
      enterChat(selected.id, 'use_' + selected.id)
      return
    }
    busy.current = true
    setInstalling(true)
    try {
      if (selected.hardwareModel) {
        const entry = selected.hardwareModel
        const result = await prepareHardwareModel(
          entry,
          getServiceHub(),
          useGeneralSetting.getState().huggingfaceToken
        )
        if (result === 'environment-not-ready') {
          setPrepareNpu(true)
          return
        }
        const info = hardwareModelInfo(entry)
        const id = typeof result === 'object' ? result.modelId : info.id
        useOnboardingStore.getState().choose({
          source: 'library',
          modelId: id,
          title: info.name,
          matchIds: [id],
          provider: entry.provider,
        })
        finish(entry.provider, 'use_' + entry.provider)
        return
      }
      const build = selected.install
      if (!build) return
      if (selected.id === 'mlx') await installMlxEngine()
      else if (selected.id === 'atomic-engine' && choice) {
        await installEngineBuildWithProgress('atomic-engine', {
          taskId: engineBuildTaskId('atomic-engine', build.split('/')[0]!),
        })
        const { quants } = await checkAtomicEngineModel(choice.modelId)
        if (!quants.some((q) => choice.matchIds.includes(q)))
          throw new Error(t('hub:atomicEngine.quantUnsupported'))
      } else {
        const result = await switchBackendThroughCore(selected.id, build)
        if (!result.active || result.active.variant !== build.split('/')[1])
          throw new Error(t('onboarding:engine.installFailed'))
      }
      enterChat(selected.id, 'install_' + selected.description)
    } catch (failure) {
      setError(extractModelErrorMessage(failure))
    } finally {
      busy.current = false
      setInstalling(false)
    }
  }

  return (
    <>
      <h1 tabIndex={-1}>{t('onboarding:engine.title')}</h1>
      <p className="ob-lead">
        {choice
          ? t('onboarding:engine.forModel', { model: choice.title })
          : t('onboarding:engine.forDevice')}
      </p>
      <div className="ob-model-catalog">
        <div
          className="ob-model-list"
          role="group"
          aria-label={t('onboarding:engine.title')}
        >
          {rows.map((row) => (
            <button
              key={row.description}
              type="button"
              className="ob-model"
              aria-pressed={selected === row}
              disabled={installing}
              onClick={() => {
                useOnboardingStore.setState({ selectedEngine: row.description })
                setError('')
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
                  {t(
                    row.hardwareModel && choice?.source !== 'library'
                      ? 'onboarding:engine.prepareModel'
                      : row.install
                        ? 'onboarding:engine.needsInstall'
                        : 'onboarding:model.readyHere'
                  )}
                </small>
              </span>
              <i className="ob-radio" aria-hidden />
            </button>
          ))}
        </div>
        {!rows.length && (
          <p role="status" className="ob-note">
            {t(
              loading || checkingNative
                ? 'common:loading'
                : 'onboarding:engine.noBuild'
            )}
          </p>
        )}
        {prepareNpu && selected?.id === 'fastflowlm' && (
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
        {error && (
          <p role="alert" className="ob-note">
            {error}
          </p>
        )}
      </div>
      <footer className="ob-engine-actions">
        <button
          type="button"
          className="ob-text"
          disabled={installing}
          onClick={back}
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
              disabled={installing}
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
              disabled={installing || (checkingNative && !picked)}
              onClick={() =>
                selected.description === 'bundled' ? skip() : void apply()
              }
            >
              {t(
                installing
                  ? 'onboarding:engine.installing'
                  : selected.hardwareModel && choice?.source !== 'library'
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
