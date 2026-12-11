import { beforeEach, expect, it, vi } from 'vitest'
import { useModelProvider } from '@/hooks/useModelProvider'
import { engineBuildCatalog } from '@/services/engine-builds/core'
import { installEngineBuildWithProgress } from '@/services/engine-builds/install'
import { unifiedModelCatalog } from '@/services/unified-model-catalog'
import {
  acquireSplashJob,
  checkSplashBinding,
  checkSplashPlan,
} from '@/services/splash/install'
import { createMockServiceHub } from '@/test/service-hub'
import {
  discoverHardwareModels,
  matchesHardwareWeight,
} from '../hardware-models'
import { onboardingEngines } from '../engines'
import { prepareOnboardingSplash, splashCandidates } from '../splash'

vi.mock('@/services/engine-builds/core')
vi.mock('@/services/engine-builds/install')
vi.mock('@/services/unified-model-catalog')
vi.mock('@/services/splash/install')

const revision = 'a'.repeat(40)
const pin = { size: 10, sha256: 'b'.repeat(64) }
const source = (repo: string, paths: string[]) => ({
  repo,
  revision,
  access: 'public',
  files: Object.fromEntries(paths.map((path) => [path, pin])),
})
const weight = 'flint-q4.gguf'
const url =
  'https://huggingface.co/AtomicChat/Flint-GGUF/resolve/' +
  revision +
  '/' +
  weight
const profile = {
  id: 'flint-q4',
  family: 'Flint',
  format: 'gguf',
  quant: 'Q4_K_M',
  recommended: true,
  card: { id: 'hf:atomicchat/flint-gguf', title: 'Flint Q4' },
  target: { source: 'target', files: [{ role: 'weight', path: weight }] },
  draft: {
    source: 'draft',
    files: [
      { role: 'config', path: 'config.json' },
      { role: 'weight', path: 'model.safetensors' },
    ],
  },
}
const budget = {
  installed: [],
  freeBytes: 120,
  memoryBytes: 100,
  weights: [{ url }],
}
const accepted = {
  compatibility: 'metadata-compatible',
  missing_roles: ['weight'],
  disk: { transfer_bytes: 30 },
  reasons: [],
}
beforeEach(() => {
  vi.resetAllMocks()
  useModelProvider.setState({ providers: [] })
  vi.mocked(engineBuildCatalog).mockResolvedValue({
    host_backend_id: 'macos-arm64',
    manifest: { tag: 'release' },
  } as never)
  vi.mocked(unifiedModelCatalog).mockResolvedValue({
    schema_version: 1,
    updated_at: '2026-12-10',
    models: {},
    collections: {
      'splash-models': {
        header: { schema_version: 1, splash_version: '1.8.0' },
        sources: {
          target: source('AtomicChat/Flint-GGUF', [weight]),
          draft: source('incoai/Flint-DFlash2', [
            'config.json',
            'model.safetensors',
          ]),
        },
        profiles: [profile],
      },
    },
  } as never)
  vi.mocked(checkSplashPlan).mockResolvedValue(accepted as never)
})

it('puts a pinned Splash package ahead of Strata and bundled GGUF on a supported Mac', async () => {
  const hardware = await discoverHardwareModels('splash', budget)
  expect(hardware).toHaveLength(1)
  expect(matchesHardwareWeight(hardware[0]!, url)).toBe(true)
  expect(matchesHardwareWeight(hardware[0]!, url.replace('q4', 'q8'))).toBe(
    false
  )
  expect(
    matchesHardwareWeight(hardware[0]!, url.replace(revision, 'main'))
  ).toBe(false)
  expect(
    matchesHardwareWeight(hardware[0]!, url, revision, url + '.projector')
  ).toBe(false)
  expect(
    onboardingEngines({
      choice: {
        source: 'download',
        provider: 'llamacpp-upstream',
        modelId: 'flint',
        title: 'Flint',
        matchIds: ['flint'],
      },
      engines: {},
      providers: ['splash', 'strata', 'llamacpp-upstream'],
      gpu: null,
      appleSilicon: true,
      atomicSupported: false,
      hardwareModels: [...hardware, { provider: 'strata' } as never],
    }).map((row) => row.id)
  ).toEqual(['splash', 'strata', 'llamacpp-upstream'])
})

it('omits unsupported Macs and packages without a verified profile or enough resources', async () => {
  expect(
    await discoverHardwareModels('splash', { ...budget, memoryBytes: 20 })
  ).toEqual([])
  vi.mocked(checkSplashPlan).mockResolvedValue({
    ...accepted,
    compatibility: 'needs-local-check',
  } as never)
  expect(await discoverHardwareModels('splash', budget)).toEqual([])
  vi.mocked(checkSplashPlan).mockResolvedValue({
    ...accepted,
    disk: { volumes: [{ shortfall_bytes: 1 }] },
  } as never)
  expect(await discoverHardwareModels('splash', budget)).toEqual([])
  vi.mocked(engineBuildCatalog).mockResolvedValue({
    host_backend_id: null,
    active: { backend_id: 'macos-arm64' },
  } as never)
  vi.mocked(checkSplashPlan).mockResolvedValue(accepted as never)
  expect(await discoverHardwareModels('splash', budget)).toEqual([])
})

it('prepares the target and draft together and returns the registered owner-specific launch ID', async () => {
  const [entry] = await splashCandidates(false)
  const { model_id, variant_id, owner } = entry!.plan.descriptor
  vi.mocked(acquireSplashJob).mockResolvedValue({ phase: 'installed' } as never)
  vi.mocked(checkSplashBinding).mockResolvedValue({
    compatibility: 'local-compatible',
    missing_roles: [],
    disk: { transfer_bytes: 0 },
  } as never)
  const models = [
    {
      id: 'wrong',
      splash: { model_id, variant_id, owner: { ...owner, model_id: 'other' } },
    },
    { id: 'splash-binding:exact', splash: { model_id, variant_id, owner } },
  ]
  const hub = createMockServiceHub({
    providers: {
      getProviders: async () => [{ provider: 'splash', models, settings: [] }],
    } as never,
  })
  expect(await prepareOnboardingSplash(entry!, hub)).toEqual({
    modelId: 'splash-binding:exact',
  })
  expect(installEngineBuildWithProgress).toHaveBeenCalledOnce()
  expect(acquireSplashJob).toHaveBeenCalledWith(
    entry!.jobId,
    undefined,
    entry!.plan
  )
})

it('matches a complete pinned MLX checkpoint without substituting a shard or revision', async () => {
  const [base] = await splashCandidates(false)
  const repo = 'AtomicChat/Flint-MLX'
  const files = ['model-1.safetensors', 'model-2.safetensors']
  const urls = files.map(
    (path) =>
      'https://huggingface.co/' + repo + '/resolve/' + revision + '/' + path
  )
  const entry = {
    ...base!,
    plan: {
      ...base!.plan,
      descriptor: { ...base!.plan.descriptor, format: 'mlx' as const },
      files: files.map((path) => ({
        ...base!.plan.files[0]!,
        source: { repo, revision, path },
      })),
    },
  }
  expect(
    matchesHardwareWeight(entry, urls[0]!, revision, undefined, urls)
  ).toBe(true)
  expect(
    matchesHardwareWeight(entry, urls[0]!, revision, undefined, urls.slice(1))
  ).toBe(false)
  expect(
    matchesHardwareWeight(entry, urls[0]!, revision, undefined, [
      urls[0]!,
      urls[1]!.replace(revision, 'c'.repeat(40)),
    ])
  ).toBe(false)
})
