import { mockHfModelMetadata } from '@/test/hf-model-metadata'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The real download store, not a stub: the row's downloading and resumable
// state is what the cancel test reads back.
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { useModelProvider } from '@/hooks/useModelProvider'
import { seedServiceHub } from '@/test/service-hub'
import type { CatalogModel } from '@/services/models/types'
import { DefaultModelSetupService } from '@/services/model-setup/default'
import type {
  CompatibilityVerdict,
  PrismCatalog,
  PrismFamiliesResponse,
} from '@/services/model-setup/types'
import { useModelCompatibilityStore } from '@/stores/model-compatibility-store'

const mocks = vi.hoisted(() => ({
  pullModelWithMetadata: vi.fn<(...args: unknown[]) => Promise<void>>(),
  switchToModel: vi.fn(() => Promise.resolve()),
  toastError: vi.fn(),
  checkCompatibility: vi.fn(),
  prismCatalog: vi.fn(),
  installPrismBuild: vi.fn(),
  activatePrismBuild: vi.fn(),
  deleteModel: vi.fn(),
  abortDownload: vi.fn(),
  getProviders: vi.fn(),
  navigate: vi.fn(),
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => {}),
}))

vi.mock('@/utils/switchModel', () => ({
  switchToModel: mocks.switchToModel,
}))

vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }))

vi.mock('@/i18n', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
}))

vi.mock('@/hooks/useGeneralSetting', () => ({
  // `getState` too: a resume reads the token at the click.
  useGeneralSetting: Object.assign(
    (selector: (state: { huggingfaceToken: string }) => unknown) =>
      selector({ huggingfaceToken: '' }),
    { getState: () => ({ huggingfaceToken: '' }) }
  ),
}))

import { ModelDownloadAction } from '../ModelDownloadAction'

const variant = {
  model_id: 'Qwen3.8-27B-Q8_0',
  path: 'https://example.test/Qwen3.8-27B-Q8_0.gguf',
}

const model = {
  model_name: 'AtomicChat/Qwen3.8-27B-GGUF',
  developer: 'AtomicChat',
  quants: [variant],
} as unknown as CatalogModel

const downloadButton = () =>
  screen.getByRole('button', { name: 'hub:download' })

describe('ModelDownloadAction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.pullModelWithMetadata.mockResolvedValue(undefined)
    useDownloadStore.setState({
      downloads: {},
      localDownloadingModels: new Set(),
      resumableDownloads: new Set(),
      downloadOriginByModelId: {},
    })
    useModelProvider.setState({
      providers: [],
      selectedProvider: '',
      selectedModel: null,
    })
    seedServiceHub({
      models: { pullModelWithMetadata: mocks.pullModelWithMetadata } as never,
    })
  })

  it('offers Download as the primary action, like "New chat" beside it', () => {
    render(<ModelDownloadAction variant={variant} model={model} asButton />)

    expect(downloadButton()).toHaveAttribute('data-variant', 'default')
  })

  it('sends a downloaded decision GGUF to the Decision category instead of a chat', () => {
    useModelProvider.setState({
      providers: [
        {
          provider: 'llamacpp-upstream',
          models: [{ id: 'Qwen3.8-27B-Q8_0', decision: true }],
        },
      ] as never,
    })
    render(<ModelDownloadAction variant={variant} model={model} asButton />)

    expect(screen.queryByRole('button', { name: 'hub:newChat' })).toBeNull()
    fireEvent.click(
      screen.getByRole('button', { name: 'hub:useAsDecisionModel' })
    )

    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/hub/',
      search: {
        category: 'decision',
        model: 'llamacpp:Qwen3.8-27B-Q8_0',
      },
    })
    expect(mocks.switchToModel).not.toHaveBeenCalled()
  })

  it('downloads a variant without selecting or starting it', () => {
    const selectedModel = {
      id: 'already-selected',
      capabilities: [],
      settings: {},
    } as Model
    useModelProvider.setState({
      selectedProvider: 'openai',
      selectedModel,
    })
    render(<ModelDownloadAction variant={variant} model={model} asButton />)

    fireEvent.click(downloadButton())

    expect(mocks.pullModelWithMetadata).toHaveBeenCalled()
    expect(useModelProvider.getState().selectedProvider).toBe('openai')
    expect(useModelProvider.getState().selectedModel).toBe(selectedModel)
    expect(mocks.switchToModel).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('warns before downloading a variant too large for the device', async () => {
    render(
      <ModelDownloadAction
        variant={variant}
        model={model}
        asButton
        warnTooLarge
      />
    )

    // The button is live, not disabled: the fit estimate is a guess.
    expect(downloadButton()).toBeEnabled()
    fireEvent.click(downloadButton())

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('hub:tooLargeTitle')
    expect(dialog).toHaveTextContent('hub:tooLargeDescription')
    expect(mocks.pullModelWithMetadata).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'hub:downloadAnyway' }))

    expect(mocks.pullModelWithMetadata).toHaveBeenCalledWith(
      'Qwen3.8-27B-Q8_0',
      'https://example.test/Qwen3.8-27B-Q8_0.gguf',
      undefined,
      '',
      true,
      false
    )
  })

  it('downloads nothing when the warning is cancelled', async () => {
    render(
      <ModelDownloadAction
        variant={variant}
        model={model}
        asButton
        warnTooLarge
      />
    )

    fireEvent.click(downloadButton())
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'common:cancel' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(mocks.pullModelWithMetadata).not.toHaveBeenCalled()
  })

  it('reports a storage 403 under the same toast ID as the transfer event', async () => {
    mocks.pullModelWithMetadata.mockRejectedValueOnce(
      new Error('HTTP status 403 Forbidden, <Error><Code>AccessDenied</Code></Error>')
    )
    render(<ModelDownloadAction variant={variant} model={model} asButton />)
    fireEvent.click(downloadButton())
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith('hub:downloadFailed', {
        id: `download-forbidden-${variant.model_id}`,
        description: 'hub:downloadForbidden',
      })
    )
    expect(useDownloadStore.getState().resumableDownloads.has(variant.model_id)).toBe(false)
  })

  it('does not show a failure toast when an intentional cancel rejects the pull', async () => {
    mocks.pullModelWithMetadata.mockRejectedValueOnce(
      new Error('Download cancelled')
    )
    render(<ModelDownloadAction variant={variant} model={model} asButton />)

    fireEvent.click(downloadButton())

    await waitFor(() => expect(mocks.pullModelWithMetadata).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.toastError).not.toHaveBeenCalled()
    // Silent, but not stuck: the row is back on "Download" rather than a
    // dead progress button, and the partial file is kept for a resume.
    await waitFor(() => expect(downloadButton()).toBeEnabled())
    expect(
      screen.queryByRole('button', { name: 'common:cancelDownload' })
    ).toBeNull()
    const downloads = useDownloadStore.getState()
    expect(downloads.localDownloadingModels.has(variant.model_id)).toBe(false)
    expect(downloads.downloadOriginByModelId[variant.model_id]).toBeUndefined()
    expect(downloads.resumableDownloads.has(variant.model_id)).toBe(true)
  })

  it.each(['active', 'paused', 'interrupted'])(
    'keeps the original id for a %s Muse transfer on the shared GGUF card',
    (state) => {
      const id = 'AtomicChat/Muse-Glimmer-1.5-30B-GSQ-RCO-7460M-IQ2_XXS_XS'
      const repo = 'AtomicChat/Muse-Glimmer-1.5-30B-GGUF'
      const path = 'https://example.test/muse.gguf'
      seedServiceHub({
        models: {
          pullModelWithMetadata: mocks.pullModelWithMetadata,
          abortDownload: mocks.abortDownload,
        } as never,
      })
      useDownloadStore.setState({
        localDownloadingModels: new Set(state === 'interrupted' ? [] : [id]),
        downloadOriginByModelId: { [id]: repo },
        pausedDownloads: new Set(state === 'paused' ? [id] : []),
        resumableDownloads: new Set(state === 'interrupted' ? [id] : []),
        resumeParams: { [id]: { modelPath: path } },
      })
      const { unmount } = render(
        <ModelDownloadAction
          variant={{ model_id: id.replace('1.5', '1_5'), path }}
          model={{ ...model, model_name: repo }}
          asButton
        />
      )
      try {
        if (state === 'active') {
          fireEvent.click(screen.getByRole('button', { name: 'common:cancelDownload' }))
          expect(mocks.abortDownload).toHaveBeenCalledWith(id)
          expect(mocks.pullModelWithMetadata).not.toHaveBeenCalled()
        } else {
          const name = state === 'paused' ? 'common:resumeDownload' : 'hub:download'
          fireEvent.click(screen.getByRole('button', { name }))
          expect(mocks.pullModelWithMetadata).toHaveBeenCalledOnce()
          expect(mocks.pullModelWithMetadata.mock.calls[0].slice(0, 6)).toEqual([
            id, path, undefined, '', true, true,
          ])
        }
      } finally {
        unmount()
        useDownloadStore.setState({ pausedDownloads: new Set(), resumeParams: {} })
      }
    }
  )

  it('offers Resume for a paused download instead of Cancel, and resumes it', () => {
    const id = variant.model_id
    useDownloadStore.setState({
      downloads: {
        [id]: {
          id,
          name: id,
          progress: 0.3,
          current: 3,
          total: 10,
          speed: { bytesPerSecond: 0, atBytes: 3, atTime: 0 },
        },
      },
      // Also how a download a quit cut off comes back after the relaunch.
      pausedDownloads: new Set([id]),
      resumeParams: { [id]: { modelPath: variant.path } },
    })
    try {
      render(<ModelDownloadAction variant={variant} model={model} asButton />)

      expect(
        screen.queryByRole('button', { name: 'common:cancelDownload' })
      ).toBeNull()
      const resume = screen.getByRole('button', {
        name: 'common:resumeDownload',
      })
      expect(resume).toHaveTextContent('30%')

      fireEvent.click(resume)

      expect(mocks.pullModelWithMetadata).toHaveBeenCalledWith(
        id,
        variant.path,
        undefined,
        '',
        true,
        true,
        {}
      )
      expect(useDownloadStore.getState().pausedDownloads.has(id)).toBe(false)
    } finally {
      useDownloadStore.setState({
        pausedDownloads: new Set(),
        resumeParams: {},
      })
    }
  })

  describe('a file only PrismML runs', () => {
    const bonsai = {
      model_id: 'Bonsai-8B-PQ2_0',
      path: 'https://huggingface.co/prism-ml/Bonsai-8B-gguf/resolve/main/Bonsai-8B-PQ2_0.gguf',
    }
    const bonsaiModel = {
      model_name: 'prism-ml/Bonsai-8B-gguf',
      developer: 'prism-ml',
      quants: [bonsai],
    } as unknown as CatalogModel
    /** The id the Bonsai file registers under. */
    const prismId = 'prism-ml/Bonsai-8B-PQ2_0'
    const pinned = (file: string) =>
      `https://huggingface.co/prism-ml/Bonsai-8B-gguf/resolve/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/${file}`
    const verdict = (
      outcome: CompatibilityVerdict['outcome'],
      provider: string | null = 'atomic-prism'
    ): CompatibilityVerdict => ({
      outcome,
      provider,
      requires: [],
      evidence: 'rules',
      rules_version: 1,
      reason: 'needs PQ2_0',
    })
    const families: PrismFamiliesResponse = {
      rules_version: 1,
      families: [
        {
          id: 'bonsai-8b',
          title: 'Bonsai 8B',
          repo: 'prism-ml/Bonsai-8B-gguf',
          revision: 'a'.repeat(40),
          files: [
            {
              file: 'Bonsai-8B-PQ2_0.gguf',
              size: 100,
              sha256: 'a'.repeat(64),
              treatment: 'prism_required',
              default: true,
            },
          ],
          projectors: [
            {
              file: 'mmproj-Q8_0.gguf',
              size: 10,
              sha256: 'c'.repeat(64),
              default: true,
            },
          ],
        },
      ],
    }
    const prismBuild = {
      version: 'prism-b9000-abcdef0',
      backend: 'macos-arm64',
    }
    const catalog = (installed: boolean): PrismCatalog => ({
      installed: installed ? [prismBuild] : [],
      available: [prismBuild],
      recommended: 'prism-b9000-abcdef0/macos-arm64',
      releases: [
        {
          tag: prismBuild.version,
          variants: [{ id: prismBuild.backend, size: 20 }],
        },
      ],
    })

    /** The verdicts: the Hub row's, the plan's, and the one on the file on disk. */
    let rowVerdict: CompatibilityVerdict
    let planVerdict: CompatibilityVerdict
    let diskVerdict: CompatibilityVerdict

    class FakeService extends DefaultModelSetupService {
      override isSupported() {
        return true
      }
      override checkCompatibility = mocks.checkCompatibility
      override families = async () => families
      override prismCatalog = mocks.prismCatalog
      override diskAvailable = async () => null
      override installPrismBuild = mocks.installPrismBuild
      override activatePrismBuild = mocks.activatePrismBuild
    }

    beforeEach(() => {
      mockHfModelMetadata(families.families)
      useModelCompatibilityStore.setState({ verdicts: {} })
      rowVerdict = verdict('compatible', null)
      planVerdict = verdict('engine_required')
      diskVerdict = verdict('compatible')
      mocks.checkCompatibility.mockImplementation(
        async (request: { model_id?: string; inspect_remote?: boolean }) =>
          request.model_id
            ? diskVerdict
            : request.inspect_remote
              ? planVerdict
              : rowVerdict
      )
      mocks.prismCatalog.mockResolvedValue(catalog(false))
      mocks.installPrismBuild.mockResolvedValue(undefined)
      mocks.activatePrismBuild.mockResolvedValue(undefined)
      mocks.deleteModel.mockResolvedValue(undefined)
      mocks.abortDownload.mockResolvedValue(undefined)
      mocks.getProviders.mockResolvedValue([])
      seedServiceHub({
        models: {
          pullModelWithMetadata: mocks.pullModelWithMetadata,
          deleteModel: mocks.deleteModel,
          abortDownload: mocks.abortDownload,
        } as never,
        providers: { getProviders: mocks.getProviders } as never,
        modelSetup: new FakeService(),
      })
    })

    /** The row's verdict as the Hub already asked it. */
    const known = (outcome: CompatibilityVerdict['outcome']) =>
      useModelCompatibilityStore.setState({
        verdicts: { [bonsai.path]: verdict(outcome) },
      })

    it('is marked "Requires PrismML" and opens the setup when the engine is missing', async () => {
      known('engine_required')
      render(
        <ModelDownloadAction variant={bonsai} model={bonsaiModel} asButton />
      )

      expect(screen.getByTestId('requires-prism-badge')).toHaveTextContent(
        'hub:prismRequired'
      )
      fireEvent.click(downloadButton())

      expect(await screen.findByTestId('model-setup-sheet')).toBeInTheDocument()
      expect(mocks.pullModelWithMetadata).not.toHaveBeenCalled()
      expect(mocks.installPrismBuild).not.toHaveBeenCalled()
    })

    it('installs and downloads nothing when the core has no build for the file', async () => {
      known('engine_required')
      planVerdict = { ...verdict('engine_required'), requires: ['pq2_0'] }
      mocks.prismCatalog.mockRejectedValue({
        code: 'BACKEND_BUILD_UNAVAILABLE',
        message: 'No engine build this machine can run meets the model file',
      })
      render(
        <ModelDownloadAction variant={bonsai} model={bonsaiModel} asButton />
      )
      fireEvent.click(downloadButton())

      expect(
        await screen.findByText('hub:prismBlocker_no_engine_build')
      ).toBeInTheDocument()
      expect(mocks.prismCatalog).toHaveBeenCalledWith({ requires: ['pq2_0'] })
      expect(screen.getByTestId('model-setup-start')).toBeDisabled()
      fireEvent.click(screen.getByTestId('model-setup-start'))
      expect(mocks.installPrismBuild).not.toHaveBeenCalled()
      expect(mocks.pullModelWithMetadata).not.toHaveBeenCalled()
    })

    it('asks the core on click when the verdict has not arrived yet', async () => {
      rowVerdict = verdict('engine_required')
      render(
        <ModelDownloadAction variant={bonsai} model={bonsaiModel} asButton />
      )
      fireEvent.click(downloadButton())

      expect(await screen.findByTestId('model-setup-sheet')).toBeInTheDocument()
      expect(mocks.checkCompatibility).toHaveBeenCalledWith({
        repo: 'prism-ml/Bonsai-8B-gguf',
        file: 'Bonsai-8B-PQ2_0.gguf',
        revision: 'main',
        provider: 'llamacpp-upstream',
      })
      expect(mocks.pullModelWithMetadata).not.toHaveBeenCalled()
    })

    it('refuses a file no engine runs and names the replacement', async () => {
      useModelCompatibilityStore.setState({
        verdicts: {
          [bonsai.path]: {
            ...verdict('legacy_artifact', null),
            replacement: 'Bonsai-8B-PQ2_0-v2.gguf',
          },
        },
      })
      render(
        <ModelDownloadAction variant={bonsai} model={bonsaiModel} asButton />
      )
      expect(screen.queryByTestId('requires-prism-badge')).toBeNull()
      fireEvent.click(downloadButton())

      await waitFor(() =>
        expect(mocks.toastError).toHaveBeenCalledWith('hub:prismRefusedTitle', {
          description: 'hub:prismRefusedReplacement',
        })
      )
      expect(mocks.pullModelWithMetadata).not.toHaveBeenCalled()
    })

    it('downloads shared Atomic Engine weights without applying a llama.cpp verdict', async () => {
      const repo = 'AtomicChat/Qwen4-35B-A3B-GGUF'
      const id = 'AtomicChat/Qwen4-35B-A3B-AD-IQ2_XS'
      const path = 'https://huggingface.co/' + repo + '/resolve/main/Qwen4-35B-A3B-AD-IQ2_XS.gguf'
      rowVerdict = verdict('unsupported')
      render(<ModelDownloadAction asButton downloadOnly variant={{ model_id: id, path }}
        model={{ ...bonsaiModel, model_name: repo, developer: 'AtomicChat' }} />)
      fireEvent.click(downloadButton())
      await waitFor(() => expect(mocks.pullModelWithMetadata).toHaveBeenCalledWith(
        id, path, undefined, '', true, false))
      expect(mocks.checkCompatibility).not.toHaveBeenCalled()
      expect(screen.queryByTestId('model-setup-sheet')).toBeNull()
    })

    it('downloads as before when any llama.cpp runs the file', async () => {
      render(
        <ModelDownloadAction variant={bonsai} model={bonsaiModel} asButton />
      )
      fireEvent.click(downloadButton())

      await waitFor(() =>
        expect(mocks.pullModelWithMetadata).toHaveBeenCalledWith(
          'Bonsai-8B-PQ2_0',
          bonsai.path,
          undefined,
          '',
          true,
          false
        )
      )
      expect(screen.queryByTestId('model-setup-sheet')).toBeNull()
    })

    it("downloads under PrismML with the app's own downloader when the build is installed, and keeps a file PrismML runs", async () => {
      known('compatible')
      planVerdict = verdict('compatible')
      mocks.prismCatalog.mockResolvedValue(catalog(true))
      render(
        <ModelDownloadAction variant={bonsai} model={bonsaiModel} asButton />
      )
      fireEvent.click(downloadButton())

      await waitFor(() =>
        expect(mocks.pullModelWithMetadata).toHaveBeenCalledWith(
          prismId,
          pinned('Bonsai-8B-PQ2_0.gguf'),
          pinned('mmproj-Q8_0.gguf'),
          '',
          true,
          false,
          {
            provider: 'atomic-prism',
            modelSha256: 'a'.repeat(64),
            modelSize: 100,
            mmprojSha256: 'c'.repeat(64),
            mmprojSize: 10,
          }
        )
      )
      await waitFor(() =>
        expect(mocks.checkCompatibility).toHaveBeenCalledWith({
          model_id: prismId,
          provider: 'atomic-prism',
        })
      )
      expect(screen.queryByTestId('model-setup-sheet')).toBeNull()
      expect(mocks.installPrismBuild).not.toHaveBeenCalled()
      expect(mocks.activatePrismBuild).not.toHaveBeenCalled()
      expect(mocks.deleteModel).not.toHaveBeenCalled()
    })

    it('removes a downloaded file PrismML cannot run, so it is not listed, and says why', async () => {
      known('compatible')
      planVerdict = verdict('compatible')
      mocks.prismCatalog.mockResolvedValue(catalog(true))
      diskVerdict = {
        ...verdict('engine_required', 'llamacpp-upstream'),
        reason: 'The header names another packing.',
      }
      // The import lists the model, as the providers' refresh after a download does.
      mocks.pullModelWithMetadata.mockImplementationOnce(async () => {
        useModelProvider.setState({
          providers: [
            {
              provider: 'atomic-prism',
              settings: [],
              models: [{ id: prismId }],
            } as never,
          ],
        })
      })
      mocks.getProviders.mockResolvedValue([
        { provider: 'atomic-prism', settings: [], models: [{ id: prismId }] },
      ])
      render(
        <ModelDownloadAction variant={bonsai} model={bonsaiModel} asButton />
      )
      fireEvent.click(downloadButton())

      await waitFor(() =>
        expect(mocks.deleteModel).toHaveBeenCalledWith(prismId, 'atomic-prism')
      )
      await waitFor(() =>
        expect(mocks.toastError).toHaveBeenCalledWith(
          'hub:prismModelRejected',
          { description: 'The header names another packing.' }
        )
      )
      const listed = useModelProvider
        .getState()
        .providers.flatMap((provider) => provider.models.map((m) => m.id))
      expect(listed).not.toContain(prismId)
    })

    it('installs the engine, makes it active and only then downloads, from the sheet', async () => {
      known('engine_required')
      render(
        <ModelDownloadAction variant={bonsai} model={bonsaiModel} asButton />
      )
      fireEvent.click(downloadButton())
      const start = await screen.findByTestId('model-setup-start')
      await waitFor(() => expect(start).toBeEnabled())
      fireEvent.click(start)

      await waitFor(() =>
        expect(mocks.pullModelWithMetadata).toHaveBeenCalled()
      )
      expect(mocks.installPrismBuild).toHaveBeenCalledWith(
        expect.objectContaining(prismBuild),
        'engine-build-atomic-prism-prism-b9000-abcdef0'
      )
      expect(mocks.activatePrismBuild).toHaveBeenCalledWith(
        expect.objectContaining(prismBuild)
      )
      const [installed] = mocks.installPrismBuild.mock.invocationCallOrder
      const [activated] = mocks.activatePrismBuild.mock.invocationCallOrder
      const [pulled] = mocks.pullModelWithMetadata.mock.invocationCallOrder
      expect(installed).toBeLessThan(activated)
      expect(activated).toBeLessThan(pulled)
    })

    it('shows a refused engine install and downloads nothing', async () => {
      known('engine_required')
      mocks.installPrismBuild.mockRejectedValue({
        code: 'ENGINE_INSTALL_IN_PROGRESS',
        message: 'Another install of atomic-prism is running.',
      })
      render(
        <ModelDownloadAction variant={bonsai} model={bonsaiModel} asButton />
      )
      fireEvent.click(downloadButton())
      const start = await screen.findByTestId('model-setup-start')
      await waitFor(() => expect(start).toBeEnabled())
      fireEvent.click(start)

      await waitFor(() =>
        expect(mocks.toastError).toHaveBeenCalledWith('hub:downloadFailed', {
          description: 'Another install of atomic-prism is running.',
        })
      )
      expect(mocks.activatePrismBuild).not.toHaveBeenCalled()
      expect(mocks.pullModelWithMetadata).not.toHaveBeenCalled()
      expect(
        await screen.findByRole('button', { name: 'hub:download' })
      ).toBeEnabled()
    })

    /** Opens the sheet, turns image support off and starts the setup. */
    const startWithoutImageSupport = async () => {
      fireEvent.click(downloadButton())
      fireEvent.click(await screen.findByTestId('model-setup-vision'))
      await waitFor(() =>
        expect(screen.queryByText(/mmproj-Q8_0\.gguf/)).toBeNull()
      )
      fireEvent.click(screen.getByTestId('model-setup-start'))
    }

    // Atomic-Chat #346: the retry turned image support back on.
    it('keeps image support off in the sheet of a retry after a failed engine install', async () => {
      known('engine_required')
      mocks.installPrismBuild.mockRejectedValueOnce({
        code: 'ENGINE_INSTALL_FAILED',
        message: 'Could not install the engine.',
      })
      render(
        <ModelDownloadAction variant={bonsai} model={bonsaiModel} asButton />
      )
      await startWithoutImageSupport()
      await waitFor(() =>
        expect(mocks.toastError).toHaveBeenCalledWith('hub:downloadFailed', {
          description: 'Could not install the engine.',
        })
      )

      fireEvent.click(
        await screen.findByRole('button', { name: 'hub:download' })
      )
      expect(await screen.findByTestId('model-setup-vision')).not.toBeChecked()
      const start = screen.getByTestId('model-setup-start')
      await waitFor(() => expect(start).toBeEnabled())
      fireEvent.click(start)

      await waitFor(() =>
        expect(mocks.pullModelWithMetadata).toHaveBeenCalled()
      )
      expect(mocks.pullModelWithMetadata.mock.calls[0]?.[2]).toBeUndefined()
    })

    it('leaves image support out of a retry that starts without the sheet', async () => {
      known('engine_required')
      mocks.pullModelWithMetadata.mockRejectedValueOnce(new Error('offline'))
      render(
        <ModelDownloadAction variant={bonsai} model={bonsaiModel} asButton />
      )
      await startWithoutImageSupport()
      await waitFor(() =>
        expect(mocks.toastError).toHaveBeenCalledWith(
          'hub:downloadFailed',
          expect.anything()
        )
      )
      // The engine went in: the retry is only a download, with no sheet.
      planVerdict = verdict('compatible')
      mocks.prismCatalog.mockResolvedValue(catalog(true))

      fireEvent.click(
        await screen.findByRole('button', { name: 'hub:download' })
      )

      await waitFor(() =>
        expect(mocks.pullModelWithMetadata).toHaveBeenCalledTimes(2)
      )
      expect(mocks.pullModelWithMetadata.mock.calls[1]?.[2]).toBeUndefined()
      expect(screen.queryByTestId('model-setup-sheet')).toBeNull()
    })

    it('keeps following a running Bonsai download when the verdict is forgotten', async () => {
      // A new core generation cleared the verdicts; the download goes on.
      useDownloadStore.setState({
        localDownloadingModels: new Set([prismId]),
      })
      render(
        <ModelDownloadAction variant={bonsai} model={bonsaiModel} asButton />
      )

      fireEvent.click(
        screen.getByRole('button', { name: 'common:cancelDownload' })
      )

      await waitFor(() =>
        expect(mocks.abortDownload).toHaveBeenCalledWith(prismId)
      )
      expect(screen.queryByRole('button', { name: 'hub:download' })).toBeNull()
    })

    it('cancels a running Bonsai download from the row, like any download', async () => {
      known('compatible')
      useDownloadStore.setState({
        localDownloadingModels: new Set([prismId]),
      })
      render(
        <ModelDownloadAction variant={bonsai} model={bonsaiModel} asButton />
      )

      fireEvent.click(
        screen.getByRole('button', { name: 'common:cancelDownload' })
      )

      await waitFor(() =>
        expect(mocks.abortDownload).toHaveBeenCalledWith(prismId)
      )
      expect(useDownloadStore.getState().resumableDownloads.has(prismId)).toBe(
        true
      )
    })
  })
})
