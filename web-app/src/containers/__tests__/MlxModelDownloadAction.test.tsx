import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/i18n', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
const fetchHuggingFaceRepo = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => ({
    models: () => ({ fetchHuggingFaceRepo, abortDownload: vi.fn() }),
  }),
}))
const engine = vi.hoisted(() => ({ import: vi.fn() }))
vi.mock('@janhq/core', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  EngineManager: { instance: () => ({ get: () => engine }) },
}))
const mlxEngine = vi.hoisted(() => ({
  downloadWithMlxEngine: vi.fn((download: () => Promise<boolean>) =>
    download()
  ),
}))
vi.mock('@/lib/mlx-engine', () => mlxEngine)

import { useDownloadResults } from '@/hooks/useDownloadResults'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useMlxEngineInstallStore } from '@/services/engine-builds/mlx'
import type { CatalogModel } from '@/services/models/types'

import { MlxModelDownloadAction } from '../MlxModelDownloadAction'

const model = {
  model_name: 'mlx-community/Qwen3-4B-4bit',
  developer: 'mlx-community',
} as CatalogModel

const button = () =>
  document.querySelector('[data-test-id="hub-model-Qwen3-4B-4bit"]')

beforeEach(() => {
  vi.clearAllMocks()
  useDownloadResults.setState({ results: [] })
  localStorage.clear()
  useMlxEngineInstallStore.setState({ installing: false, progress: null })
  useDownloadStore.setState({
    downloads: {},
    localDownloadingModels: new Set(),
    resumableDownloads: new Set(),
  })
  useModelProvider.setState({ providers: [] })
})

describe('MlxModelDownloadAction', () => {
  it('downloads the model through the helper that adds a missing engine', async () => {
    fetchHuggingFaceRepo.mockResolvedValue({
      sha: 'a'.repeat(40),
      siblings: [{ rfilename: 'model.safetensors', size: 4 }],
    })
    engine.import.mockResolvedValue(undefined)
    render(<MlxModelDownloadAction model={model} />)

    await act(async () => {
      fireEvent.click(screen.getByText('hub:download'))
    })

    expect(mlxEngine.downloadWithMlxEngine).toHaveBeenCalledTimes(1)
    await expect(
      mlxEngine.downloadWithMlxEngine.mock.results[0].value
    ).resolves.toBe(true)
    expect(engine.import).toHaveBeenCalledWith(
      'Qwen3-4B-4bit',
      expect.objectContaining({
        modelPath:
          'https://huggingface.co/mlx-community/Qwen3-4B-4bit/resolve/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/model.safetensors',
      })
    )
  })

  it('remembers the exact MLX revision and a resumable request after a transfer failure', async () => {
    const revision = 'b'.repeat(40)
    fetchHuggingFaceRepo.mockResolvedValue({
      sha: revision, siblings: [{ rfilename: 'model.safetensors', size: 4 }],
    })
    engine.import.mockRejectedValueOnce(new Error('Connection lost'))
    render(<MlxModelDownloadAction model={{ ...model, revision }} />)
    await act(async () => {
      fireEvent.click(screen.getByText('hub:download'))
      await mlxEngine.downloadWithMlxEngine.mock.results[0].value
    })
    expect(useDownloadResults.getState().results[0]?.failure).toEqual({
      reason: 'network',
      target: { kind: 'mlx', repo: model.model_name, resume: true, revision },
    })
  })

  it('holds "New chat" for a downloaded model while the engine it runs on installs', () => {
    useModelProvider.setState({
      providers: [
        { provider: 'mlx', models: [{ id: 'Qwen3-4B-4bit' }] },
      ] as unknown as ModelProvider[],
    })
    useMlxEngineInstallStore.setState({ installing: true })
    render(<MlxModelDownloadAction model={model} />)

    expect(button()).toBeDisabled()
    expect(button()).toHaveAttribute(
      'title',
      'settings:mlxEngine.installingEngine'
    )

    act(() => useMlxEngineInstallStore.setState({ installing: false }))
    expect(button()).toBeEnabled()
    expect(button()).toHaveTextContent('hub:newChat')
  })
})
