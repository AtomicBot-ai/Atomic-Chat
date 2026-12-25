import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { recordFailure, useDownloadResults } from '@/hooks/useDownloadResults'
import { seedServiceHub } from '@/test/service-hub'
import { switchToModel } from '@/utils/switchModel'
import AgentModels from '../AgentModels'

vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@/utils/switchModel', () => ({
  switchToModel: vi.fn(),
  describeModelLoadFailure: () => ({
    title: 'Could not load',
    description: 'Not enough memory',
  }),
}))
vi.mock('@/containers/dialogs/AddCloudProviderDialog', () => ({
  AddCloudProviderDialog: () => <div>Cloud setup</div>,
}))
const recommended = vi.hoisted(() => ({ start: vi.fn() }))
vi.mock('@/hooks/useRecommendedDownloads', () => ({
  useRecommendedListDownloads: () => ({
    items: ['tools', 'general'].map((category) => ({
      repo: 'owner/' + category,
      title: category,
      model: { model_name: 'owner/' + category },
      categories: [category],
      variant: { model_id: category + '-Q4' },
      start: recommended.start,
    })),
  }),
}))
vi.mock('@/containers/RecommendedDownloadRow', () => ({
  RecommendedDownloadRow: ({
    item,
    onDownload,
  }: {
    item: { title: string }
    onDownload: () => void
  }) => <button onClick={onDownload}>Download {item.title}</button>,
}))

const provider = (name: string, extra: Partial<ModelProvider> = {}) =>
  ({
    provider: name,
    active: true,
    settings: [],
    models: [{ id: 'tool-model', capabilities: ['tools'] }],
    ...extra,
  }) as ModelProvider

beforeEach(() => {
  seedServiceHub()
  vi.resetAllMocks()
  useDownloadStore.setState({ downloads: {}, pausedDownloads: new Set() })
  useDownloadResults.setState({ results: [] })
  useModelProvider.setState({
    providers: [
      provider('llamacpp-upstream'),
      provider('llamacpp'),
      provider('mlx', { active: false }),
      provider('openai'),
      provider('chatgpt', {
        models: [{ id: 'plain', capabilities: [] } as Model],
      }),
    ],
    selectedProvider: 'chatgpt',
    selectedModel: { id: 'plain', capabilities: [] } as Model,
  })
})

it('starts only a tool-capable recommendation and shows progress and recovery in place', () => {
  const close = vi.fn()
  render(<AgentModels onClose={close} />)
  expect(screen.queryByText('Download general')).toBeNull()
  fireEvent.click(screen.getByText('Download tools'))
  expect(recommended.start).toHaveBeenCalledOnce()
  const id = 'tools-Q4'
  act(() => useDownloadStore.getState().updateProgress(id, 0.4, id, 40, 100))
  expect(screen.getByText('40%')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'common:cancelDownload' })
  ).toBeVisible()
  act(() => {
    useDownloadStore.getState().removeDownload(id)
    recordFailure(id, '[disk_full]', {
      kind: 'model',
      origin: 'owner/tools',
      path: 'owner/tools/Q4.gguf',
      resume: true,
      options: {},
      skipVerification: false,
    })
  })
  expect(screen.getByText('downloads:queue.disk')).toBeVisible()
  expect(screen.getByRole('button', { name: 'common:retry' })).toBeEnabled()
  expect(close).not.toHaveBeenCalled()
  expect(switchToModel).not.toHaveBeenCalled()
})

it('offers only usable models, deduplicates local files and switches explicitly', async () => {
  const close = vi.fn()
  vi.mocked(switchToModel).mockImplementation(
    async ({ providerName, modelId }) => {
      useModelProvider.getState().selectModelProvider(providerName, modelId)
    }
  )
  render(<AgentModels onClose={close} />)
  expect(screen.getByText('hub:agent.ready')).toBeVisible()
  expect(screen.getByText('hub:agent.privacy')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'hub:agent.use' }))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(switchToModel).toHaveBeenCalledWith(
    expect.objectContaining({
      providerName: 'llamacpp-upstream',
      modelId: 'tool-model',
    })
  )
})

it('keeps the picker open when tool support disappears during loading', async () => {
  const close = vi.fn()
  vi.mocked(switchToModel).mockImplementation(async () => {
    useModelProvider.setState({ providers: [] })
  })
  render(<AgentModels onClose={close} />)
  fireEvent.click(screen.getByText('hub:agent.use'))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'hub:agent.unavailable'
  )
  expect(close).not.toHaveBeenCalled()
})

it('allows returning to Chat after a failed switch without submitting anything', async () => {
  const chat = vi.fn()
  vi.mocked(switchToModel).mockRejectedValue(new Error('out of memory'))
  render(<AgentModels onChat={chat} onClose={vi.fn()} />)
  fireEvent.click(screen.getByText('hub:agent.use'))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Not enough memory'
  )
  fireEvent.click(screen.getByText('hub:agent.chat'))
  expect(chat).toHaveBeenCalledOnce()
})

it('uses the cloud connection dialog and reacts to newly installed models', () => {
  render(<AgentModels onClose={vi.fn()} />)
  act(() =>
    useModelProvider.setState({
      providers: [
        provider('mlx', {
          models: [{ id: 'installed', capabilities: ['tools'] } as Model],
        }),
      ],
    })
  )
  expect(screen.getByText('installed')).toBeVisible()
  fireEvent.click(screen.getByText('hub:agent.connect'))
  expect(screen.getByText('Cloud setup')).toBeVisible()
})
