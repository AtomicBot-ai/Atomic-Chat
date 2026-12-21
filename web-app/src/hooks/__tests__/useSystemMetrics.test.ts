import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { seedServiceHub } from '@/test/service-hub'
import { DefaultHardwareService } from '@/services/hardware/default'
import { useHardware } from '../useHardware'
import { useSystemMetrics } from '../useSystemMetrics'
import {
  reportMemorySample,
  useMemoryPressureLevel,
} from '../useMemoryPressure'

const usage = { used_memory: 24000, total_memory: 32000, cpu: 52.3, gpus: [] }
const processMemory = {
  providerName: 'mlx',
  modelId: 'writer',
  bytes: 4500,
  shared: false,
  residentBytes: null,
}
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
  vi.useFakeTimers()
  reportMemorySample(null)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  useHardware.setState({ pollingPaused: false, hardwareReady: false })
})

it('only samples processes in details and discards late results after closing', async () => {
  const hardware = new DefaultHardwareService()
  const system = vi.spyOn(hardware, 'getSystemUsage').mockResolvedValue(usage)
  const models = vi
    .spyOn(hardware, 'getModelProcessMemory')
    .mockResolvedValue([processMemory])
  seedServiceHub({ hardware })
  const { result, rerender, unmount } = renderHook(useSystemMetrics, {
    initialProps: false,
  })
  await advance(4999)
  expect(system).toHaveBeenCalledOnce()
  expect(models).not.toHaveBeenCalled()
  expect(result.current.metrics.memory).toEqual({ used: 24000, total: 32000 })
  await advance(1)
  expect(system).toHaveBeenCalledTimes(2)
  rerender(true)
  await advance(0)
  expect(result.current.metrics.modelMemory['mlx::writer']).toEqual(
    processMemory
  )
  let resolve!: (value: (typeof processMemory)[]) => void
  models.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done
      })
  )
  await advance(2000)
  expect(models).toHaveBeenCalledTimes(2)
  rerender(false)
  resolve([processMemory])
  await advance(5000)
  expect(result.current.metrics.modelMemory).toEqual({})
  expect(models).toHaveBeenCalledTimes(2)
  unmount()
  const count = system.mock.calls.length
  await advance(10000)
  expect(system).toHaveBeenCalledTimes(count)
})

it('suspends hidden and paused polling, clears timed-out readings and recovers', async () => {
  const hardware = new DefaultHardwareService()
  const system = vi.spyOn(hardware, 'getSystemUsage').mockResolvedValue(usage)
  seedServiceHub({ hardware })
  const visibility = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('hidden')
  const { result } = renderHook(() => useSystemMetrics(true))
  await advance(5000)
  expect(system).not.toHaveBeenCalled()
  visibility.mockReturnValue('visible')
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await advance(0)
  expect(result.current.metrics.cpu).toBe(52.3)
  system.mockRejectedValueOnce(new Error('System usage timed out'))
  await advance(1000)
  expect(result.current.status).toBe('unavailable')
  expect(result.current.metrics.cpu).toBeNull()
  await advance(1000)
  expect(result.current.status).toBe('ready')
  act(() => useHardware.getState().pausePolling())
  system.mockClear()
  await advance(10000)
  expect(system).not.toHaveBeenCalled()
})

it('rejects invalid measurements and identifies unified memory from fresh core facts', async () => {
  const hardware = new DefaultHardwareService()
  vi.spyOn(hardware, 'getSystemUsage').mockResolvedValue({
    ...usage,
    cpu: 101,
    used_memory: 40000,
  })
  vi.spyOn(hardware, 'getModelProcessMemory').mockResolvedValue([
    { ...processMemory, bytes: 0 },
  ])
  seedServiceHub({ hardware })
  const { hardwareData } = useHardware.getState()
  useHardware.setState({
    hardwareReady: true,
    hardwareData: {
      ...hardwareData,
      gpus: [],
      os_type: 'macos',
      cpu: { ...hardwareData.cpu, arch: 'arm64', name: 'Apple M4' },
    },
  })
  const { result } = renderHook(() => useSystemMetrics(true))
  await advance(0)
  expect(result.current.metrics).toEqual({
    gpu: { name: 'Apple M4', unifiedMemory: true },
    memory: null,
    cpu: null,
    modelMemory: {},
  })
  act(() => useHardware.setState({ hardwareData }))
})

it('requires sustained pressure and rearms below 90 percent', () => {
  const pressure = () => useMemoryPressureLevel.getState().pressure
  reportMemorySample(98, 0)
  reportMemorySample(98, 10000)
  expect(pressure()).toBe('warning')
  reportMemorySample(95, 15000)
  reportMemorySample(95, 20000)
  expect(pressure()).toBe('critical')
  reportMemorySample(91, 25000)
  expect(pressure()).toBe('critical')
  reportMemorySample(89, 30000)
  expect(pressure()).toBe('normal')
})
