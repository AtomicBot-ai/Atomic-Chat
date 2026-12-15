import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DownloadEvent } from '@janhq/core'
import { Toaster, toast } from 'sonner'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { useModelProvider } from '@/hooks/useModelProvider'

const splash = vi.hoisted(() => ({
  list: vi.fn(),
  getProviders: vi.fn(),
  jobChanged: undefined as ((event: { payload: unknown }) => void) | undefined,
}))
vi.mock('@/services/splash/install', async (original) => ({
  ...(await original<typeof import('@/services/splash/install')>()),
  collectUnusedSplashDrafts: vi.fn(),
  listSplashJobs: splash.list,
}))
vi.mock('@tauri-apps/api/event', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/event')>()),
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    if (name === 'atomic-splash-job-changed') splash.jobChanged = handler
    return () => {
      if (splash.jobChanged === handler) splash.jobChanged = undefined
    }
  }),
}))

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@/hooks/useServiceHub', () => {
  const serviceHub = {
    models: () => ({ abortDownload: vi.fn() }),
    providers: () => ({ getProviders: splash.getProviders }),
  }
  return { useServiceHub: () => serviceHub, getServiceHub: () => serviceHub }
})
// One object for every render: the component mirrors it into state from an
// effect keyed on its identity.
const appUpdater = vi.hoisted(() => ({
  updateState: {
    isDownloading: false,
    downloadProgress: 0,
    downloadedBytes: 0,
    totalBytes: 0,
  },
}))
vi.mock('@/hooks/useAppUpdater', () => ({ useAppUpdater: () => appUpdater }))
vi.mock('@/containers/downloads/DownloadPanel', () => ({
  DownloadPanel: () => null,
}))
vi.mock('@/lib/telemetry-queue', () => ({ queuedCapture: vi.fn() }))
vi.mock('@/lib/sentry', () => ({ captureHandledError: vi.fn() }))

import { DownloadManagement } from '../DownloadManegement'

const TASK = 'diffusion-model-flux_1_q4_k_m'
const FINISHING = 'images:download.finishingModel'

// The real sonner toaster: the assertions are on what the user sees.
const renderWithToaster = () =>
  render(
    <>
      <Toaster />
      <DownloadManagement />
    </>
  )

describe('DownloadManagement — the "verifying…" toast', () => {
  const handlers = new Map<string, Set<(payload: unknown) => void>>()
  const emit = (name: string, payload: unknown) =>
    handlers.get(name)?.forEach((handler) => handler(payload))

  beforeEach(() => {
    handlers.clear()
    const core = ((
      globalThis as unknown as { core?: Record<string, unknown> }
    ).core ??= {})
    core.events = {
      on: (name: string, handler: (payload: unknown) => void) => {
        if (!handlers.has(name)) handlers.set(name, new Set())
        handlers.get(name)!.add(handler)
      },
      off: (name: string, handler: (payload: unknown) => void) => {
        handlers.get(name)?.delete(handler)
      },
      emit,
    }
  })

  afterEach(() => {
    vi.useRealTimers()
    toast.dismiss()
    delete (globalThis as unknown as { core: Record<string, unknown> }).core
      .events
  })

  it('opens without a timeout for an image model, so something must close it', () => {
    vi.useFakeTimers()
    renderWithToaster()
    act(() =>
      emit(DownloadEvent.onModelValidationStarted, {
        modelId: TASK,
        downloadType: 'Model',
      })
    )
    // sonner hands the toast to <Toaster /> on the next macrotask.
    act(() => vi.advanceTimersByTime(0))
    expect(screen.getByText(FINISHING)).toBeInTheDocument()

    // Well past sonner's default lifetime: only a terminal event closes it.
    act(() => vi.advanceTimersByTime(60_000))
    expect(screen.getByText(FINISHING)).toBeInTheDocument()
  })

  it('shows only the Splash job validation and closes it when the job finishes', async () => {
    const id = '00000000-0000-4000-8000-000000000001'
    const draft = 'f'.repeat(64)
    const task = `splash-${id}`
    const previous = useModelProvider.getState().providers
    useModelProvider.setState({ providers: [{ provider: 'splash' } as ModelProvider] })
    splash.list.mockResolvedValue([{ id, draft_key: draft, phase: 'transferring', running: true }])
    try {
      await act(async () => { renderWithToaster() })
      act(() => {
        emit(DownloadEvent.onModelValidationStarted, { modelId: draft, downloadType: 'Model' })
        emit(DownloadEvent.onModelValidationStarted, { modelId: task, downloadType: 'Model' })
      })
      const verifyingFiles = 'hub:splash.verifyingFiles'
      expect(await screen.findByText(verifyingFiles)).toBeVisible()
      expect(screen.queryByText('common:toast.modelValidationStarted.title')).not.toBeInTheDocument()

      act(() => emit(DownloadEvent.onFileDownloadSuccess, { modelId: task, downloadType: 'Model' }))
      await waitFor(() => expect(screen.queryByText(verifyingFiles)).not.toBeInTheDocument())
    } finally {
      act(() => useModelProvider.setState({ providers: previous }))
    }
  })

  it('refreshes Splash bindings for an installation that finished after the webview lost its reply', async () => {
    const previous = useModelProvider.getState().providers
    const published = {
      model_id: 'atomic/fixture-text-adapter',
      variant_id: 'fixture-text-adapter',
      owner: { provider: 'llamacpp-upstream', model_id: 'atomic-splash-fixture-text', variant_id: 'fixture' },
    }
    const launchId = 'splash-binding:' + 'a'.repeat(64)
    useModelProvider.setState({ providers: [{ provider: 'splash', models: [], settings: [] } as ModelProvider] })
    splash.list.mockResolvedValue([{ ...published, phase: 'installed', running: false }])
    splash.getProviders.mockResolvedValue([{
      provider: 'splash', settings: [], models: [{ id: launchId, splash: { ...published, launch_id: launchId } }],
    }])
    try {
      await act(async () => { renderWithToaster() })
      expect(splash.getProviders).toHaveBeenCalledTimes(1)
      expect(useModelProvider.getState().providers.find(({ provider }) => provider === 'splash')?.models)
        .toEqual([expect.objectContaining({ id: launchId })])
    } finally {
      act(() => useModelProvider.setState({ providers: previous }))
    }
  })

  it.each(['preparing', 'installed'] as const)('closes the Splash validation toast when the native job advances to %s without a download reply', async (phase) => {
    const id = '00000000-0000-4000-8000-000000000002'
    const modelId = `splash-${id}`
    const binding = { model_id: 'atomic/fixture', variant_id: 'fixture' }
    const previous = useModelProvider.getState().providers
    useModelProvider.setState({
      providers: [{ provider: 'splash', models: [{ id: 'fixture', splash: binding }] } as ModelProvider],
    })
    splash.list.mockResolvedValue([{ id, phase: 'transferring', running: true }])
    const loading = vi.spyOn(toast, 'loading')
    try {
      await act(async () => { renderWithToaster() })
      const startValidation = () =>
        emit(DownloadEvent.onModelValidationStarted, { modelId, downloadType: 'Model' })
      act(startValidation)
      const verifyingFiles = 'hub:splash.verifyingFiles'
      expect(await screen.findByText(verifyingFiles)).toBeVisible()

      act(() => splash.jobChanged?.({ payload: { id, phase, running: phase === 'preparing', ...binding } }))
      await waitFor(() => expect(screen.queryByText(verifyingFiles)).not.toBeInTheDocument())

      act(startValidation)
      expect(loading).toHaveBeenCalledTimes(1)
    } finally {
      loading.mockRestore()
      act(() => useModelProvider.setState({ providers: previous }))
    }
  })

  it.each([
    'Remote file changed: expected 8 bytes, server reports 6 bytes.',
    'Server rejected the saved download offset 6: HTTP 416.',
  ])(
    'explains a changed artifact and keeps it resumable (%s)',
    async (error) => {
      renderWithToaster()
      act(() =>
        emit(DownloadEvent.onFileDownloadError, {
          modelId: TASK,
          downloadType: 'Model',
          error,
        })
      )
      expect(
        await screen.findByText('common:toast.downloadArtifactChanged.title')
      ).toBeVisible()
      expect(
        screen.getByText('common:toast.downloadArtifactChanged.description')
      ).toBeVisible()
      expect(useDownloadStore.getState().resumableDownloads.has(TASK)).toBe(
        true
      )
    }
  )

  it.each([
    ['<Error><Code>AccessDenied</Code></Error>', 'hub:downloadForbidden'],
    ['Access to model org/model is restricted.', 'hub:downloadGated'],
  ])('explains a 403 based on the server response (%s)', async (body, key) => {
    renderWithToaster()
    act(() =>
      emit(DownloadEvent.onFileDownloadError, {
        modelId: TASK,
        downloadType: 'Model',
        error: 'Failed to download: HTTP status 403 Forbidden, ' + body,
      })
    )
    expect(await screen.findByText(key)).toBeVisible()
    expect(screen.queryByText(/Accept model license/i)).toBeNull()
  })

  it('reports an unavailable identical mirror and keeps the original transfer resumable', async () => {
    renderWithToaster()
    act(() =>
      emit(DownloadEvent.onFileDownloadError, {
        modelId: TASK,
        downloadType: 'Model',
        error: 'HTTP status 403 Forbidden. No identical file on ModelScope',
      })
    )
    expect(await screen.findByText('hub:modelscopeUnavailable')).toBeVisible()
    expect(screen.queryByText('hub:downloadForbidden')).toBeNull()
    expect(useDownloadStore.getState().resumableDownloads.has(TASK)).toBe(true)
  })

  it('explains a restricted repository on HTTP 401 and links to Settings', async () => {
    renderWithToaster()
    act(() =>
      emit(DownloadEvent.onFileDownloadError, {
        modelId: TASK,
        error:
          'HTTP status 401 Unauthorized, Access to model org/repo is restricted.',
      })
    )
    expect(await screen.findByText('hub:downloadGated')).toBeVisible()
    expect(screen.getByText('settings:shortcuts.goToSettings')).toBeVisible()
  })

  it.each([
    '[disk_full] Not enough free disk space: 28.2 GB needed, 20.4 GB available',
    'Not enough free disk space to install the engine: 2.8 GB needed, 2.4 GB free.',
  ])(
    'offers the data folder setting for a model or engine space refusal (%s)',
    async (error) => {
      renderWithToaster()
      act(() =>
        emit(DownloadEvent.onFileDownloadError, { modelId: TASK, error })
      )
      expect(
        await screen.findByText('common:toast.downloadDiskFull.title')
      ).toBeVisible()
      expect(
        screen.getByText('hub:prismBlocker_insufficient_disk_space')
      ).toBeVisible()
      expect(
        screen.getByText('common:toast.downloadWontFit.changeFolder')
      ).toBeVisible()
    }
  )

  // The downloader's `[disk_fs_limit]`: a FAT32 drive with room to spare
  // still cannot store the file, so it must not read as a full disk.
  it('explains a FAT32 drive and offers to move the data folder', async () => {
    renderWithToaster()
    act(() =>
      emit(DownloadEvent.onFileDownloadError, {
        modelId: TASK,
        downloadType: 'Model',
        error:
          'Error: [disk_fs_limit] This file is 6.0 GB, but its drive is formatted as FAT32, which cannot store a file larger than 4 GB.',
      })
    )
    expect(
      await screen.findByText('common:toast.downloadFsLimit.title')
    ).toBeVisible()
    expect(
      screen.getByText('common:toast.downloadFsLimit.descriptionFailed')
    ).toBeVisible()
    expect(
      screen.getByText('common:toast.downloadWontFit.changeFolder')
    ).toBeVisible()
    expect(screen.queryByText('common:toast.downloadDiskFull.title')).toBeNull()
  })

  it.each([
    [
      'a transfer error',
      DownloadEvent.onFileDownloadError,
      { error: 'Failed to verify file integrity: Input/output error' },
    ],
    ['a stopped transfer', DownloadEvent.onFileDownloadStopped, {}],
    [
      'a failed integrity check',
      DownloadEvent.onModelValidationFailed,
      { error: 'Size verification failed.', reason: 'validation_failed' },
    ],
  ])('is closed by %s', async (_label, event, extra) => {
    renderWithToaster()
    act(() =>
      emit(DownloadEvent.onModelValidationStarted, {
        modelId: TASK,
        downloadType: 'Model',
      })
    )
    expect(await screen.findByText(FINISHING)).toBeInTheDocument()

    act(() => emit(event, { modelId: TASK, downloadType: 'Model', ...extra }))

    await waitFor(() =>
      expect(screen.queryByText(FINISHING)).not.toBeInTheDocument()
    )
  })
})
