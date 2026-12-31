import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { route } from '@/constants/routes'
import { invoke } from '@tauri-apps/api/core'
import { useModelProvider } from '@/hooks/useModelProvider'
import { useEngineVersionsStore } from '@/stores/engine-versions-store'
import { switchToModel } from '@/utils/switchModel'
import type { EngineVersions } from '@/services/engines/types'
import { AtomicEngineAction } from '../AtomicEngineAction'

const mock = vi.hoisted(() => ({ navigate: vi.fn(), getProviders: vi.fn() }))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mock.navigate }))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => ({
    providers: () => ({ getProviders: mock.getProviders }),
  }),
}))
vi.mock('@/utils/switchModel', () => ({ switchToModel: vi.fn() }))

const id = 'AtomicChat/Qwen4-35B-A3B-AD-Q4_K_M'
const provider = {
  provider: 'atomic-engine',
  models: [{ id }],
  settings: [],
  active: true,
} as unknown as ModelProvider
function versions(active: boolean, available: boolean) {
  const release = { version: 'atomic-v0.1.0-r1', variant: 'macos-arm64-metal' }
  const engine = {
    engine: 'atomic-engine',
    active: active ? release : null,
    latest: available ? release : null,
    update: { needed: false },
  } as EngineVersions
  useEngineVersionsStore.setState({ engines: { 'atomic-engine': engine } })
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(invoke).mockResolvedValue({ models: [], quants: [id] })
  useModelProvider.setState({ providers: [provider] })
  mock.getProviders.mockResolvedValue([provider])
})
it('explains a quant missing from the installed build and offers an available update', async () => {
  versions(true, true)
  const { unmount } = render(
    <AtomicEngineAction modelIds={['another-quant']} />
  )
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent(
      'hub:atomicEngine.quantUnsupported'
    )
  )
  expect(screen.queryByRole('button')).toBeNull()
  unmount()
  const active = useEngineVersionsStore.getState().engines['atomic-engine']!
  useEngineVersionsStore.setState({
    engines: {
      'atomic-engine': {
        ...active,
        update: { ...active.update, needed: true },
      },
    },
  })
  render(<AtomicEngineAction modelIds={['another-quant']} />)
  expect(
    await screen.findByRole('button', { name: 'hub:atomicEngine.update' })
  ).toBeVisible()
})
it('shows a pending state while no release exists', () => {
  versions(false, false)
  render(<AtomicEngineAction />)
  expect(screen.getByRole('status')).toHaveTextContent(
    'hub:atomicEngine.pending'
  )
  expect(screen.queryByRole('button')).toBeNull()
})
it('opens the missing engine in settings from its Hub button', async () => {
  versions(false, true)
  render(<AtomicEngineAction modelIds={[id]} />)
  const button = screen.getByRole('button', { name: 'hub:atomicEngine.run' })
  expect(button).toBeEnabled()
  await userEvent.click(button)
  expect(mock.navigate).toHaveBeenCalledWith({
    to: route.settings.model_providers,
    search: { openEngine: 'atomic-engine' },
  })
  expect(switchToModel).not.toHaveBeenCalled()
})
it('identifies a supported quant still to download', async () => {
  versions(true, true)
  useModelProvider.setState({ providers: [] })
  render(<AtomicEngineAction modelIds={[id]} />)
  await waitFor(() => expect(invoke).toHaveBeenCalled())
  expect(screen.getByRole('status')).toHaveTextContent(
    'hub:atomicEngine.quantRequired'
  )
})
it('waits for the initial versions snapshot before choosing the destination', async () => {
  const { refresh } = useEngineVersionsStore.getState()
  useEngineVersionsStore.setState({
    engines: {},
    refresh: async () => versions(true, true),
  })
  try {
    render(<AtomicEngineAction modelIds={[id]} />)
    await userEvent.click(
      screen.getByRole('button', { name: 'hub:atomicEngine.run' })
    )
    expect(useModelProvider.getState().selectedModel?.id).toBe(id)
    expect(mock.navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: route.home,
        search: { threadModel: { id, provider: 'atomic-engine' } },
      })
    )
  } finally {
    useEngineVersionsStore.setState({ refresh })
  }
})
it('opens the installed DeepSeek v2 alias without selecting the standard or pre-v2 quant', async () => {
  versions(true, true)
  const base = 'AtomicChat/DeepSeek-V4.1-Flash-1214-'
  const standard = base + 'GSQ-RCO-IQ2_XS'
  const uncensored = base + 'Uncensored-GSQ-RCO-v2-IQ2_XS'
  const alias = uncensored.split('/')[1].replace('4.1', '4_1')
  const models = [standard, uncensored.replace('v2-', ''), alias].map((id) => ({ id })) as Model[]
  useModelProvider.setState({ providers: [{ ...provider, models }] })
  vi.mocked(invoke).mockResolvedValue({ models, quants: [uncensored] })
  render(<AtomicEngineAction modelIds={[uncensored]} />)
  await userEvent.click(screen.getByRole('button', { name: 'hub:atomicEngine.run' }))
  expect(switchToModel).toHaveBeenCalledWith(
    expect.objectContaining({ providerName: 'atomic-engine', modelId: alias })
  )
})

it('opens a chat explicitly bound to Atomic Engine for the selected quant', async () => {
  versions(true, true)
  let arrived!: () => void
  mock.navigate.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        arrived = resolve
      })
  )
  vi.mocked(invoke).mockResolvedValue({ models: [{ id }] })
  render(<AtomicEngineAction modelIds={[id]} primary />)
  await userEvent.click(
    screen.getByRole('button', { name: 'hub:atomicEngine.run' })
  )
  await waitFor(() =>
    expect(mock.navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: route.home,
        search: { threadModel: { id, provider: 'atomic-engine' } },
      })
    )
  )
  expect(useModelProvider.getState()).toMatchObject({
    selectedProvider: 'atomic-engine',
    selectedModel: { id },
  })
  expect(switchToModel).not.toHaveBeenCalled()
  arrived()
  await waitFor(() =>
    expect(switchToModel).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: id, providerName: 'atomic-engine' })
    )
  )
})
