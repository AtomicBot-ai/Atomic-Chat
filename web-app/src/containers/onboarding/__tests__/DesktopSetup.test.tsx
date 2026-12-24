import '@/test/telemetry-ready'
import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ExtensionManager } from '@/lib/extension'
import { planStartupBackendUpgrade } from '@/lib/startupBackendRecommendations'
import { useOnboardingStore } from '@/stores/onboarding-store'
import { useModelProvider } from '@/hooks/useModelProvider'
import { route } from '@/constants/routes'
import { localStorageKey } from '@/constants/localStorage'
import { useHubSetup } from '../SetupContext'
import { restartChatJob } from '@/lib/onboarding/job-controls'
import { toast } from 'sonner'
import { Onboarding } from '../Onboarding'

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  download: vi.fn(),
  install: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('@/lib/onboarding/install-hardware-model', () => ({
  prepareHardwareModel: vi.fn(async () => ({ modelId: 'local-strata' })),
}))
vi.mock('posthog-js', () => ({ default: { capture: vi.fn() } }))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@/hooks/useServiceHub', () => ({
  getServiceHub: () => ({}),
  useServiceHub: () => ({}),
}))
vi.mock('@/lib/onboarding/downloads', async (original) => ({
  ...(await original<object>()),
  startGgufCatalogDownload: mocks.download,
}))
vi.mock('@/services/engines/update', async (original) => ({
  ...(await original<object>()),
  switchBackendThroughCore: mocks.install,
}))

function choice(modelId: string) {
  return {
    source: 'download' as const,
    provider: 'llamacpp-upstream',
    modelId,
    matchIds: [modelId],
    title: modelId,
    pendingDownload: {
      catalog: { model_name: 'owner/model' },
      position: 0,
      provider: 'llamacpp-upstream',
      title: modelId,
      isMlx: false,
      taskId: modelId,
      variant: { model_id: modelId, path: 'explicit.gguf' },
    },
  }
}
vi.mock('../steps/ModelStep', () => ({
  ModelStep: ({
    next,
    onAdvanced,
  }: {
    next: () => void
    onAdvanced: () => void
  }) => (
    <>
      <h1 tabIndex={-1}>Simple</h1>
      <button onClick={onAdvanced}>Advanced</button>
      <button
        onClick={() => {
          useOnboardingStore
            .getState()
            .choose({ ...choice('unknown'), provider: 'unavailable' } as never)
          next()
        }}
      >
        Unsupported
      </button>
      <button
        onClick={() => {
          useOnboardingStore.getState().choose(choice('Q4') as never)
          next()
        }}
      >
        Auto download
      </button>
    </>
  ),
}))

vi.mock('@/routes/hub/index', () => ({
  EmbeddedHub: () => {
    const setup = useHubSetup()!
    return (
      <>
        <input aria-label="Search Hub" />
        <button
          onClick={() =>
            setup.pick({
              choice: {
                modelId: 'org/managed',
                title: 'Managed',
                provider: 'vllm',
                source: 'library',
                matchIds: ['org/managed'],
              },
              engines: [{ id: 'sglang', description: 'managed' }],
            })
          }
        >
          Use managed
        </button>
        <button
          onClick={() =>
            setup.pick({
              choice: choice('single') as never,
              engines: [{ id: 'llamacpp-upstream', description: 'bundled' }],
            })
          }
        >
          Single
        </button>
        <button
          onClick={() =>
            setup.hardware(
              {
                provider: 'strata',
                descriptor: {
                  name: 'Strata model',
                  variant_id: 'strata-id',
                  requirements: { download_bytes: 10 },
                },
              } as never,
              false
            )
          }
        >
          Strata
        </button>
        <button
          onClick={() =>
            setup.open('provider', {
              download: false,
              providerName: 'embedding',
            })
          }
        >
          Installed
        </button>
        <button
          onClick={() =>
            setup.pick({
              choice: choice('Q5_K_M') as never,
              engines: [
                {
                  id: 'llamacpp-upstream',
                  description: 'gpu',
                  install: 'v1/cuda',
                },
                { id: 'llamacpp', description: 'bundled' },
              ],
            })
          }
        >
          Choose Q5
        </button>
        <button
          onClick={() =>
            setup.open('images', {
              download: true,
              job: {
                key: 'flux',
                kind: 'image',
                title: 'Flux',
                taskId: 'flux-q4',
                artifactId: 'flux:q4',
                phase: 'queued',
              },
            })
          }
        >
          Download image
        </button>
      </>
    )
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  useOnboardingStore.getState().reset()
  useModelProvider.setState({ providers: [] } as never)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const gpu = {
  provider: 'llamacpp-upstream',
  detectionKind: 'gpu',
  currentBackend: 'b10000/win-cpu-x64',
  recommendedBackend: 'b10000/win-cuda-13.3-x64',
}

function windowsProbe(refreshOptimalBackendCache: () => Promise<unknown>) {
  vi.stubGlobal('IS_WINDOWS', true)
  vi.spyOn(ExtensionManager.getInstance(), 'getByName').mockReturnValue({
    refreshOptimalBackendCache,
  } as never)
}

it('keeps a future GPU upgrade available after an offline Simple setup', async () => {
  windowsProbe(vi.fn().mockRejectedValue(new Error('offline')))
  render(<Onboarding />)
  fireEvent.click(screen.getByText('Auto download'))
  await waitFor(() => expect(mocks.navigate).toHaveBeenCalledOnce())
  expect(planStartupBackendUpgrade(gpu as never)).toBe(gpu.recommendedBackend)
})

it.each([true, false])(
  'waits for the ROCm choice before a download (accept = %s)',
  async (accept) => {
    const recommendedBackend = 'b10000/win-rocm-7.14-x64'
    windowsProbe(async () => ({ ...gpu, recommendedBackend }))
    mocks.install.mockResolvedValue({
      active: { variant: 'win-rocm-7.14-x64' },
    })
    render(<Onboarding />)
    fireEvent.click(screen.getByText('Auto download'))
    expect(await screen.findByText(/ROCm 7.14 \(~1 GB\)/)).toBeVisible()
    expect(mocks.install).not.toHaveBeenCalled()
    expect(mocks.download).not.toHaveBeenCalled()
    expect(mocks.navigate).not.toHaveBeenCalled()
    if (!accept)
      fireEvent.click(screen.getByText('onboarding:engine.keepBundled'))
    fireEvent.click(screen.getByText('hub:download'))
    await waitFor(() => expect(mocks.download).toHaveBeenCalledOnce())
    expect(mocks.install).toHaveBeenCalledTimes(accept ? 1 : 0)
    expect(localStorage.getItem(localStorageKey.llamacppOnboardingDone)).toBe(
      accept ? 'done' : 'keep_bundled'
    )
  }
)

it('hands off Simple once without opening an engine screen', async () => {
  render(<Onboarding />)
  fireEvent.click(screen.getByText('Auto download'))
  await waitFor(() => expect(mocks.navigate).toHaveBeenCalledOnce())
  expect(mocks.download).toHaveBeenCalledOnce()
  expect(mocks.download.mock.calls[0][1].model_id).toBe('Q4')
  expect(useOnboardingStore.getState()).toMatchObject({
    phase: 'handedOff',
    engineProvider: 'llamacpp-upstream',
  })
  expect(screen.queryByText('onboarding:engine.title')).toBeNull()
})

it('keeps Hub state across both back actions, starting nothing until confirmation', async () => {
  render(<Onboarding />)
  fireEvent.click(screen.getByText('Advanced'))
  const search = await screen.findByLabelText('Search Hub')
  fireEvent.change(search, { target: { value: 'my-repo' } })
  fireEvent.click(screen.getByText('Choose Q5'))
  expect(screen.getByText('onboarding:engine.title')).toBeVisible()
  expect(mocks.download).not.toHaveBeenCalled()
  expect(mocks.install).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('onboarding:back'))
  fireEvent.click(screen.getByText('onboarding:simpleSetup'))
  fireEvent.click(screen.getByText('Advanced'))
  expect(screen.getByLabelText('Search Hub')).toHaveValue('my-repo')
  fireEvent.click(screen.getByText('Choose Q5'))
  let finish!: (value: unknown) => void
  mocks.install.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  fireEvent.click(screen.getByText('hub:download'))
  expect(mocks.navigate).toHaveBeenCalledOnce()
  expect(mocks.download).not.toHaveBeenCalled()
  expect(useOnboardingStore.getState().engineSetup?.status).toBe('running')
  finish({ active: { variant: 'cuda' } })
  await waitFor(() => expect(mocks.download).toHaveBeenCalledOnce())
  expect(mocks.download.mock.calls[0][1].model_id).toBe('Q5_K_M')
  expect(mocks.navigate).toHaveBeenCalledOnce()
})

it('skips from the engine picker without committing a choice', async () => {
  render(<Onboarding />)
  fireEvent.click(screen.getByText('Advanced'))
  fireEvent.click(await screen.findByText('Choose Q5'))
  fireEvent.click(screen.getByTestId('onboarding-skip'))
  expect(mocks.navigate).toHaveBeenCalledOnce()
  expect(useOnboardingStore.getState()).toMatchObject({
    phase: 'handedOff',
    jobs: [],
    choice: null,
  })
  expect(mocks.download).not.toHaveBeenCalled()
  expect(mocks.install).not.toHaveBeenCalled()
})

it('opens the studio with a pending job and no provider guide or chat download', async () => {
  render(<Onboarding />)
  fireEvent.click(screen.getByText('Advanced'))
  fireEvent.click(await screen.findByText('Download image'))
  expect(localStorage.getItem(localStorageKey.setupCompleted)).toBe('true')
  expect(mocks.navigate).toHaveBeenCalledWith({
    to: route.images.index,
    search: {},
    replace: true,
  })
  expect(useOnboardingStore.getState()).toMatchObject({
    destination: 'images',
    guide: null,
    choice: null,
    jobs: [{ kind: 'image', artifactId: 'flux:q4', phase: 'queued' }],
  })
  expect(mocks.download).not.toHaveBeenCalled()
})

it('keeps an incompatible choice on the setup screen', async () => {
  render(<Onboarding />)
  fireEvent.click(screen.getByText('Unsupported'))
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith('onboarding:noEngine')
  )
  expect(useOnboardingStore.getState()).toMatchObject({
    phase: 'active',
    jobs: [],
  })
  expect(mocks.navigate).not.toHaveBeenCalled()
  expect(mocks.download).not.toHaveBeenCalled()
})

it('starts the only compatible engine directly from the Hub', async () => {
  render(<Onboarding />)
  fireEvent.click(screen.getByText('Advanced'))
  fireEvent.click(await screen.findByText('Single'))
  expect(mocks.navigate).toHaveBeenCalledOnce()
  expect(mocks.download.mock.calls[0][1].model_id).toBe('single')
})

it('opens an installed provider without scheduling a download', async () => {
  render(<Onboarding />)
  fireEvent.click(screen.getByText('Advanced'))
  fireEvent.click(await screen.findByText('Installed'))
  expect(mocks.navigate).toHaveBeenCalledOnce()
  expect(useOnboardingStore.getState()).toMatchObject({
    destination: 'provider',
    jobs: [],
  })
})

it('hands off the exact hardware model and uses the prepared id', async () => {
  render(<Onboarding />)
  fireEvent.click(screen.getByText('Advanced'))
  fireEvent.click(await screen.findByText('Strata'))
  expect(mocks.navigate).toHaveBeenCalledOnce()
  await waitFor(() =>
    expect(useOnboardingStore.getState().choice).toMatchObject({
      provider: 'strata',
      modelId: 'local-strata',
    })
  )
  expect(mocks.download).not.toHaveBeenCalled()
})

it('retries the same catalog file if byte resume data was lost', () => {
  const download = choice('explicit-Q5').pendingDownload
  const deps = { serviceHub: {}, t: (key: string) => key }
  restartChatJob(
    {
      kind: 'chat',
      key: 'chat',
      taskId: download.taskId,
      title: 'File',
      phase: 'failed',
      download: download as never,
    },
    deps as never
  )
  expect(mocks.download.mock.calls[0][1]).toEqual(download.variant)
  expect(useOnboardingStore.getState().jobs).toMatchObject([
    { phase: 'running', download },
  ])
  expect(mocks.navigate).not.toHaveBeenCalled()
})

it('uses the selected managed provider for shared weights', async () => {
  render(<Onboarding />)
  fireEvent.click(screen.getByText('Advanced'))
  fireEvent.click(await screen.findByText('Use managed'))
  expect(useOnboardingStore.getState().choice).toMatchObject({
    provider: 'sglang',
    modelId: 'org/managed',
  })
  expect(mocks.download).not.toHaveBeenCalled()
  expect(mocks.navigate).toHaveBeenCalledOnce()
})
