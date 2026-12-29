import { describe, expect, it, vi } from 'vitest'
import type { EngineVersions } from '@/services/engines/types'
import {
  onboardingEngines,
  fitsBundledEngine,
  resolvePrismFile,
} from '../engines'
import { chatChoiceForEngine } from '../jobs'

const choice = {
  provider: 'llamacpp-upstream',
  modelId: 'model-Q4',
  title: 'Model',
  source: 'library' as const,
  matchIds: ['model-Q4'],
}
const host = {
  choice,
  engines: {},
  providers: ['llamacpp-upstream'],
  gpu: null,
  appleSilicon: false,
  atomicSupported: false,
}
const engineVersionsFixture = (installed: boolean) =>
  ({
    active: installed ? { version: 'v1', variant: 'metal' } : null,
    latest: { version: 'v2', variant: 'metal' },
  }) as EngineVersions

describe('first-run engine recommendations', () => {
  it('keeps bundled GGUF available when detection has no answer', () => {
    expect(onboardingEngines(host)).toEqual([
      { id: 'llamacpp-upstream', description: 'bundled' },
    ])
    expect(onboardingEngines({ ...host, choice: null })).toEqual(
      onboardingEngines(host)
    )
  })
  it('offers the hardware probe’s exact build and omits the installed TurboQuant engine', () => {
    expect(
      onboardingEngines({
        ...host,
        gpu: { recommendedCategory: 'Vulkan', recommendedBackend: 'v3/vulkan' },
        engines: { llamacpp: engineVersionsFixture(true) },
        providers: [...host.providers, 'llamacpp'],
      }).map((row) => [row.description, row.install])
    ).toEqual([
      ['gpu', 'v3/vulkan'],
      ['bundled', undefined],
    ])
    expect(chatChoiceForEngine(choice, 'llamacpp')).toEqual({
      ...choice,
      provider: 'llamacpp',
    })
  })
  it('prefers verified hardware engines and keeps GGUF fallback options', () => {
    const strata = { provider: 'strata' } as const
    const npu = { provider: 'fastflowlm' } as const
    const device = {
      ...host,
      providers: [...host.providers, 'strata'],
      hardwareModels: [strata, strata, npu] as never,
    }
    expect(onboardingEngines(device).map((row) => row.id)).toEqual([
      'strata',
      'llamacpp-upstream',
    ])
    expect(
      onboardingEngines({ ...device, choice: null }).map((row) => row.id)
    ).toEqual(['llamacpp-upstream'])
    expect(
      onboardingEngines({
        ...device,
        providers: ['fastflowlm'],
        choice: { ...choice, provider: 'fastflowlm' },
      })
    ).toEqual([
      { id: 'fastflowlm', description: 'fastflowlm', hardwareModel: npu },
    ])
  })
  it('limits MLX to a supported Mac and never hands an MLX file to llama.cpp', () => {
    const mlx = {
      ...host,
      choice: { ...choice, provider: 'mlx' },
      engines: { mlx: engineVersionsFixture(false) },
      providers: ['mlx'],
    }
    expect(onboardingEngines(mlx)).toEqual([])
    expect(onboardingEngines({ ...mlx, appleSilicon: true })).toEqual([
      { id: 'mlx', description: 'mlx', install: 'v2/metal' },
    ])
    expect(fitsBundledEngine(mlx.choice)).toBe(false)
    expect(chatChoiceForEngine(mlx.choice, 'llamacpp-upstream')).toBeNull()
  })
  it('requires a published build and a model-qualified engine', () => {
    expect(
      onboardingEngines({
        ...host,
        choice: { ...choice, provider: 'atomic-prism' },
      })
    ).toEqual([])
    expect(
      onboardingEngines({
        ...host,
        choice: { ...choice, provider: 'atomic-prism' },
        providers: ['atomic-prism'],
        engines: { 'atomic-prism': engineVersionsFixture(true) },
      })
    ).toEqual([{ id: 'atomic-prism', description: 'prism' }])
    const atomic = {
      ...host,
      engines: { 'atomic-engine': engineVersionsFixture(true) },
      providers: ['atomic-engine'],
    }
    expect(onboardingEngines(atomic)).toEqual(onboardingEngines(host))
    expect(
      onboardingEngines({ ...atomic, atomicSupported: true }).at(-1)?.id
    ).toBe('atomic-engine')
    expect(chatChoiceForEngine(choice, 'mlx')).toBeNull()
  })
})

it('resolves the selected file and required build within one Prism family', async () => {
  const url = 'https://huggingface.co/prism/Bonsai/resolve/main/choice.gguf'
  const checkCompatibility = vi.fn()
  const prismCatalog = vi.fn()
  const service = {
    isSupported: () => true,
    checkCompatibility,
    prismCatalog,
  } as never
  expect(await resolvePrismFile(service, 'local.gguf')).toEqual({
    provider: 'atomic-prism',
  })
  checkCompatibility.mockResolvedValue({
    outcome: 'compatible',
    provider: null,
  })
  expect(await resolvePrismFile(service, url)).toEqual({
    provider: 'llamacpp-upstream',
  })
  checkCompatibility.mockResolvedValue({
    outcome: 'compatible',
    provider: 'atomic-prism',
  })
  expect(await resolvePrismFile(service, url)).toEqual({
    provider: 'atomic-prism',
  })
  checkCompatibility.mockResolvedValue({
    outcome: 'legacy_artifact',
    reason: 'old packing',
  })
  await expect(resolvePrismFile(service, url)).rejects.toThrow('old packing')
  checkCompatibility.mockResolvedValue({
    outcome: 'engine_update_required',
    provider: 'atomic-prism',
    min_prism_build: 9100,
    requires: ['pq'],
  })
  prismCatalog.mockResolvedValue({ recommended: 'v2/metal' })
  const prismChoice = { ...choice, ...(await resolvePrismFile(service, url)) }
  expect(prismCatalog).toHaveBeenCalledWith({
    min_build: 9100,
    requires: ['pq'],
  })
  const prismHost = {
    ...host,
    providers: ['atomic-prism'],
    choice: prismChoice,
    engines: { 'atomic-prism': engineVersionsFixture(true) },
  }
  expect(onboardingEngines(prismHost)).toEqual([
    { id: 'atomic-prism', description: 'prism', install: 'v2/metal' },
  ])
  expect(
    onboardingEngines({
      ...prismHost,
      choice: { ...prismChoice, prismBuild: 'v1/metal' },
    })
  ).toEqual([{ id: 'atomic-prism', description: 'prism' }])
  prismCatalog.mockRejectedValueOnce({ code: 'BACKEND_BUILD_UNAVAILABLE' })
  expect(
    onboardingEngines({
      ...prismHost,
      choice: { ...choice, ...(await resolvePrismFile(service, url)) },
    })
  ).toEqual([])
  prismCatalog.mockRejectedValueOnce(new Error('offline'))
  await expect(resolvePrismFile(service, url)).rejects.toThrow('offline')
})

it('gates v5 downloads on the current catalog even with an active build, preserving library and older models', () => {
  const active = {
    ...host,
    engines: { 'atomic-engine': engineVersionsFixture(true) },
    providers: ['atomic-engine'],
    atomicSupported: true,
  }
  const offered = (
    id: string,
    source: 'library' | 'download',
    atomicEngineFile?: boolean
  ) =>
    onboardingEngines({
      ...active,
      choice: {
        ...choice,
        modelId: id,
        matchIds: [id],
        source,
        atomicEngineFile,
      },
    }).some((option) => option.id === 'atomic-engine')
  const nano = 'NemoChonk-Nano-95B-A7B-Preview-Q4_K_M'
  for (const id of [
    'AtomicChat/Muse-Glimmer-1_5-30B-GSQ-RCO-7460M-IQ2_XXS_XS',
    'AtomicChat/Muse-Glimmer-1.5-30B-IQ4_XS',
    'AtomicChat/' + nano,
    'AtomicChat/' + nano + '/' + nano,
  ]) {
    expect(offered(id, 'download', false)).toBe(false)
    expect(offered(id, 'download')).toBe(false)
    expect(offered(id, 'download', true)).toBe(true)
    expect(offered(id, 'library', false)).toBe(true)
  }
  expect(offered('AtomicChat/Qwen4-35B-A3B-AD-IQ2_XS', 'download')).toBe(true)
})

it('offers a published native build for an eligible Atomic Engine file and omits unavailable runtimes', () => {
  const atomic = {
    ...host,
    choice: { ...choice, atomicEngineFile: true },
    providers: ['atomic-engine'],
    engines: { 'atomic-engine': engineVersionsFixture(false) },
  }
  expect(onboardingEngines(atomic).at(-1)).toMatchObject({
    id: 'atomic-engine',
    install: 'v2/metal',
  })
  expect(onboardingEngines({ ...atomic, engines: {} })).toEqual(
    onboardingEngines(host)
  )
  expect(
    onboardingEngines({
      ...atomic,
      engines: {
        'atomic-engine': { active: null, latest: null } as EngineVersions,
      },
    })
  ).toEqual(onboardingEngines(host))
  expect(fitsBundledEngine({ ...choice, provider: 'llamacpp' })).toBe(true)
})
