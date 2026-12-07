import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'

import { localStorageKey } from '@/constants/localStorage'
import AtomicEngineInstallBanner from '../AtomicEngineInstallBanner'
import i18n from '@/i18n/setup'
import { withTranslations } from '@/test/layout'
import { rememberFirstLaunch } from '@/lib/onboarding-telemetry'
import { installEngineBuildWithProgress } from '@/services/engine-builds/install'
import type { EngineVersions } from '@/services/engines/types'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'
import { useUpdateBannerSlots } from '@/stores/update-banner-store'

vi.mock('@/services/engine-builds/install', async (original) => ({
  ...(await original<typeof import('@/services/engine-builds/install')>()),
  installEngineBuildWithProgress: vi.fn(),
}))

const latest = { version: 'v1', variant: 'test', download_bytes: 4096 }
function publish(overrides: Partial<EngineVersions> = {}) {
  const versions: EngineVersions = {
    engine: 'atomic-engine',
    kind: 'engine-build',
    active_choice: 'core',
    builds: [],
    active: null,
    latest,
    update: { needed: false, target: null, apply: 'swap' },
    source: 'remote',
    source_error: null,
    error: null,
    ...overrides,
  }
  act(() =>
    useEngineVersionsStore.setState({ engines: { 'atomic-engine': versions } })
  )
}

beforeEach(() => {
  localStorage.clear()
  rememberFirstLaunch()
  // The main window opens after setup, still in the first launch.
  localStorage.setItem(localStorageKey.setupCompleted, 'true')
  useEngineVersionsStore.getState().reset()
  vi.clearAllMocks()
})

it('offers the available release after discovery and downloads only on acceptance', async () => {
  render(<AtomicEngineInstallBanner />)
  expect(screen.queryByRole('status')).toBeNull()
  publish()
  expect(await screen.findByText('v1')).toBeVisible()
  expect(installEngineBuildWithProgress).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'hub:download' }))
  expect(installEngineBuildWithProgress).toHaveBeenCalledWith('atomic-engine', {
    taskId: 'engine-build-atomic-engine-v1',
  })
  expect(screen.queryByRole('status')).toBeNull()
})

it.each([
  ['macos-arm64-metal', 1607704, '1.6 MB'],
  ['windows-x86_64-cuda13', 501566779, '501.6 MB'],
  ['linux-x86_64-cuda13', 520121307, '520.1 MB'],
] as const)(
  'shows the download size of the selected %s archive',
  async (variant, bytes, size) => {
    await i18n.changeLanguage('en')
    publish({ latest: { version: 'v1', variant, download_bytes: bytes } })
    render(withTranslations(<AtomicEngineInstallBanner />))
    expect(
      await screen.findByText(variant + ' · ' + size + ' download')
    ).toBeVisible()
  }
)

it('skips the installation and stays dismissed when versions refresh', async () => {
  publish()
  render(<AtomicEngineInstallBanner />)
  await userEvent.click(
    await screen.findByRole('button', { name: 'common:skip' })
  )
  publish()
  expect(screen.queryByRole('status')).toBeNull()
  expect(installEngineBuildWithProgress).not.toHaveBeenCalled()
})

it('does not offer an installation to a returning user or without an installable build', () => {
  publish({ latest: null })
  render(<AtomicEngineInstallBanner />)
  expect(screen.queryByRole('status')).toBeNull()
  publish({ active: latest })
  expect(screen.queryByRole('status')).toBeNull()
  rememberFirstLaunch()
  publish()
  expect(screen.queryByRole('status')).toBeNull()
})

it('waits for the app update and offers a retry if installation fails', async () => {
  useUpdateBannerSlots.getState().setSlotVisible('app', true)
  publish()
  render(<AtomicEngineInstallBanner />)
  expect(screen.queryByRole('status')).toBeNull()
  act(() => useUpdateBannerSlots.getState().setSlotVisible('app', false))
  vi.mocked(installEngineBuildWithProgress).mockRejectedValueOnce(
    new Error('offline')
  )
  await userEvent.click(
    await screen.findByRole('button', { name: 'hub:download' })
  )
  expect(
    await screen.findByRole('button', { name: 'hub:download' })
  ).toBeVisible()
})
