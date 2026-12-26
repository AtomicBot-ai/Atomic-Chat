import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { cancelDownload } from '@/lib/downloadCancellation'
import type { ServiceHub } from '@/services'
import { useOnboardingStore } from '@/stores/onboarding-store'
import { captureRecommendedModelClicked } from '@/lib/onboarding-telemetry'
import { startGgufCatalogDownload, startMlxCatalogDownload } from './downloads'
import type { DownloadOption } from '@/containers/onboarding/useModelOptions'

export type OnboardingDownload = Pick<
  DownloadOption,
  | 'catalog'
  | 'provider'
  | 'variant'
  | 'mmprojPath'
  | 'sizeBytes'
  | 'position'
  | 'title'
  | 'isMlx'
  | 'taskId'
>
const GB = 1024 ** 3
export function startOnboardingDownload(
  option: OnboardingDownload,
  serviceHub: ServiceHub
) {
  const store = useOnboardingStore.getState()
  const huggingfaceToken = useGeneralSetting.getState().huggingfaceToken
  captureRecommendedModelClicked({
    modelId: option.taskId,
    format: option.isMlx ? 'MLX' : 'GGUF',
    sizeGb: option.sizeBytes
      ? Math.round((option.sizeBytes / GB) * 100) / 100
      : undefined,
    position: option.position,
  })
  // Back here for another model: the first one's transfer stops, as the
  // run downloads one chat model.
  const previous = store.jobs.find((job) => job.key === 'chat')
  if (
    previous &&
    previous.phase !== 'done' &&
    previous.taskId !== option.taskId
  ) {
    cancelDownload({ id: previous.taskId, name: previous.taskId }, serviceHub)
  }
  // A stopped download settles late; only this one's settles the job.
  const settle = (phase: 'done' | 'failed') => {
    const current = useOnboardingStore
      .getState()
      .jobs.find((job) => job.key === 'chat')
    if (current?.taskId === option.taskId)
      useOnboardingStore.getState().setJobPhase('chat', phase)
  }
  store.enqueue({
    key: 'chat',
    kind: 'chat',
    title: option.title,
    download: option,
    taskId: option.taskId,
    totalBytes: option.sizeBytes,
    phase: 'running',
  })
  if (option.isMlx) {
    void startMlxCatalogDownload(option.catalog, {
      serviceHub,
      huggingfaceToken,
      requestOrigin: 'onboarding',
    }).then((imported) => settle(imported ? 'done' : 'failed'))
  } else if (option.variant) {
    startGgufCatalogDownload(
      option.catalog,
      option.variant,
      option.mmprojPath,
      {
        serviceHub,
        huggingfaceToken,
        requestOrigin: 'onboarding',
        ...(option.provider === 'atomic-prism' && {
          provider: option.provider,
        }),
        onRefused: () => settle('failed'),
      }
    )
  }
}
