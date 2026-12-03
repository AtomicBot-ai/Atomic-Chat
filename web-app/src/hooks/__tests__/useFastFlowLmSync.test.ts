import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { cancelDownload } from '@/lib/downloadCancellation'
import { createMockServiceHub } from '@/test/service-hub'
import { useFastFlowLmSync } from '../useFastFlowLmSync'
import {
  fastFlowLmInstallJobs,
  resumeFastFlowLmDownload,
} from '@/services/fastflowlm/install'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { restoreInterruptedDownloads } from '@/lib/interrupted-downloads'
const mocks = vi.hoisted(() => ({
  handlers: new Map<string, () => void>(),
  providers: vi.fn(async () => []),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => []) }))
vi.mock('@/services/fastflowlm/install', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/fastflowlm/install')>()),
  fastFlowLmInstallJobs: vi.fn(),
  resumeFastFlowLmDownload: vi.fn(async () => {}),
  fastFlowLmDownloadId: (id: string) => `fastflowlm-${id}`,
}))
vi.mock('@/lib/interrupted-downloads', () => ({
  restoreInterruptedDownloads: vi.fn(),
}))
vi.mock('@/hooks/useServiceHub', () => ({ useServiceHub: () => hub }))
const hub = {
  providers: () => ({ getProviders: mocks.providers }),
  events: () => ({
    listen: async (event: string, handler: () => void) => {
      mocks.handlers.set(event, handler)
      return () => mocks.handlers.delete(event)
    },
  }),
}
beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  mocks.handlers.clear()
  useDownloadStore.setState({
    downloadOriginByModelId: {},
    localDownloadingModels: new Set(),
  })
  useModelProvider.setState({
    providers: [{ provider: 'fastflowlm', models: [] }] as ModelProvider[],
  })
})
it('restores an interrupted transfer as paused without starting another download', async () => {
  vi.mocked(fastFlowLmInstallJobs).mockResolvedValue([
    {
      model_id: 'qwen',
      state: 'downloading',
      plan: { name: 'Qwen', total_bytes: 100 },
    },
  ] as never)
  renderHook(() => useFastFlowLmSync())
  await waitFor(() =>
    expect(restoreInterruptedDownloads).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'fastflowlm-qwen', total: 100 }),
    ])
  )
  expect(invoke).toHaveBeenCalledWith('atomic_fastflowlm_recover_mutations')
  expect(resumeFastFlowLmDownload).not.toHaveBeenCalled()
  // The restored row is named after the plan and is not marked as transferring.
  const downloads = useDownloadStore.getState()
  expect(downloads.downloadOriginByModelId['fastflowlm-qwen']).toBe('Qwen')
  expect(downloads.localDownloadingModels.has('fastflowlm-qwen')).toBe(false)
})
it('shares snapshot recovery while the original publication is still in flight', async () => {
  vi.mocked(fastFlowLmInstallJobs).mockResolvedValue([
    {
      model_id: 'qwen',
      state: 'publishing',
      plan: { name: 'Qwen', total_bytes: 100 },
    },
  ] as never)
  mocks.providers.mockResolvedValueOnce([
    {
      provider: 'fastflowlm',
      persist: true,
      settings: [],
      models: [{ id: 'qwen', name: 'Qwen' }],
    },
  ] as never)
  let release!: () => void
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => {
          mocks.handlers.get('atomic-fastflowlm-models-changed')?.()
          resolve([])
        }
      })
  )
  renderHook(() => useFastFlowLmSync())
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
  mocks.handlers.get('atomic-core://snapshot')?.()
  mocks.handlers.get('atomic-core://snapshot')?.()
  expect(invoke).toHaveBeenCalledTimes(1)
  release()
  // One refresh, and it lands the published model in the provider store.
  await waitFor(() =>
    expect(
      useModelProvider.getState().getProviderByName('fastflowlm')?.models
    ).toEqual([expect.objectContaining({ id: 'qwen' })])
  )
  expect(mocks.providers).toHaveBeenCalledTimes(1)
  expect(resumeFastFlowLmDownload).not.toHaveBeenCalled()
})

it('skips a cancelled journal at launch and on subsequent snapshots, while another model stays paused', async () => {
  const id = 'fastflowlm-qwen'
  useDownloadStore.getState().markPausedDownload(id)
  cancelDownload({ id, name: 'Qwen' }, createMockServiceHub())
  useDownloadStore.setState(useDownloadStore.getInitialState(), true)
  vi.mocked(fastFlowLmInstallJobs).mockResolvedValue(
    ['qwen', 'other'].map((model_id) => ({
      model_id,
      state: 'downloading',
      plan: { name: model_id, total_bytes: 100 },
    })) as never
  )
  renderHook(() => useFastFlowLmSync())
  await waitFor(() =>
    expect(restoreInterruptedDownloads).toHaveBeenCalledTimes(1)
  )
  mocks.handlers.get('atomic-core://snapshot')?.()
  await waitFor(() =>
    expect(restoreInterruptedDownloads).toHaveBeenCalledTimes(2)
  )
  for (const [rows] of vi.mocked(restoreInterruptedDownloads).mock.calls) {
    expect(rows.map((row) => row.id)).toEqual(['fastflowlm-other'])
  }
  expect(resumeFastFlowLmDownload).not.toHaveBeenCalled()
})
