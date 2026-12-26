import { afterEach, expect, it, vi } from 'vitest'
import { audioDownloadTaskId, downloadAudioModel } from '@/lib/audio/models'
import {
  catalog,
  makeStatus,
  makeFile,
  QWEN,
  QWEN_WIRE,
} from '@/lib/audio/__tests__/audio-fixtures'
import { useAudioGenerationStore as store } from '@/stores/audio-generation-store'
import { startAudioJob } from '../audio-job'

vi.mock('@/lib/audio/models', async (original) => ({
  ...(await original<object>()),
  downloadAudioModel: vi.fn(),
}))

const job = {
  key: 'audio',
  taskId: audioDownloadTaskId(QWEN_WIRE),
  title: QWEN,
  kind: 'audio',
  phase: 'queued',
} as const

afterEach(() => {
  store.setState(store.getInitialState(), true)
  vi.resetAllMocks()
})

it('retries only the missing engine when the audio weights finished', async () => {
  const installEngine = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockImplementationOnce(async () => {
      store.setState({ status: makeStatus() })
    })
  store.setState({
    catalog: catalog(),
    status: null,
    modelFiles: [],
    installEngine,
    refreshModelFiles: async () =>
      store.setState({ modelFiles: [makeFile(QWEN)] }),
  })
  expect(await startAudioJob(job)).toBe(false)
  expect(store.getState().modelFiles).toEqual([makeFile(QWEN)])
  expect(await startAudioJob(job)).toBe(true)
  expect(installEngine).toHaveBeenCalledTimes(2)
  expect(downloadAudioModel).toHaveBeenCalledOnce()
})

it('leaves installed audio components alone', async () => {
  const installEngine = vi.fn()
  store.setState({
    catalog: catalog(),
    status: makeStatus(),
    modelFiles: [makeFile(QWEN)],
    installEngine,
  })
  expect(await startAudioJob(job)).toBe(true)
  expect(installEngine).not.toHaveBeenCalled()
  expect(downloadAudioModel).not.toHaveBeenCalled()
})
