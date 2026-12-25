import { beforeEach, expect, it } from 'vitest'
import {
  dismissResult,
  recordFailure,
  recordReady,
  useDownloadResults,
  type RetryTarget,
} from '../useDownloadResults'
import { downloadActions } from '@/lib/downloadControls'

const target: RetryTarget = {
  kind: 'model',
  path: 'owner/repo/Q4_K_M.gguf',
  origin: 'owner/repo',
  resume: true,
  skipVerification: false,
  options: { provider: 'llamacpp-upstream' },
}
beforeEach(() => {
  useDownloadResults.setState({ results: [] })
})

it('keeps retry requests independent and never offers retry on cancellation', () => {
  recordFailure('A', 'Connection lost', target)
  recordFailure('B', '[disk_full] not enough space', target)
  recordFailure('C', 'Cancelled', target)
  expect(useDownloadResults.getState().results).toEqual([
    { id: 'B', failure: { reason: 'disk', target } },
    { id: 'A', failure: { reason: 'network', target } },
  ])
  recordReady('A')
  dismissResult('B')
  expect(useDownloadResults.getState().results).toEqual([{ id: 'A' }])
})

it.each([
  ['ENOSPC', 'disk'],
  ['No data received', 'network'],
  ['Offline', 'network'],
])('offers retry for %s', (message, reason) => {
  recordFailure('A', message, target)
  expect(useDownloadResults.getState().results[0].failure?.reason).toBe(reason)
})

it('retires the transfer when Agent selects the provider-qualified file', () => {
  recordReady('Qwen3.5-Q4', 'owner/Qwen3_5-Q4')
  dismissResult('owner/Qwen3_5-Q4')
  expect(useDownloadResults.getState().results).toEqual([])
})

it('offers controls only while they are supported by the transfer', () => {
  expect(downloadActions('owner/model')).toEqual({
    pausable: true,
    canCancel: true,
  })
  expect(downloadActions('engine-update-mlx-v1')).toEqual({
    pausable: false,
    canCancel: true,
  })
  expect(downloadActions('engine-update-mlx-v1', 'installing')).toEqual({
    pausable: false,
    canCancel: false,
  })
})
