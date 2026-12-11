import { beforeEach, describe, expect, it, vi } from 'vitest'
import { atomicModelCatalogBaseline } from '@janhq/core'
import {
  strataCatalogRows,
  fetchStrataCatalog,
} from '@/services/strata/catalog'
import strataFixture from '@/services/strata/__tests__/fixtures/catalog.json'
import {
  fastFlowLmModels,
  fetchFastFlowLmModels,
} from '@/services/fastflowlm/catalog'
import {
  checkFastFlowLmModel,
  fastFlowLmAccelerators,
} from '@/services/fastflowlm/core'
import { checkStrataModel } from '@/services/strata/core'
import { geniexAccelerators } from '@/services/geniex/core'
import {
  liteRtLmAccelerators,
  checkLiteRtLmModel,
} from '@/services/litert-lm/core'
import { fetchLiteRtLmList } from '@/services/litert-lm/curated'
import { engineBuildCatalog } from '@/services/engine-builds/core'
import { installStrataEngine } from '@/services/strata/engine'
import { installStrata } from '@/services/strata/install'
import { installFastFlowLm } from '@/services/fastflowlm/install'
import { createMockServiceHub } from '@/test/service-hub'
import { useModelProvider } from '@/hooks/useModelProvider'
import {
  discoverHardwareModels,
  matchesHardwareWeight,
} from '../hardware-models'
import { prepareHardwareModel } from '../install-hardware-model'

vi.mock('@/services/engine-builds/core')
vi.mock('@/services/strata/catalog', async (original) => ({
  ...(await original<object>()),
  fetchStrataCatalog: vi.fn(),
}))
vi.mock('@/services/fastflowlm/catalog', async (original) => ({
  ...(await original<object>()),
  fetchFastFlowLmModels: vi.fn(),
}))
vi.mock('@/services/fastflowlm/core')
vi.mock('@/services/fastflowlm/install')
vi.mock('@/services/geniex/core')
vi.mock('@/services/litert-lm/core')
vi.mock('@/services/litert-lm/curated')
vi.mock('@/services/strata/core')
vi.mock('@/services/strata/install')
vi.mock('@/services/strata/engine')

const descriptor = strataCatalogRows(strataFixture)[0]!.strata!
const strata = { provider: 'strata', descriptor } as const
const flm = {
  provider: 'fastflowlm',
  descriptor: fastFlowLmModels(atomicModelCatalogBaseline())[0]!,
} as const
const budget = {
  hasToken: true,
  installed: [],
  weights: [],
  memoryBytes: null,
  freeBytes: null,
}
const services = createMockServiceHub()
beforeEach(() => {
  vi.resetAllMocks()
  useModelProvider.setState({ providers: [] })
  vi.mocked(engineBuildCatalog).mockResolvedValue({
    host_backend_id: descriptor.compatible_variants[0],
    manifest: { tag: 'release' },
  } as never)
})

describe('hardware-specific first run', () => {
  it('only offers Strata for the published host variant and model verdict', async () => {
    vi.mocked(fetchStrataCatalog).mockResolvedValue([
      { strata: descriptor },
    ] as never)
    vi.mocked(checkStrataModel).mockResolvedValue({ verdict: 'ok' } as never)
    expect(await discoverHardwareModels('strata', budget)).toEqual([strata])
    vi.mocked(checkStrataModel).mockResolvedValue({
      verdict: 'insufficient-memory',
    } as never)
    expect(await discoverHardwareModels('strata', budget)).toEqual([])
    vi.mocked(engineBuildCatalog).mockResolvedValue({
      host_backend_id: 'other',
    } as never)
    expect(await discoverHardwareModels('strata', budget)).toEqual([])
  })

  it('preserves the weight, revision, repository and selected projector', () => {
    const source = descriptor.sources[0]!
    const url = `https://huggingface.co/${source.repo}/resolve/${source.revision}/${descriptor.inputs.weights[0]}`
    expect(matchesHardwareWeight(strata, url)).toBe(true)
    expect(matchesHardwareWeight(strata, url + '.other')).toBe(false)
    expect(
      matchesHardwareWeight(strata, url.replace(source.revision, 'main'))
    ).toBe(false)
    expect(
      matchesHardwareWeight(
        strata,
        url.replace(source.revision, 'main'),
        source.revision
      )
    ).toBe(true)
    expect(
      matchesHardwareWeight(strata, url.replace(source.repo, 'other/repo'))
    ).toBe(false)
    expect(
      matchesHardwareWeight(strata, url, undefined, url + '.wrong-projector')
    ).toBe(false)
  })

  it('requires an XDNA 2 device for FLM and a supported model on it', async () => {
    vi.mocked(fastFlowLmAccelerators).mockResolvedValue({
      devices: [{ generation: 'xdna1' }],
    } as never)
    expect(await discoverHardwareModels('fastflowlm', budget)).toEqual([])
    expect(fetchFastFlowLmModels).not.toHaveBeenCalled()
    vi.mocked(fastFlowLmAccelerators).mockResolvedValue({
      devices: [{ generation: 'xdna2' }],
    } as never)
    vi.mocked(fetchFastFlowLmModels).mockResolvedValue([flm.descriptor])
    vi.mocked(checkFastFlowLmModel).mockResolvedValue({
      verdict: 'engine-not-installed',
    } as never)
    expect(await discoverHardwareModels('fastflowlm', budget)).toEqual([flm])
    vi.mocked(checkFastFlowLmModel).mockResolvedValue({
      verdict: 'invalid-installation',
    } as never)
    expect(await discoverHardwareModels('fastflowlm', budget)).toEqual([])
  })

  it('keeps NPU recommendations off GPU-only machines', async () => {
    vi.mocked(geniexAccelerators).mockResolvedValue({
      chip: null,
      accelerators: [{ device: 'gpu' }],
    } as never)
    expect(await discoverHardwareModels('geniex', budget)).toEqual([])
    vi.mocked(liteRtLmAccelerators).mockResolvedValue({
      installed: false,
      npu: null,
    } as never)
    vi.mocked(checkLiteRtLmModel).mockResolvedValue({
      verdict: 'accelerator-unavailable',
    } as never)
    expect(await discoverHardwareModels('litert-lm', budget)).toEqual([])
    expect(fetchLiteRtLmList).not.toHaveBeenCalled()
  })

  it('checks the model again after engine installation and respects a refusal', async () => {
    vi.mocked(checkStrataModel)
      .mockResolvedValueOnce({ verdict: 'engine-not-installed' } as never)
      .mockResolvedValueOnce({
        verdict: 'insufficient-disk',
        reason: 'insufficient disk',
      } as never)
    await expect(prepareHardwareModel(strata, services)).rejects.toThrow(
      'insufficient disk'
    )
    expect(installStrataEngine).toHaveBeenCalledOnce()
    expect(installStrata).not.toHaveBeenCalled()
  })

  it('registers the prepared Strata variant with its native provider', async () => {
    vi.mocked(checkStrataModel).mockResolvedValue({ verdict: 'ok' } as never)
    const providers = [
      {
        provider: 'strata',
        active: true,
        settings: [],
        models: [{ id: descriptor.variant_id }],
      },
    ]
    const hub = createMockServiceHub({
      providers: {
        getProviders: vi.fn().mockResolvedValue(providers),
      } as never,
    })
    await expect(prepareHardwareModel(strata, hub)).resolves.toBe('ready')
    expect(installStrata).toHaveBeenCalledWith(descriptor, undefined)
    expect(
      useModelProvider
        .getState()
        .providers.some(
          (p) =>
            p.provider === 'strata' &&
            p.models.some((m) => m.id === descriptor.variant_id)
        )
    ).toBe(true)
  })

  it('recognizes the Intel NPU generation on a clean host before installing LiteRT', async () => {
    vi.mocked(liteRtLmAccelerators).mockResolvedValue({
      installed: false,
      npu: null,
    } as never)
    vi.mocked(checkLiteRtLmModel).mockImplementation(async ({ npu }) => ({
      verdict:
        npu === 'intel-ptl'
          ? 'engine-not-installed'
          : 'accelerator-unavailable',
      reason: null,
    }))
    const variant = {
      id: 'test-intel',
      backend: 'npu',
      npu: 'intel-ptl',
      platforms: ['win-x64', 'linux-x64', 'macos-arm64'],
      file: { size: 1024 },
    }
    vi.mocked(fetchLiteRtLmList).mockResolvedValue({
      list: {
        models: [
          {
            id: 'test',
            name: 'Test',
            variants: [variant, { ...variant, id: 'other', npu: 'intel-lnl' }],
          },
        ],
      },
    } as never)
    const result = await discoverHardwareModels('litert-lm', budget)
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      provider: 'litert-lm',
      variant: { id: 'test-intel' },
    })
  })

  it('keeps FastFlowLM host preparation explicit', async () => {
    vi.mocked(checkFastFlowLmModel).mockResolvedValue({
      verdict: 'environment-not-ready',
    } as never)
    expect(await prepareHardwareModel(flm, services)).toBe(
      'environment-not-ready'
    )
    expect(installFastFlowLm).not.toHaveBeenCalled()
  })
})
