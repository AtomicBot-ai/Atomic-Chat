import { splashJobTask } from '@/services/splash/install'
import { prepareOnboardingSplash } from './splash'
import { strataCanonicalDescriptor } from '@atomic-chat/core/client'
import { fastFlowLmDownloadId } from '@/lib/fastflowlm/download-id'
import { geniexDownloadId } from '@/lib/geniex/download-id'
import { liteRtLmDownloadId } from '@/lib/litert-lm/download-id'
import { foundryLocalDownloadId } from '@/lib/foundry-local/download-id'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { EngineManager } from '@janhq/core'
import type { ServiceHub } from '@/services'
import { useModelProvider } from '@/hooks/useModelProvider'
import {
  engineBuildTaskId,
  installEngineBuildWithProgress,
} from '@/services/engine-builds/install'
import { installFastFlowLmEngine } from '@/services/engine-builds/fastflowlm'
import { installStrataEngine } from '@/services/strata/engine'
import { installStrata, strataTaskId } from '@/services/strata/install'
import { installFastFlowLm } from '@/services/fastflowlm/install'
import { installGeniexModel } from '@/services/geniex/install'
import { installLiteRtLmVariant } from '@/services/litert-lm/install'
import { prepareLiteRtLmAccelerators } from '@/services/litert-lm/core'
import { fetchFoundryLocalList } from '@/services/foundry-local/curated'
import { prepareFoundryLocalAccelerators } from '@/services/foundry-local/core'
import { installFoundryLocalVariant } from '@/services/foundry-local/install'
import {
  checkHardwareModel,
  hardwareModelInfo,
  type HardwareModel,
} from './hardware-models'

export function hardwareTaskId(entry: HardwareModel) {
  if (entry.provider === 'splash') return splashJobTask(entry.jobId)
  const { id } = hardwareModelInfo(entry)
  return {
    'strata': strataTaskId,
    'fastflowlm': fastFlowLmDownloadId,
    'geniex': geniexDownloadId,
    'litert-lm': liteRtLmDownloadId,
    'foundry-local': foundryLocalDownloadId,
  }[entry.provider](id)
}

export async function prepareHardwareModel(
  entry: HardwareModel,
  services: ServiceHub,
  token?: string
) {
  if (entry.provider === 'splash')
    return prepareOnboardingSplash(entry, services, token)
  const { provider } = entry
  const { id } = hardwareModelInfo(entry)
  const installed = useModelProvider
    .getState()
    .providers.find((p) => p.provider === provider)
    ?.models.find((m) => m.id === id && !m.missing)
  const sameModel =
    !!installed &&
    (entry.provider !== 'strata' ||
      (!!installed.strata &&
        strataCanonicalDescriptor(installed.strata) ===
          strataCanonicalDescriptor(entry.descriptor)))
  const checkSelected = () => checkHardwareModel(entry, sameModel)
  let check = await checkSelected()
  if (
    [
      'engine-not-installed',
      'requires-newer-engine',
      'engine-update-required',
    ].includes(check.verdict)
  ) {
    if (provider === 'strata') await installStrataEngine()
    else if (provider === 'fastflowlm') await installFastFlowLmEngine()
    else
      await installEngineBuildWithProgress(provider, {
        taskId: engineBuildTaskId(provider, 'onboarding'),
      })
    check = await checkSelected()
  }
  if (check.verdict === 'environment-not-ready' && provider === 'fastflowlm')
    return 'environment-not-ready'
  if (check.verdict === 'accelerator-not-prepared') {
    if (provider === 'litert-lm')
      await prepareLiteRtLmAccelerators(['openvino'])
    else if (
      provider === 'foundry-local' &&
      'accelerator' in check &&
      check.accelerator
    )
      await prepareFoundryLocalAccelerators([check.accelerator])
    check = await checkSelected()
  }
  if (check.verdict !== 'ok') throw new Error(check.reason ?? check.verdict)

  // GenieX GGUF stores its default device during registration. Existing files are reused.
  const needsPreparation =
    entry.provider === 'strata' &&
    'preparation_status' in check &&
    check.preparation_status !== 'ready'
  if (
    !sameModel ||
    needsPreparation ||
    (entry.provider === 'geniex' && !entry.variant)
  ) {
    const task = hardwareTaskId(entry)
    const downloads = useDownloadStore.getState()
    downloads.setDownloadOrigin(
      task,
      hardwareModelInfo(entry).name,
      'onboarding'
    )
    downloads.addLocalDownloadingModel(task)
    try {
      switch (entry.provider) {
        case 'strata':
          await installStrata(entry.descriptor, token)
          break
        case 'fastflowlm':
          await installFastFlowLm(entry.descriptor, token)
          break
        case 'geniex':
          await installGeniexModel({
            model: entry.model,
            variant: entry.variant,
            device: entry.device ?? 'npu',
            hfToken: token,
          })
          break
        case 'litert-lm':
          await installLiteRtLmVariant({
            model: entry.model,
            variant: entry.variant,
            hfToken: token,
          })
          break
        case 'foundry-local': {
          const { list } = await fetchFoundryLocalList()
          if (!list)
            throw new Error('Foundry Local model resolver is unavailable.')
          await installFoundryLocalVariant({
            model: entry.model,
            variant: entry.variant,
            list,
          })
          break
        }
      }
    } finally {
      downloads.removeLocalDownloadingModel(task)
    }
  }
  const engine = EngineManager.instance().engines.get(provider) as
    | { invalidateModelList?: () => void }
    | undefined
  engine?.invalidateModelList?.()
  const providers = await services.providers().getProviders()
  useModelProvider.getState().setProviders(providers)
  if (
    !providers
      .find((p) => p.provider === provider)
      ?.models.some((m) => m.id === id && !m.missing)
  )
    throw new Error('The prepared model was not found in the library.')
  return 'ready'
}
