import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppState } from '@/hooks/useAppState'
import { reportMemorySample } from '@/hooks/useMemoryPressure'
import { withTranslations } from '@/test/layout'
import { seedServiceHub } from '@/test/service-hub'
import { MemoryPressureNotice } from '../MemoryPressureNotice'

const mocks = vi.hoisted(() => ({
  stop: vi.fn(async () => {}),
  error: vi.fn(),
  dismiss: vi.fn(),
}))
vi.mock('sonner', () => ({
  toast: { error: mocks.error, dismiss: mocks.dismiss },
}))
vi.mock('@/utils/turnOffLocalApiServer', () => ({
  turnOffLocalApiServer: mocks.stop,
}))
vi.mock('@/lib/platform/const', () => ({
  PlatformFeatures: { localApiServer: true },
}))

function highUsage(start: number) {
  act(() => {
    for (const ms of [0, 5000, 10000]) reportMemorySample(98, start + ms)
  })
}

afterEach(() => {
  cleanup()
  useAppState.setState({ serverStatus: 'stopped' })
  reportMemorySample(null)
  vi.clearAllMocks()
})

it('allows ignoring a warning until usage recovers without stopping anything', () => {
  seedServiceHub()
  render(withTranslations(<MemoryPressureNotice />))
  highUsage(0)
  expect(mocks.error).toHaveBeenCalledOnce()
  const notice = mocks.error.mock.calls[0][1]
  expect(notice.action).toBeUndefined()
  render(notice.cancel)
  fireEvent.click(screen.getByRole('button', { name: 'Ignore' }))
  highUsage(12000)
  expect(mocks.error).toHaveBeenCalledOnce()
  act(() => reportMemorySample(70, 23000))
  highUsage(24000)
  expect(mocks.error).toHaveBeenCalledTimes(2)
  expect(mocks.stop).not.toHaveBeenCalled()
})

it('stops the local server only on explicit action, once even on a double click', async () => {
  seedServiceHub()
  useAppState.setState({ serverStatus: 'running' })
  render(withTranslations(<MemoryPressureNotice />))
  highUsage(0)
  const { action } = mocks.error.mock.calls[0][1]
  expect(action.label).toBe('Stop server')
  expect(mocks.stop).not.toHaveBeenCalled()
  await act(async () => {
    action.onClick(new Event('click'))
    action.onClick(new Event('click'))
  })
  await waitFor(() => expect(mocks.stop).toHaveBeenCalledOnce())
})
