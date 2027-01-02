import { useDownloadStore } from '@/hooks/useDownloadStore'
import {
  installManagedModel,
  managedDownloadId,
} from '@/services/managed-models/models'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useModelProvider } from '@/hooks/useModelProvider'
import { getServiceHub } from '@/hooks/useServiceHub'
import { checkAtomicEngineModel } from '@/lib/hub-model-engines'
import { matchesAtomicQuant } from '@/lib/atomic-engine-model-id'
import { extractModelErrorMessage } from '@/lib/modelErrorMessage'
import {
  engineBuildTaskId,
  installEngineBuildWithProgress,
} from '@/services/engine-builds/install'
import { installMlxEngine } from '@/services/engine-builds/mlx'
import { switchBackendThroughCore } from '@/services/engines/update'
import { useOnboardingStore } from '@/stores/onboarding-store'
import type { EngineOption } from './engines'
import { hardwareModelInfo } from './hardware-models'
import { prepareHardwareModel } from './install-hardware-model'
import { startOnboardingDownload } from './start-download'

export function activateOnboardingEngine(id: string) {
  const models = useModelProvider.getState()
  if (models.providers.find((p) => p.provider === id)?.active === false)
    models.updateProvider(id, { active: true })
  const { choice } = useOnboardingStore.getState()
  if (choice?.pendingDownload) {
    startOnboardingDownload(choice.pendingDownload, getServiceHub())
    useOnboardingStore.setState({
      choice: { ...choice, pendingDownload: undefined },
    })
  }
}

// The same operation owns the install before and after navigation. Only the
// engine screen can navigate, and only while the user is still on that screen.
export async function installOnboardingEngine(
  option: EngineOption,
  t: (key: string) => string,
  onProgress?: (bytes: { transferred: number; total: number }) => void
) {
  const { choice, engineSetup } = useOnboardingStore.getState()
  if (engineSetup?.status === 'running') return
  const task = { option, status: 'running' as const }
  useOnboardingStore.setState({ engineSetup: task })
  const current = () => useOnboardingStore.getState().engineSetup === task
  try {
    const { hardwareModel: entry, install: build, id } = option
    if (option.managedRevision && choice) {
      const repository = choice.modelId
      const task = managedDownloadId(repository)
      const downloads = useDownloadStore.getState()
      downloads.clearResumableDownload(task)
      downloads.setDownloadOrigin(task, repository, 'onboarding')
      downloads.addLocalDownloadingModel(task)
      try {
        await installManagedModel({
          engineId: id,
          repository,
          revision: option.managedRevision,
          token: useGeneralSetting.getState().huggingfaceToken || undefined,
        })
        const providers = await getServiceHub().providers().getProviders()
        if (!current()) return
        useModelProvider.getState().setProviders(providers)
      } finally {
        downloads.removeLocalDownloadingModel(task)
      }
    } else if (entry) {
      const result = await prepareHardwareModel(
        entry,
        getServiceHub(),
        useGeneralSetting.getState().huggingfaceToken
      )
      if (!current()) return
      if (result === 'environment-not-ready') {
        useOnboardingStore.setState({
          engineSetup: { option, status: 'environment' },
        })
        return
      }
      const info = hardwareModelInfo(entry)
      const modelId = typeof result === 'object' ? result.modelId : info.id
      useOnboardingStore.setState({
        choice: {
          source: 'library',
          modelId,
          title: info.name,
          matchIds: [modelId],
          provider: entry.provider,
        },
      })
    } else if (build) {
      if (id === 'mlx') await installMlxEngine()
      else if (id === 'atomic-engine' && choice) {
        await installEngineBuildWithProgress('atomic-engine', {
          taskId: engineBuildTaskId('atomic-engine', build.split('/')[0]!),
          onProgress,
        })
        const { quants } = await checkAtomicEngineModel(choice.modelId)
        if (!matchesAtomicQuant(quants, choice.matchIds))
          throw new Error(t('hub:atomicEngine.quantUnsupported'))
      } else {
        const result = await switchBackendThroughCore(id, build, { onProgress })
        if (!result.active || result.active.variant !== build.split('/')[1])
          throw new Error(t('onboarding:engine.installFailed'))
      }
    }
    if (!current()) return
    activateOnboardingEngine(id)
    useOnboardingStore.setState({ engineSetup: null })
    return true
  } catch (failure) {
    if (current())
      useOnboardingStore.setState({
        engineSetup: {
          option,
          status: 'failed',
          error: extractModelErrorMessage(failure),
        },
      })
  }
}
