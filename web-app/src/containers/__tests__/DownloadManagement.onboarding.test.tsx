import { act, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@/hooks/useServiceHub', () => ({
  useServiceHub: () => ({ models: () => ({ abortDownload: vi.fn() }) }),
  getServiceHub: () => ({}),
}))
// The rows the panel is handed, by id.
vi.mock('@/containers/downloads/DownloadPanel', () => ({
  DownloadPanel: ({
    items,
  }: {
    items: Array<{ id: string; queued?: boolean }>
  }) => (
    <ul data-testid="download-panel">
      {items.map((item) => (
        <li key={item.id} data-queued={item.queued}>
          {item.id}
        </li>
      ))}
    </ul>
  ),
}))
vi.mock('@/lib/telemetry-queue', () => ({ queuedCapture: vi.fn() }))
vi.mock('@/lib/sentry', () => ({ captureHandledError: vi.fn() }))

import { newSpeedSample } from '@/lib/downloadFormat'
import { useDownloadStore } from '@/hooks/useDownloadStore'
import { useOnboardingStore } from '@/stores/onboarding-store'
import { DownloadManagement } from '../DownloadManegement'

const CHAT = 'Qwen3.5-4B-Q4_K_M'
const OTHER = 'Llama-3.2-3B-Q4_K_M'

const row = (id: string) => ({
  id,
  name: id,
  progress: 0.4,
  current: 40,
  speed: newSpeedSample(40),
  total: 100,
})

const rows = () =>
  Array.from(
    screen.getByTestId('download-panel').querySelectorAll('li'),
    (item) => item.textContent
  )

describe('DownloadManagement during a first run', () => {
  beforeEach(() => {
    localStorage.clear()
    useOnboardingStore.getState().reset()
    useDownloadStore.setState({
      downloads: { [CHAT]: row(CHAT), [OTHER]: row(OTHER) },
      localDownloadingModels: new Set(),
      pausedDownloads: new Set(),
      resumableDownloads: new Set(),
      resumeParams: {},
    } as never)
    const store = useOnboardingStore.getState()
    store.begin('full', 'model')
    store.enqueue({
      key: 'chat',
      kind: 'chat',
      title: 'Qwen3.5 4B',
      taskId: CHAT,
      phase: 'running',
    })
  })

  it('draws no panel on the setup screen, which shows its own strip', () => {
    render(<DownloadManagement hidePanel />)

    expect(rows()).toEqual([])
  })

  it('replaces engine placeholders with actual progress while the model waits', () => {
    useDownloadStore.setState({ downloads: {} })
    useOnboardingStore.setState({
      phase: 'handedOff',
      destination: 'chat',
      engineSetup: {
        status: 'running',
        option: {
          id: 'llamacpp-upstream',
          description: 'gpu',
          install: 'v1/cuda',
        },
      },
      choice: {
        provider: 'llamacpp-upstream',
        modelId: CHAT,
        matchIds: [CHAT],
        title: CHAT,
        source: 'download',
        pendingDownload: { taskId: CHAT, title: CHAT } as never,
      },
    })
    render(<DownloadManagement />)
    expect(rows()).toEqual(['setup-engine-llamacpp-upstream', CHAT])
    expect(screen.getByText(CHAT)).toHaveAttribute('data-queued', 'true')
    const engine = 'engine-update-llamacpp-upstream-v1'
    act(() =>
      useDownloadStore.setState({ downloads: { [engine]: row(engine) } })
    )
    expect(rows()).toEqual([engine, CHAT])
    act(() => {
      useOnboardingStore.setState({ engineSetup: null })
      useDownloadStore.setState({ downloads: { [CHAT]: row(CHAT) } })
    })
    expect(rows()).toEqual([CHAT])
    expect(screen.getByText(CHAT)).not.toHaveAttribute('data-queued')
  })

  it('keeps the queued studio model separate from its engine', () => {
    const engine = 'diffusion-backend-v1-cuda'
    useDownloadStore.setState({ downloads: { [engine]: row(engine) } })
    useOnboardingStore.setState({
      phase: 'handedOff',
      destination: 'images',
      jobs: [
        {
          key: 'flux',
          kind: 'image',
          title: 'Engine',
          modelTitle: 'Flux',
          taskId: engine,
          artifactId: 'flux:q4',
          phase: 'running',
        },
      ],
    })
    render(<DownloadManagement />)
    expect(rows()).toHaveLength(2)
    expect(rows()[0]).toBe(engine)
    expect(screen.getByText(/flux/i)).toHaveAttribute('data-queued', 'true')
  })

  // The handoff panel stays away meanwhile: one card per download.
  it.each(['chat', 'endpoint'] as const)(
    'lists the run’s downloads itself after a handoff to %s',
    (destination) => {
      useOnboardingStore.getState().handOff(destination)
      render(<DownloadManagement />)

      expect(rows()).toEqual([CHAT, OTHER])
    }
  )
})
