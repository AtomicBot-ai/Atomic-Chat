import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  makeCatalog,
  makeFakeDiffusion,
  makeFilesFor,
  makeLoadedStatus,
  makeStatus,
  Z_IMAGE,
  type FakeDiffusion,
} from '@/lib/diffusion/__tests__/image-fixtures'
import type { ServiceHub } from '@/services'
import { seedServiceHub } from '@/test/service-hub'

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (config: unknown) => config,
  Link: ({
    to,
    children,
  }: {
    to: string
    children: React.ReactNode
  }) => <a href={to}>{children}</a>,
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/lib/clipboard', () => ({
  copyToClipboard: vi.fn(async () => true),
}))
vi.mock('@/lib/diffusion/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/diffusion/config')>()),
  configureDiffusion: vi.fn(async () => makeStatus({ idleUnloadSecs: 0 })),
  getDiffusionPaths: vi.fn(),
}))
// The engine install listens for the core's progress under its task id.
vi.mock('@tauri-apps/api/event', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tauri-apps/api/event')>()),
  listen: vi.fn(async () => () => {}),
}))

// The engine's update check and its update are the core's `/engines` routes.
const engines = vi.hoisted(() => ({
  engineVersions: vi.fn(),
  updateEngine: vi.fn(),
}))
vi.mock('@/services/engines/core', () => engines)

import { useImageSetting } from '@/hooks/useImageSetting'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'
import { useVideoSetting } from '@/hooks/useVideoSetting'
import { useAppState } from '@/hooks/useAppState'
import { useLocalApiServer } from '@/hooks/useLocalApiServer'
import { copyToClipboard } from '@/lib/clipboard'
import { listInstalledArtifacts } from '@/lib/diffusion/models'
import { useImageGenerationStore } from '@/stores/image-generation-store'
import { Route } from '../media'

/** The core's versions answer for sd.cpp, offering `target` (or nothing). */
const sdCpp = (target: string | null) => ({
  engine: 'sd-cpp',
  kind: 'engine-build',
  active_choice: 'core',
  builds: [],
  active: { version: 'master-849-d04e895', variant: 'macos-arm64' },
  latest: null,
  update: {
    needed: target !== null,
    target: target ? { version: target, variant: 'macos-arm64' } : null,
    apply: 'swap',
  },
  source: 'remote',
  source_error: null,
  error: null,
})

class MockResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe('Media settings', () => {
  let fake: FakeDiffusion
  const open = vi.fn(async () => '/Users/me/Pictures/Atomic')
  const openPath = vi.fn(async () => undefined)
  const Component = Route.component as React.ComponentType

  beforeAll(() => {
    global.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver
    global.IS_MACOS = false
  })

  beforeEach(async () => {
    vi.clearAllMocks()
    localStorage.clear()
    useEngineVersionsStore.getState().reset()
    engines.engineVersions.mockResolvedValue({ engines: [sdCpp(null)] })
    await useImageSetting.persist.rehydrate()
    await useVideoSetting.persist.rehydrate()
    useImageSetting.setState({ outputDir: null })
    useVideoSetting.setState({ outputDir: null })
    useAppState.setState({ serverStatus: 'stopped' })
    useLocalApiServer.setState({
      serverHost: '127.0.0.1',
      serverPort: 1337,
      apiPrefix: '/v1',
      apiKey: '',
    })
    fake = makeFakeDiffusion()
    seedServiceHub({
      diffusion: fake,
      dialog: { open, save: vi.fn() } as unknown as ReturnType<ServiceHub['dialog']>,
      opener: {
        open: vi.fn(),
        openPath,
        revealItemInDir: vi.fn(),
      } as unknown as ReturnType<ServiceHub['opener']>,
    })
    const catalog = makeCatalog()
    const files = makeFilesFor(Z_IMAGE, 'q4_k_m')
    useImageGenerationStore.getState().reset()
    useImageGenerationStore.setState({
      status: makeStatus(),
      catalog,
      modelFiles: files,
      installedArtifacts: listInstalledArtifacts(catalog, files),
      hostBackendId: 'macos-arm64',
    })
  })

  it('shares the media form without duplicating page chrome', () => {
    render(<Component />)
    expect(screen.getByTestId('media-settings-panel')).toBeInTheDocument()
    expect(screen.queryByText('common:settings')).not.toBeInTheDocument()
    expect(screen.getByText('settings:media.engineTitle')).toBeInTheDocument()
    expect(screen.getByText('settings:media.modelsTitle')).toBeInTheDocument()
    expect(screen.getByText('settings:media.outputTitle')).toBeInTheDocument()
    expect(screen.getByText('settings:media.apiTitle')).toBeInTheDocument()
  })

  it('shows and copies the stable image endpoint without exposing the internal engine port', async () => {
    useLocalApiServer.setState({
      serverHost: '0.0.0.0',
      serverPort: 2444,
      apiPrefix: '/api/',
    })
    render(<Component />)

    const endpoint = 'http://127.0.0.1:2444/api/images/generations'
    expect(screen.getByTestId('image-api-endpoint')).toHaveTextContent(endpoint)
    expect(screen.getByTestId('image-api-endpoint')).not.toHaveTextContent(
      '43111'
    )
    expect(
      screen.getByRole('link', { name: /settings:media.apiOpenSettings/ })
    ).toHaveAttribute('href', '/api/')

    await userEvent.click(
      screen.getByRole('button', {
        name: 'settings:media.apiCopyEndpoint',
      })
    )
    expect(copyToClipboard).toHaveBeenCalledWith(endpoint)
  })

  it('documents readiness, authentication, curl, and the response contract', () => {
    useAppState.setState({ serverStatus: 'running' })
    useLocalApiServer.setState({ apiKey: 'do-not-render-this-secret' })
    useImageGenerationStore.setState({ status: makeLoadedStatus() })

    render(<Component />)

    expect(screen.getByTestId('image-api-settings-card')).toHaveAttribute(
      'data-variant',
      'default'
    )
    expect(
      screen.queryByRole('link', { name: 'settings:media.apiMore' })
    ).not.toBeInTheDocument()

    expect(
      screen.getByText('settings:media.apiServerRunning')
    ).toBeInTheDocument()
    expect(
      screen.getByText('settings:media.apiModelLoaded')
    ).toBeInTheDocument()
    expect(
      screen.getByText('settings:media.apiAuthRequired')
    ).toBeInTheDocument()
    expect(
      screen.getByText('settings:media.apiRequestContract')
    ).toBeInTheDocument()
    expect(
      screen.getByText('settings:media.apiResponseContract')
    ).toBeInTheDocument()
    expect(
      screen.getByText('settings:media.apiErrorContract')
    ).toBeInTheDocument()

    const curl = screen.getByTestId('image-api-curl')
    expect(curl).toHaveTextContent('/v1/images/generations')
    expect(curl).toHaveTextContent('Authorization: Bearer YOUR_API_KEY')
    expect(curl).toHaveTextContent('response_format')
    expect(curl).not.toHaveTextContent('do-not-render-this-secret')
  })

  it('shows the installed engine and offers Reinstall, or Install when missing', () => {
    const installed = render(<Component />)
    expect(screen.getByText('settings:media.engineInstalled')).toBeInTheDocument()
    expect(screen.getByText('settings:media.reinstall')).toBeInTheDocument()
    installed.unmount()

    useImageGenerationStore.setState({
      status: makeStatus({ install: { state: 'not-installed' } }),
    })
    render(<Component />)
    expect(screen.getByText('settings:media.engineNotInstalled')).toBeInTheDocument()
    expect(screen.getByText('settings:media.install')).toBeEnabled()
  })

  it('offers Update when the core names a newer build, and Check otherwise', async () => {
    const first = render(<Component />)
    // The page asks the core on open; the installed build is current.
    await waitFor(() => expect(engines.engineVersions).toHaveBeenCalled())
    expect(screen.getByTestId('media-engine-check')).toBeInTheDocument()
    expect(screen.queryByTestId('media-engine-update')).not.toBeInTheDocument()
    first.unmount()

    // A newer build is published: the core's next answer (on `engine:changed`
    // or the button) offers it.
    engines.engineVersions.mockResolvedValue({
      engines: [sdCpp('master-900-abc1234')],
    })
    useEngineVersionsStore.getState().reset()
    useImageGenerationStore.setState({ engineUpdate: { checking: false, availableTag: null, checkedAt: null, error: null } })
    render(<Component />)
    const update = await screen.findByTestId('media-engine-update')
    expect(update).toHaveTextContent('settings:media.update')
    expect(screen.getByText(/settings:media.updateAvailable/)).toBeInTheDocument()

    engines.updateEngine.mockResolvedValue({
      updated: true,
      active: { version: 'master-900-abc1234', variant: 'macos-arm64' },
      retired: [],
      kept_in_use: [],
    })
    await act(async () => {
      await userEvent.click(update)
    })
    // Applied by the core, not installed by the page.
    expect(engines.updateEngine).toHaveBeenCalledWith(
      'sd-cpp',
      expect.objectContaining({ task_id: expect.stringMatching(/^diffusion-backend-/) })
    )
    expect(fake.installEngine).not.toHaveBeenCalled()
  })

  it('hides the engine override while only one engine can serve this host', () => {
    render(<Component />)
    expect(screen.queryByText('settings:media.engineOverride')).not.toBeInTheDocument()
  })

  it('lists the installed checkpoint with its size', () => {
    render(<Component />)
    expect(screen.getByText('Z-Image Turbo · Q4_K_M')).toBeInTheDocument()
    expect(screen.getByText('images:model.sizeGb')).toBeInTheDocument()
  })

  it('shows the output folder and changes it through the folder picker', async () => {
    render(<Component />)
    expect(screen.getByTestId('media-output-dir')).toHaveTextContent('/data/images')

    await act(async () => {
      await userEvent.click(screen.getAllByText('settings:media.change')[0])
    })

    expect(open.mock.calls[0][0]).toMatchObject({ directory: true })
    expect(fake.setOutputDir).toHaveBeenCalledWith('/Users/me/Pictures/Atomic')
    await waitFor(() =>
      expect(screen.getByTestId('media-output-dir')).toHaveTextContent(
        '/Users/me/Pictures/Atomic'
      )
    )
    // Kept by the app too: the core forgets it with its generation.
    expect(useImageSetting.getState().outputDir).toBe('/Users/me/Pictures/Atomic')
    expect(
      JSON.parse(localStorage.getItem('setting-images') ?? '{}').state?.outputDir
    ).toBe('/Users/me/Pictures/Atomic')
  })

  it('treats picking the default folder as the default, so it follows the data folder', async () => {
    const { getDiffusionPaths } = await import('@/lib/diffusion/config')
    vi.mocked(getDiffusionPaths).mockResolvedValueOnce({
      imagesDir: '/Users/me/Pictures/Atomic/',
    } as Awaited<ReturnType<typeof getDiffusionPaths>>)
    useImageSetting.setState({ outputDir: '/Users/me/Pictures/Old' })
    render(<Component />)
    await act(async () => {
      await userEvent.click(screen.getAllByText('settings:media.change')[0])
    })
    expect(fake.setOutputDir).toHaveBeenCalledWith('')
    expect(useImageSetting.getState().outputDir).toBeNull()
  })

  it('keeps the previous folder when the core refuses the new one', async () => {
    useImageSetting.setState({ outputDir: '/Users/me/Pictures/Old' })
    fake.setOutputDir.mockRejectedValueOnce({
      code: 'INTERNAL',
      message: 'Could not create the output folder.',
    })
    render(<Component />)
    await act(async () => {
      await userEvent.click(screen.getAllByText('settings:media.change')[0])
    })
    expect(fake.setOutputDir).toHaveBeenCalledWith('/Users/me/Pictures/Atomic')
    expect(useImageSetting.getState().outputDir).toBe('/Users/me/Pictures/Old')
  })

  it('rehydrates a stored setting from before the folder was kept with none', async () => {
    localStorage.setItem(
      'setting-images',
      JSON.stringify({ state: { idleUnloadMinutes: 30 }, version: 1 })
    )
    await useImageSetting.persist.rehydrate()
    expect(useImageSetting.getState()).toMatchObject({
      idleUnloadMinutes: 30,
      outputDir: null,
    })
  })

  it('opens the output folder', async () => {
    render(<Component />)
    await act(async () => {
      await userEvent.click(screen.getAllByText('settings:media.openFolder')[0])
    })
    expect(openPath.mock.calls[0][0]).toBe('/data/images')
  })

  it('shows the video folder, opens it, and changes it through the folder picker and a configure', async () => {
    const { configureDiffusion } = await import('@/lib/diffusion/config')
    const configure = vi.mocked(configureDiffusion)
    configure.mockImplementation(async (overrides) =>
      makeStatus({
        idleUnloadSecs: 0,
        videoOutputDir: overrides?.videoOutputDir ?? '/data/videos',
      })
    )
    render(<Component />)
    expect(screen.getByTestId('media-video-output-dir')).toHaveTextContent('/data/videos')

    await act(async () => {
      await userEvent.click(
        screen.getByRole('button', { name: 'settings:media.openVideoFolder' })
      )
    })
    expect(openPath.mock.calls[0][0]).toBe('/data/videos')

    open.mockResolvedValueOnce('/Users/me/Movies/Atomic')
    await act(async () => {
      await userEvent.click(
        screen.getByRole('button', { name: 'settings:media.changeVideoFolder' })
      )
    })
    expect(open.mock.calls[0][0]).toMatchObject({
      directory: true,
      defaultPath: '/data/videos',
    })
    // No route of its own: the choice rides on the next configure.
    expect(configure.mock.calls.at(-1)?.[0]).toMatchObject({
      videoOutputDir: '/Users/me/Movies/Atomic',
    })
    expect(fake.setOutputDir).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.getByTestId('media-video-output-dir')).toHaveTextContent(
        '/Users/me/Movies/Atomic'
      )
    )
    expect(useVideoSetting.getState().outputDir).toBe('/Users/me/Movies/Atomic')
    expect(useImageSetting.getState().outputDir).toBeNull()
    expect(
      JSON.parse(localStorage.getItem('setting-videos') ?? '{}').state?.outputDir
    ).toBe('/Users/me/Movies/Atomic')
  })

  it('treats picking the default video folder as the default, and keeps the previous one when the core cannot use the new one', async () => {
    const { configureDiffusion, getDiffusionPaths } = await import('@/lib/diffusion/config')
    const configure = vi.mocked(configureDiffusion)
    vi.mocked(getDiffusionPaths).mockResolvedValueOnce({
      videosDir: '/Users/me/Movies/Atomic/',
    } as Awaited<ReturnType<typeof getDiffusionPaths>>)
    useVideoSetting.setState({ outputDir: '/Users/me/Movies/Old' })
    render(<Component />)
    open.mockResolvedValueOnce('/Users/me/Movies/Atomic')
    await act(async () => {
      await userEvent.click(
        screen.getByRole('button', { name: 'settings:media.changeVideoFolder' })
      )
    })
    expect(useVideoSetting.getState().outputDir).toBeNull()
    expect(configure.mock.calls.at(-1)?.[0]).not.toHaveProperty('videoOutputDir')

    // The core falls back to the default folder when it cannot create the
    // chosen one; the page notices in the status and puts the old choice back.
    useVideoSetting.setState({ outputDir: '/Users/me/Movies/Old' })
    configure.mockImplementation(async () =>
      makeStatus({ idleUnloadSecs: 0, videoOutputDir: '/data/videos' })
    )
    open.mockResolvedValueOnce('/Volumes/Gone/Atomic')
    await act(async () => {
      await userEvent.click(
        screen.getByRole('button', { name: 'settings:media.changeVideoFolder' })
      )
    })
    expect(useVideoSetting.getState().outputDir).toBe('/Users/me/Movies/Old')
    const { toast } = await import('sonner')
    expect(toast.error).toHaveBeenCalledWith('settings:media.changeFailed')
  })

  it('shows a saved timeout outside the current presets instead of Never', () => {
    useImageSetting.setState({ idleUnloadMinutes: 7 })
    render(<Component />)
    const idle = screen.getByRole('button', { name: 'settings:media.idleUnload' })
    expect(idle).toHaveTextContent('settings:media.idleMinutes')
  })

  it('applies keep-loaded to the plugin idle timer and disables the idle picker', async () => {
    render(<Component />)
    const idle = screen.getByText('settings:media.idleMinutes').closest('button')!
    expect(idle).toBeEnabled()

    await act(async () => {
      await userEvent.click(screen.getAllByRole('switch')[0])
    })

    expect(useImageSetting.getState().keepModelLoaded).toBe(true)
    expect(screen.getByText('settings:media.idleMinutes').closest('button')).toBeDisabled()
    await waitFor(() =>
      expect(useImageGenerationStore.getState().status?.idleUnloadSecs).toBe(0)
    )
  })

  it('resets the residency settings to their defaults and keeps the folder', async () => {
    useImageSetting.setState({
      keepModelLoaded: true,
      idleUnloadMinutes: 60,
      evictChatModel: 'always',
      engineOverride: 'sd-cpp',
      outputDir: '/Users/me/Pictures/Atomic',
    })
    render(<Component />)
    await act(async () => {
      await userEvent.click(screen.getByText('common:reset'))
    })
    expect(useImageSetting.getState()).toMatchObject({
      keepModelLoaded: false,
      idleUnloadMinutes: 10,
      evictChatModel: 'whenNeeded',
      engineOverride: 'auto',
      outputDir: '/Users/me/Pictures/Atomic',
    })
    // The configure that applies the defaults sends the folder along, or the
    // core would drop it.
    const { configureDiffusion } = await import('@/lib/diffusion/config')
    await waitFor(() =>
      expect(vi.mocked(configureDiffusion).mock.calls.at(-1)?.[0]).toEqual({
        idleUnloadSecs: 600,
        outputDir: '/Users/me/Pictures/Atomic',
      })
    )
  })
})
