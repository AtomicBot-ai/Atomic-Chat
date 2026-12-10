import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import type { SplashCatalogProfile } from '@atomic-chat/core/contracts'
import type { SplashJob } from '@/services/splash/install'
import { SplashDownloadOptions, SplashJobDetails } from '../SplashDownloadOptions'

const ipc = vi.hoisted(() => ({
  listen: vi.fn().mockResolvedValue(() => {}),
  acquire: vi.fn(),
  navigate: vi.fn(),
  switchModel: vi.fn().mockResolvedValue(undefined),
  selectModel: vi.fn(),
  jobPlan: vi.fn(),
  checkBinding: vi.fn(),
  planRebind: vi.fn(),
  cancel: vi.fn().mockResolvedValue(undefined),
  pickFolder: vi.fn(),
  check: vi.fn(),
  pause: vi.fn().mockResolvedValue(undefined),
  detach: vi.fn().mockResolvedValue(undefined),
  list: vi.fn().mockResolvedValue([]),
  modelProviders: { providers: [] as ModelProvider[] },
  engineVersions: { engines: { splash: { active: { tag: 'fixture' } } } },
}))

vi.mock('@tauri-apps/api/event', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/event')>()),
  listen: ipc.listen,
}))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useNavigate: () => ipc.navigate,
}))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@/hooks/useServiceHub', async (original) => ({
  ...(await original<typeof import('@/hooks/useServiceHub')>()),
  useServiceHub: () => ({
    providers: () => ({ getProviders: async () => [] }),
    dialog: () => ({ open: ipc.pickFolder }),
  }),
}))
vi.mock('@/hooks/useModelProvider', () => ({
  useModelProvider: Object.assign(
    (select: (state: object) => unknown) => select(ipc.modelProviders),
    { getState: () => ({ setProviders: vi.fn(), selectModelProvider: ipc.selectModel }) }
  ),
}))
vi.mock('@/stores/engine-versions-store', () => ({
  useEngineVersionsStore: (select: (state: object) => unknown) =>
    select(ipc.engineVersions),
}))
vi.mock('@/services/unified-model-catalog', () => ({
  unifiedModelCatalog: () => Promise.resolve({}),
}))
vi.mock('@atomic-chat/core/client', () => ({
  projectSplashCollection: () => ({
    profiles: [{ family: 'Flint', draft: { source: 'fixture' }, recommended: true }],
    sources: {
      fixture: { repo: 'owner/fixture', revision: 'a'.repeat(40), access: 'public' },
    },
  }),
}))
vi.mock('@/services/splash/install-plan', () => ({
  findInstalledSplashWeight: () => undefined,
  splashInstallPlan: () => ({
    descriptor: { model_id: 'pinned-model', variant_id: 'pinned-variant' },
    files: [
      { group: 'draft', relative_path: 'draft.safetensors', source: {}, size: 4 },
      { group: 'target', role: 'ple', relative_path: 'table.gguf', local_path: '/fixture/table.gguf', size: 4 },
    ],
  }),
}))
vi.mock('@/services/splash/install', () => ({
  acquireSplashJob: ipc.acquire,
  checkSplashPlan: ipc.check,
  checkSplashBinding: ipc.checkBinding,
  planSplashRebind: ipc.planRebind,
  detachSplashBinding: ipc.detach,
  listSplashJobs: ipc.list,
  pauseSplashJob: ipc.pause,
  cancelSplashJob: ipc.cancel,
  splashJobPlan: ipc.jobPlan,
  splashJobTask: (id: string) => `splash-${id}`,
}))
vi.mock('@/utils/switchModel', () => ({ switchToModel: ipc.switchModel }))
vi.mock('@/services/engine-builds/core', () => ({
  engineBuildCatalog: vi.fn(), engineBuildProxy: vi.fn(),
}))
vi.mock('@/services/engine-builds/install', () => ({
  engineBuildTaskId: vi.fn(), installEngineBuildWithProgress: vi.fn(),
}))

beforeEach(() => {
  vi.clearAllMocks()
  ipc.modelProviders.providers = []
  ipc.list.mockResolvedValue([])
  ipc.listen.mockResolvedValue(() => {})
  ipc.check.mockReset().mockResolvedValue({
    disk: { transfer_bytes: 4 },
    memory: { source: 'unknown' },
    reasons: [],
    compatibility: 'metadata-compatible',
  })
  ipc.checkBinding.mockResolvedValue({ disk: { transfer_bytes: 0 } })
})

const card = {
  model_name: 'fixture', description: '', downloads: 0, is_mlx: false,
  splashProfiles: [{
    id: 'fixture', format: 'gguf', quant: 'Q4', target: { source: 'fixture' },
    draft: { source: 'fixture' },
  } as SplashCatalogProfile],
}

it('lists recommended packages and files to check together without starting a download', async () => {
  const model = {
    ...card,
    splashCandidate: 'Flint' as const,
    quants: [{
      model_id: 'additional.gguf', file_size: '4 B',
      path: 'https://huggingface.co/owner/fixture/resolve/main/additional.gguf',
    }],
    splashProfiles: [{
      ...card.splashProfiles[0], target: { source: 'fixture', files: [] },
    }],
  }
  render(<SplashDownloadOptions model={model} />)
  await userEvent.click(await screen.findByRole('button', { name: 'hub:splash.variant' }))
  expect(screen.getByRole('menuitemradio', { name: 'GGUF · Q4 · fixture' })).toBeVisible()
  await userEvent.click(screen.getByRole('menuitemradio', { name: /additional\.gguf/ }))
  expect(screen.getByRole('button', { name: 'hub:splash.inspectSnapshot' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'hub:splash.installModel' })).not.toBeInTheDocument()
  expect(ipc.acquire).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'hub:splash.variant' }))
  await userEvent.click(screen.getByRole('menuitemradio', { name: 'GGUF · Q4 · fixture' }))
  expect(await screen.findByRole('button', { name: 'hub:splash.installModel' })).toBeVisible()
})

it('offers a retry or explicitly discards downloads retained after cancelling preparation', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  ipc.jobPlan.mockResolvedValue({
    name: 'Saved fixture', descriptor: { model_id: 'pinned-model', variant_id: 'saved-quant' }, files: [],
  })
  ipc.list.mockResolvedValue([{ id, phase: 'cancelled', retain_downloads: true }])
  render(<SplashJobDetails id={id} />)
  expect(await screen.findByRole('button', { name: 'hub:splash.retry' })).toBeEnabled()
  await userEvent.click(screen.getByRole('button', { name: 'hub:splash.discardDownload' }))
  expect(ipc.cancel).toHaveBeenCalledWith(`splash-${id}`)
  expect(ipc.acquire).not.toHaveBeenCalled()
})

it('offers preparation with zero transfer and identifies the pinned PLE file', async () => {
  ipc.check.mockResolvedValue({
    disk: { transfer_bytes: 0 }, memory: { source: 'unknown' },
    reasons: [], compatibility: 'metadata-compatible',
  })
  render(<SplashDownloadOptions model={card} />)
  expect(await screen.findByRole('button', { name: 'hub:splash.prepareModel' })).toBeEnabled()
  await userEvent.click(screen.getByText('hub:splash.files'))
  expect(screen.getByText('PLE · table.gguf')).toBeVisible()
  expect(ipc.acquire).not.toHaveBeenCalled()
})

it('allows pausing from the card while the acquisition request is pending', async () => {
  let notify: (event: { payload: SplashJob }) => void = () => {}
  ipc.listen.mockImplementation(async (_event, handler) => {
    notify = handler
    return () => {}
  })
  const pending = Promise.withResolvers<SplashJob>()
  ipc.acquire.mockImplementation((id) => {
    notify({
      payload: {
        id, model_id: 'pinned-model', variant_id: 'pinned-variant', name: 'fixture',
        phase: 'transferring', running: true,
      },
    })
    return pending.promise
  })
  render(<SplashDownloadOptions model={card} />)
  const install = await screen.findByRole('button', { name: 'hub:splash.installModel' })
  await waitFor(() => expect(install).toBeEnabled())
  await userEvent.click(screen.getByText('hub:splash.files'))
  expect(screen.getByText('hub:splash.fileGroup.draft · draft.safetensors')).toBeVisible()
  expect(ipc.acquire).not.toHaveBeenCalled()
  await userEvent.click(install)
  const pause = await screen.findByRole('button', { name: 'hub:splash.pause' })
  expect(pause).toBeEnabled()
  await userEvent.click(pause)
  const [id] = ipc.acquire.mock.calls[0]
  expect(ipc.pause).toHaveBeenCalledWith(`splash-${id}`)
  await act(async () => {
    ipc.list.mockResolvedValue([{ id, phase: 'paused' }])
    pending.reject(new Error('Stopped'))
  })
})

it('confirms the saved replacement revision and only the displayed dependencies', async () => {
  const preview = {
    revision: 7,
    dependencies: [{
      model_id: 'pinned-model', variant_id: 'pinned-variant', fingerprint: 'old-fixture',
      release_id: 'fixture',
      owner: { provider: 'llamacpp-upstream', model_id: 'owner', variant_id: 'q4' },
    }, {
      model_id: 'extra-model', variant_id: 'extra-variant', fingerprint: 'extra-fixture',
      release_id: 'fixture',
      owner: { provider: 'llamacpp', model_id: 'owner', variant_id: 'other-profile' },
    }],
  }
  const staged = {
    id: 'replacement-job', model_id: 'pinned-model', variant_id: 'pinned-variant',
    name: 'fixture', phase: 'awaiting-confirmation', preview,
  }
  ipc.list.mockResolvedValue([staged])
  ipc.acquire.mockResolvedValue({ ...staged, phase: 'installed', preview: null })
  render(<SplashDownloadOptions model={card} />)
  await userEvent.click(await screen.findByRole('button', { name: 'hub:splash.confirmReplacement' }))
  expect(screen.getByText(/pinned-variant/)).toBeInTheDocument()
  expect(screen.getByText(/extra-variant/)).toBeInTheDocument()
  expect(ipc.acquire).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'hub:splash.switchGeneration' }))
  expect(ipc.acquire).toHaveBeenCalledWith(staged.id, undefined, undefined, preview)
})

it('waits for confirmation before detaching the exact installed variant', async () => {
  const binding = {
    model_id: 'pinned-model',
    variant_id: 'pinned-variant',
    fingerprint: 'fixture',
    release_id: 'fixture',
    owner: { provider: 'external' as const, model_id: 'original', variant_id: 'q4' },
  }
  render(<SplashDownloadOptions model={{
    model_name: 'fixture', description: '', downloads: 0, is_mlx: false,
    splashBindings: [binding],
  }} />)
  await userEvent.click(screen.getByRole('button', { name: 'hub:splash.detach' }))
  expect(ipc.detach).not.toHaveBeenCalled()
  await userEvent.click(screen.getAllByRole('button', { name: 'hub:splash.detach' }).at(-1)!)
  expect(ipc.detach).toHaveBeenCalledWith(binding)
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

it.each([
  ['paused', 'resume'],
  ['failed', 'retry'],
] as const)('opens the exact persisted Splash job in %s without the catalog', async (phase, action) => {
  const saved = {
    id: '00000000-0000-4000-8000-000000000001',
    model_id: 'pinned-model', variant_id: 'saved-quant', name: 'Saved fixture',
    phase, running: false,
  }
  ipc.jobPlan.mockResolvedValue({
    name: saved.name,
    descriptor: { model_id: saved.model_id, variant_id: saved.variant_id },
    files: [{ source: {}, size: 4 }],
  })
  ipc.list.mockResolvedValue([{ ...saved, id: 'other-job', phase: 'failed' }, saved])
  ipc.acquire.mockResolvedValue({ ...saved, phase: 'installed' })
  render(<SplashJobDetails id={saved.id} />)
  expect(await screen.findByText(saved.variant_id)).toBeInTheDocument()
  await waitFor(() => expect(screen.getByRole('button', { name: `hub:splash.${action}` })).toBeEnabled())
  await userEvent.click(screen.getByRole('button', { name: `hub:splash.${action}` }))
  expect(ipc.jobPlan).toHaveBeenCalledWith(saved.id)
  expect(ipc.acquire).toHaveBeenCalledWith(saved.id, undefined, undefined, undefined)
})

it('opens a chat for the chosen exact Splash binding among two public IDs with the same spelling', async () => {
  const first = {
    model_id: 'owner/public-model', variant_id: 'q4', release_id: 'fixture', fingerprint: 'old',
    launch_id: 'splash-binding:' + 'a'.repeat(64),
    owner: { provider: 'splash' as const, model_id: 'first', variant_id: 'q4' },
  }
  const second = {
    ...first, fingerprint: 'other', launch_id: 'splash-binding:' + 'b'.repeat(64),
    owner: { ...first.owner, model_id: 'second' },
  }
  render(<SplashDownloadOptions model={{
    model_name: 'fixture', description: '', downloads: 0, is_mlx: false,
    splashBindings: [first, second],
  }} />)
  await userEvent.click(screen.getAllByRole('button', { name: 'hub:splash.chat' })[1])
  expect(ipc.selectModel).toHaveBeenCalledWith('splash', second.launch_id)
  expect(ipc.switchModel).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    modelId: second.launch_id, providerName: 'splash',
  }))
  expect(ipc.navigate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    search: { threadModel: { id: second.launch_id, provider: 'splash' } },
  }))
})

it('offers the installed adapter on its catalog card while the base kit is selected', async () => {
  const variant = 'fixture-text-loop-adapter'
  const installed = {
    model_id: `atomic/${variant}`, variant_id: variant,
    fingerprint: 'installed', release_id: 'fixture', launch_id: 'splash-binding:' + 'c'.repeat(64),
    owner: { provider: 'llamacpp-upstream' as const, model_id: 'atomic-splash-fixture-text', variant_id: 'fixture' },
  }
  const unrelated = {
    ...installed, variant_id: 'foreign-adapter', model_id: 'another-owner/unrelated',
    launch_id: 'splash-binding:' + 'd'.repeat(64),
  }
  ipc.modelProviders.providers = [{
    provider: 'splash',
    models: [installed, unrelated].map((splash) => ({ id: splash.launch_id, splash })),
  } as ModelProvider]
  render(<SplashDownloadOptions model={card} />)

  expect(screen.getByText('hub:splash.installedVariants')).toBeVisible()
  expect(screen.getByText(variant)).toBeVisible()
  expect(screen.queryByText(unrelated.variant_id)).not.toBeInTheDocument()
  const launch = screen.getByRole('button', { name: 'hub:splash.chat' })
  await userEvent.click(launch)
  expect(ipc.switchModel).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    providerName: 'splash', modelId: installed.launch_id,
  }))
  expect(ipc.acquire).not.toHaveBeenCalled()
})

it('restores a missing external Splash binding through the same job queue', async () => {
  const binding = {
    model_id: 'pinned-model', variant_id: 'q4', fingerprint: 'original', release_id: 'fixture',
    owner: { provider: 'external' as const, model_id: 'original-folder', variant_id: 'q4' },
  }
  ipc.checkBinding.mockResolvedValue({ disk: { transfer_bytes: 4 } })
  ipc.pickFolder.mockResolvedValue('/fixture/moved')
  const plan = { name: 'Fixture restored', descriptor: { owner: binding.owner },
    rebind_from: binding.fingerprint }
  ipc.planRebind.mockResolvedValue(plan)
  ipc.acquire.mockResolvedValue({ id: 'restored', phase: 'installed' })
  render(<SplashDownloadOptions model={{
    model_name: 'fixture', description: '', downloads: 0, is_mlx: false,
    splashBindings: [binding],
  }} />)
  expect(await screen.findByText('hub:splash.sourcesMissing')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'hub:splash.chat' })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'hub:splash.recoverSources' }))
  expect(ipc.planRebind).toHaveBeenCalledWith(binding, '/fixture/moved', 'fixture')
  expect(ipc.acquire).toHaveBeenCalledWith(expect.any(String), undefined, plan)
})

it('discards the stale Splash check after changing the selected input mode', async () => {
  const stale = Promise.withResolvers<unknown>()
  ipc.check.mockImplementationOnce(() => stale.promise).mockResolvedValue({
    disk: { transfer_bytes: 4 },
    memory: { source: 'unknown' },
    reasons: ['current vision plan'],
    compatibility: 'metadata-compatible',
  })
  render(<SplashDownloadOptions model={{
    ...card,
    splashProfiles: [{ ...card.splashProfiles[0], vision: { files: [] } }],
  }} />)
  await waitFor(() => expect(ipc.check).toHaveBeenCalledTimes(1))
  await userEvent.selectOptions(screen.getByLabelText('hub:splash.input'), 'vision')
  expect(await screen.findByText('current vision plan')).toBeInTheDocument()
  await act(async () => { stale.resolve({
    disk: { transfer_bytes: 4 }, memory: { source: 'unknown' },
    reasons: ['stale text plan'], compatibility: 'incompatible',
  }) })
  expect(screen.queryByText('stale text plan')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'hub:splash.installModel' })).toBeEnabled()
})
