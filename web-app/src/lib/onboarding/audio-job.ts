import { useDownloadStore } from '@/hooks/useDownloadStore'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import {
  downloadAudioModel,
  isAudioQuantOnDisk,
  resolveAudioDownloadTaskId,
} from '@/lib/audio/models'
import { useAudioGenerationStore } from '@/stores/audio-generation-store'
import type { OnboardingJob } from './jobs'
import { until } from './media-jobs'

// Both downloads may run at once. Retry waits for the surviving transfer and
// reuses every completed file, including a model installed before first run.
export async function startAudioJob(job: OnboardingJob): Promise<boolean> {
  const store = useAudioGenerationStore
  const target = resolveAudioDownloadTaskId(
    store.getState().catalog,
    job.taskId
  )
  if (!target) return false
  const { model, quant } = target
  const installed = () => isAudioQuantOnDisk(quant, store.getState().modelFiles)
  const engineReady = () =>
    store.getState().status?.install.state === 'installed'
  async function engine() {
    if (engineReady()) return
    if (store.getState().engineInstall.inFlight) {
      await until(store, (s) => !s.engineInstall.inFlight)
    } else await store.getState().installEngine()
  }
  async function weights() {
    if (installed()) return
    if (job.taskId in useDownloadStore.getState().downloads) {
      await until(useDownloadStore, (s) => !(job.taskId in s.downloads))
    } else {
      await downloadAudioModel(model, quant, {
        hfToken: useGeneralSetting.getState().huggingfaceToken,
      })
    }
    await store.getState().refreshModelFiles()
  }
  await Promise.allSettled([engine(), weights()])
  return engineReady() && installed()
}
