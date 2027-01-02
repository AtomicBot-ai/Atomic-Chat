import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useVideoSetting } from '@/hooks/useVideoSetting'
import {
  makeFakeDiffusion,
  makeStatus,
} from '@/lib/diffusion/__tests__/image-fixtures'
import { MINI } from '@/lib/video/magi2'
import type { DiffusionService } from '@/services/diffusion/types'
import { useImageGenerationStore } from '@/stores/image-generation-store'
import { resetServiceHubStore, seedServiceHub } from '@/test/service-hub'
import { MiniSetupCard } from '../MiniSetupCard'

vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const profile = {
  version: 'master-1360-cf692c3',
  totalBytes: 64 * 1024 ** 3,
  receivedBytes: 0,
  update: false,
}
const setup = vi.fn<NonNullable<DiffusionService['miniSetup']>>()
beforeEach(() => {
  setup.mockReset()
  const fake = makeFakeDiffusion({ miniSetup: setup })
  fake.getStatus.mockResolvedValue(
    makeStatus({ magi2Mini: { imageToVideo: true } })
  )
  seedServiceHub({ diffusion: fake })
  useVideoSetting.setState({ selectedRemote: null })
})
afterEach(() => {
  cleanup()
  resetServiceHubStore()
  useImageGenerationStore.setState({ status: null })
  useVideoSetting.setState({ selectedRemote: null })
})
describe('Mini setup', () => {
  it('displays the cost, downloads only on click and reattaches to the paused installation', async () => {
    const paused = {
      ...profile,
      state: 'paused' as const,
      receivedBytes: profile.totalBytes / 2,
    }
    setup
      .mockResolvedValueOnce({ ...profile, state: 'available' })
      .mockResolvedValueOnce({ ...paused, state: 'downloading' })
      .mockResolvedValueOnce(paused)
      .mockResolvedValueOnce(paused)
      .mockResolvedValueOnce({ state: 'ready' })
    const view = render(<MiniSetupCard />)
    const button = await screen.findByTestId('mini-install')
    expect(button.textContent).toContain('64.00 GiB')
    expect(setup).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByText('videos:mini.setup.license'))
    expect(openUrl).toHaveBeenCalledWith(
      expect.stringContaining('/MAGI-2-Mini/blob/')
    )
    fireEvent.click(button)
    expect(await screen.findByText('videos:mini.setup.pause')).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('value')).toBe(
      String(paused.receivedBytes)
    )
    expect(setup).toHaveBeenCalledWith('install', profile.version)
    fireEvent.click(button)
    expect(await screen.findByText('videos:mini.setup.resume')).toBeTruthy()
    expect(setup).toHaveBeenCalledWith('cancel', profile.version)
    view.unmount()
    render(<MiniSetupCard />)
    fireEvent.click(await screen.findByText('videos:mini.setup.resume'))
    await waitFor(() => expect(screen.queryByTestId('mini-setup')).toBeNull())
    expect(
      useImageGenerationStore.getState().status?.magi2Mini?.imageToVideo
    ).toBe(true)
    expect(useVideoSetting.getState().selectedRemote).toEqual(MINI)
  })
  it('shows a space failure and retries an update without changing the selected model', async () => {
    const previous = { provider: 'local', model: 'other' }
    useVideoSetting.setState({ selectedRemote: previous })
    setup
      .mockResolvedValueOnce({ ...profile, state: 'available', update: true })
      .mockResolvedValueOnce({
        ...profile,
        state: 'failed',
        update: true,
        issue: 'space',
      })
      .mockResolvedValueOnce({ state: 'ready' })
    render(<MiniSetupCard />)
    fireEvent.click(await screen.findByText(/mini.setup.update/))
    expect((await screen.findByRole('alert')).textContent).toContain(
      'mini.setup.space'
    )
    fireEvent.click(screen.getByText('videos:mini.setup.retry'))
    await waitFor(() => expect(screen.queryByTestId('mini-setup')).toBeNull())
    expect(useVideoSetting.getState().selectedRemote).toEqual(previous)
  })
})
