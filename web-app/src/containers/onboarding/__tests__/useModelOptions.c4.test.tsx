/**
 * What the old first-run screen's suite proved about the list it offered that
 * the model step's options still have to: a fresh catalog, a scan that
 * honours the user's settings, plain names, one offer, and picks dealt by fit
 * and publisher.
 */
import { act, renderHook, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  projectAtomicModelCollection,
  type AtomicModelCatalog,
} from '@janhq/core'
import { useGeneralSetting } from '@/hooks/useGeneralSetting'
import { useModelProvider } from '@/hooks/useModelProvider'
import { describeHardware, type HardwareProfile } from '@/lib/hardware-tier'
import { recommendationCards } from '@/lib/onboarding/recommendation-cards'
import { quantLabel } from '@/lib/model-card'
import { unifiedChatModels } from '@/services/models/hf-catalog'
import type { RegistryManifest } from '@/services/recommended-models-registry'
import type { CatalogModel } from '@/services/models/types'

const mocks = vi.hoisted(() => ({
  scan: vi.fn(),
  fetchSources: vi.fn(async () => {}),
  refreshRegistry: vi.fn(async () => {}),
  refreshPicks: vi.fn(async () => {}),
  recommended: [] as { rec: Record<string, unknown>; model: unknown }[],
  picks: [] as { pick: Record<string, unknown>; model: unknown }[],
  profile: null as unknown,
}))

vi.mock('@/services/models/localScan', () => ({
  scanLocalModels: mocks.scan,
  collectImportedModelPaths: () => ['/models/already-imported.gguf'],
}))
vi.mock('@/services/models/downloadPreflight', () => ({
  getDownloadFreeSpace: async () => null,
}))
vi.mock('@/hooks/useResolvedRecommendedModels', () => ({
  useResolvedRecommendedModels: () => mocks.recommended,
}))
vi.mock('@/hooks/useStaffPicks', () => ({
  useStaffPicks: () => mocks.picks,
}))
vi.mock('@/hooks/useHardwareTier', () => ({
  useHardwareTier: () => ({
    tier: 'vram_8',
    profile: mocks.profile,
    ready: true,
  }),
}))
vi.mock('@/hooks/useModelSources', () => ({
  useModelSources: (select: (state: unknown) => unknown) =>
    select({ sources: [], fetchSources: mocks.fetchSources, loading: false }),
}))
vi.mock('@/stores/recommended-models-registry-store', () => ({
  useRecommendedModelsRegistryStore: {
    getState: () => ({ refresh: mocks.refreshRegistry }),
  },
}))
vi.mock('@/stores/staff-picks-store', () => ({
  useStaffPicksStore: { getState: () => ({ refresh: mocks.refreshPicks }) },
}))

import { useModelOptions } from '../useModelOptions'

const gguf = (repo: string, sizeGb: number): CatalogModel =>
  ({
    model_name: repo,
    developer: repo.split('/')[0],
    description: '',
    downloads: 0,
    quants: [
      {
        model_id: `${repo.split('/')[1]}-Q4_K_M`,
        path: `https://huggingface.co/${repo}/q4.gguf`,
        file_size: `${sizeGb} GB`,
      },
    ],
  }) as CatalogModel

const rung = (repo: string, sizeGb: number) => ({
  rec: { modelName: repo },
  model: gguf(repo, sizeGb),
})
const pick = (repo: string, sizeGb: number, title?: string) => ({
  pick: { model_name: repo, title },
  model: gguf(repo, sizeGb),
})

/** An 8 GiB card: past it llama.cpp spills into system RAM and still runs. */
const card: HardwareProfile = {
  tier: 'vram_8',
  memoryKind: 'vram',
  budgetMib: 8 * 1024,
  systemRamMib: 32 * 1024,
  vramMib: 8 * 1024,
  hardCeiling: false,
}

const catalog: AtomicModelCatalog = JSON.parse(
  readFileSync(
    resolve(
      __dirname,
      '../../../../../core/src/browser/modelCatalogBaseline.json'
    ),
    'utf8'
  )
)
const manifest = projectAtomicModelCollection(
  catalog,
  'recommended'
) as unknown as RegistryManifest
const cards = new Map(
  unifiedChatModels(catalog).map((model) => [
    `${model.model_name}@${model.revision}`,
    model,
  ])
)

function setCatalogTier(tier: keyof NonNullable<RegistryManifest['tiers']>) {
  const configured = manifest.tiers![tier]!
  const names = new Set(configured.map((r) => r.model_name))
  const pool = manifest.recommendations.filter((r) => !names.has(r.model_name))
  mocks.recommended = [...configured, ...pool].map((entry, index) => ({
    rec: {
      modelName: entry.model_name,
      fromTier: index < configured.length,
      quant: entry.quant,
      mmprojQuant: entry.mmproj_quant,
    },
    model: cards.get(`${entry.model_name}@${entry.revision}`),
  }))
  return configured
}

async function options() {
  const hook = renderHook(() => useModelOptions())
  await waitFor(() => expect(hook.result.current.ready).toBe(true))
  return hook.result.current
}

describe('model step options, as the old setup screen proved them', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.scan.mockResolvedValue([])
    mocks.profile = card
    mocks.recommended = [rung('AtomicChat/Qwen3.5-4B-GGUF', 2.5)]
    mocks.picks = []
    useModelProvider.setState({ providers: [] } as never)
    useGeneralSetting.setState({ scanLocalModels: true, localScanFolders: [] })
  })

  it('asks for a fresh offer and fresh Hub picks, past the hour-long cache', async () => {
    // A cache written before the manifest changed is served without any
    // network call, so the step would offer models the manifest no longer
    // lists. The picks under the offer are the Hub's manifest: same rule.
    await options()

    expect(mocks.refreshRegistry.mock.calls).toEqual([[{ force: true }]])
    expect(mocks.refreshPicks.mock.calls).toEqual([[{ force: true }]])
    expect(mocks.fetchSources.mock.calls).toHaveLength(1)
  })

  it('scans with the user’s own settings, past what the library already holds', async () => {
    useGeneralSetting.setState({
      scanLocalModels: false,
      localScanFolders: ['/Volumes/models'],
    })

    await options()

    expect(mocks.scan.mock.calls).toEqual([
      [
        {
          enabled: false,
          extraRoots: ['/Volumes/models'],
          importedPaths: ['/models/already-imported.gguf'],
        },
      ],
    ])
  })

  it('names the offer in plain words, without the repository or the packaging', async () => {
    const { recommended } = await options()

    expect(recommended[0].title).toBe('Qwen3.5 4B')
  })

  it('does not use the flat fallback pool as extra tier slots', async () => {
    mocks.recommended = [
      rung('AtomicChat/Qwen3.5-4B-GGUF', 2.5),
      rung('AtomicChat/Qwen3.5-9B-GGUF', 5.2),
    ]

    const { recommended } = await options()

    expect(recommended.map((row) => row.catalog.model_name)).toEqual([
      'AtomicChat/Qwen3.5-4B-GGUF',
    ])
  })

  it.each([16, 24, 32, 48, 64, 96])(
    'resolves all three edition pairs from the catalog at %i GiB on Mac',
    async (size) => {
      const profile = describeHardware({
        os_type: 'macos',
        cpu: { arch: 'arm64' },
        total_memory: size * 1024,
        gpus: [],
      })!
      mocks.profile = profile
      const configured = setCatalogTier(profile.tier)
      const { result } = renderHook(() => useModelOptions({ simple: true }))
      await waitFor(() => expect(result.current.ready).toBe(true))
      const { recommended, editions } = result.current
      const pairs = recommendationCards([...recommended, ...editions])
      expect(pairs).toHaveLength(3)
      expect(recommended.map((row) => row.catalog.model_name)).toEqual(
        configured.map((entry) => entry.model_name)
      )
      for (const [i, pair] of pairs.entries()) {
        expect(pair.standard?.variant?.path, pair.key).toBeTruthy()
        expect(pair.uncensored?.variant?.path, pair.key).toBeTruthy()
        expect(pair.standard!.taskId).not.toBe(pair.uncensored!.taskId)
        for (const row of [pair.standard!, pair.uncensored!]) {
          expect(row.variant!.path).toContain(row.catalog.model_name)
          expect(quantLabel(row.taskId.replace(/-PLE$/, ''))).toBe(
            configured[i].quant
          )
          if (configured[i].mmproj_quant)
            expect(row.mmprojPath).toContain(row.catalog.model_name)
        }
      }
    }
  )

  it.each(['windows', 'linux', 'macos'])(
    'resolves both exact Glimmer weights across every configured %s tier',
    async (os) => {
      const mac = os === 'macos'
      const sizes = [16, 24, 32, 48, 64, 96, 128, 192]
      if (!mac) sizes.unshift(8, 12)
      for (const size of sizes) {
        const profile = describeHardware({
          os_type: os,
          cpu: { arch: mac ? 'arm64' : 'x86_64' },
          total_memory: (mac ? size : 16) * 1024,
          gpus: mac ? [] : [{ total_memory: size * 1024 }],
        })!
        mocks.profile = profile
        const tier = setCatalogTier(profile.tier)
        const pin = tier.find((item) =>
          item.model_name.includes('Muse-Glimmer')
        )!
        const hook = renderHook(() => useModelOptions({ simple: true }))
        await waitFor(() => expect(hook.result.current.ready).toBe(true))
        const { recommended, editions } = hook.result.current
        const pair = recommendationCards([...recommended, ...editions]).find(
          (card) => card.key.includes('muse-glimmer')
        )
        expect(pair?.defaultUncensored, profile.tier).toBe(true)
        for (const edited of [true, false]) {
          const option = edited ? pair!.uncensored! : pair!.standard!
          const name = 'Muse-Glimmer-1.5-30B' + (edited ? '-Uncensored' : '')
          const repo = 'AtomicChat/' + name + '-GGUF'
          const revision = catalog.models['chat:' + repo].definition.revision
          expect(option.catalog.model_name).toBe(repo)
          expect(option.catalog.revision).toBe(revision)
          expect(option.taskId).toBe('AtomicChat/' + name + '-' + pin.quant)
          expect(option.variant?.path).toContain(
            repo +
              '/resolve/' +
              revision +
              '/' +
              name +
              '-' +
              pin.quant +
              '.gguf'
          )
          expect(option.mmprojPath).toBeUndefined()
        }
        hook.unmount()
      }
    }
  )

  it('offers the three pinned downloads in order for every nominal desktop tier', async () => {
    const profiles = {
      windows: [0, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192],
      macos: [8, 16, 24, 32, 48, 64, 96, 128, 192],
    }
    for (const [os, capacities] of Object.entries(profiles)) {
      for (const size of capacities) {
        const profile = describeHardware({
          os_type: os,
          cpu: { arch: os === 'macos' ? 'arm64' : 'x86_64' },
          total_memory: (os === 'macos' ? size : 32) * 1024,
          gpus: os === 'windows' && size ? [{ total_memory: size * 1024 }] : [],
        })!
        mocks.profile = profile
        const configured = setCatalogTier(profile.tier)
        const { recommended } = await options()
        expect(
          recommended.map((row) => row.catalog.model_name),
          profile.tier
        ).toEqual(configured.map((entry) => entry.model_name))
        expect(recommended.map((row) => row.bestFit)).toEqual([
          true,
          false,
          false,
        ])
        if (profile.tier === 'unified_24') {
          const qwen = recommended[1]
          expect(qwen.catalog.model_name).toBe(
            'AtomicChat/Qwen4-35B-A3B-Uncensored-GGUF'
          )
          expect(qwen.fit).toBe('warn')
          expect(qwen.sizeBytes).toBeGreaterThan(24 * 0.85 * 1024 ** 3)
          expect(qwen.residentBytes).toBeLessThan(24 * 0.85 * 1024 ** 3)
        }
      }
    }
  })

  it.each([
    [
      16,
      false,
      'Qwen4-35B-A3B-Uncensored-GGUF',
      'Muse-Glimmer-1.5-30B-Uncensored-GGUF',
    ],
    [8, false, 'Qwen3.5-4B-GGUF', 'LFM3-1.7B-Uncensored-GGUF'],
    [16, true, 'Qwen3.5-4B-GGUF', 'LFM3-1.7B-Uncensored-GGUF'],
    [0, false, 'Qwen3.5-4B-GGUF', 'LFM3-1.7B-Uncensored-GGUF'],
  ] as const)(
    'uses RAM for an 8 GiB GPU with %s GiB RAM (integrated=%s)',
    async (ram, integrated, alternative, edited) => {
      mocks.profile = describeHardware({
        os_type: 'windows',
        total_memory: ram * 1024,
        gpus: [
          {
            total_memory: 8192,
            vulkan_info: {
              device_type: integrated ? 'IntegratedGpu' : 'DiscreteGpu',
            },
          },
        ],
      })
      setCatalogTier('vram_8')
      const { recommended } = await options()
      expect(recommended.map((r) => r.catalog.model_name)).toEqual([
        'AtomicChat/LFM3-1.7B-GGUF',
        'AtomicChat/' + alternative,
        'AtomicChat/' + edited,
      ])
      if (alternative.startsWith('Qwen4')) {
        const row = recommended[1]
        expect(row.variant?.model_id).toMatch(/-IQ2_XS$/)
        expect(row.mmprojPath).toMatch(/-F16\.gguf$/i)
        expect(row.sizeBytes! / 1024 ** 3).toBeCloseTo(23.4, 1)
        expect(row.residentBytes! / 1024 ** 3).toBeCloseTo(12.7, 1)
        expect(row.usesSystemRam).toBe(true)
        expect(row.fit).toBe('warn')
        expect(recommended[2].variant?.model_id).toMatch(/-IQ3_S$/)
        expect(recommended[2].mmprojPath).toBeUndefined()
      }
    }
  )

  it('offers a lighter pinned Uncensored build when the tier download is already installed', async () => {
    setCatalogTier('vram_8')
    const original = (await options()).recommended[2]
    act(() => {
      useModelProvider.setState({
        providers: [
          {
            provider: original.provider,
            models: [{ id: original.taskId, name: original.title }],
          },
        ],
      } as never)
    })
    const { recommended } = await options()
    expect(recommended).toHaveLength(3)
    expect(recommended[2].catalog.model_name).toBe(
      'AtomicChat/LFM2.5-24B-A2B-Uncensored-GGUF'
    )
    expect(recommended.map((row) => row.taskId)).not.toContain(original.taskId)
  })

  it('uses the pinned fallback when hardware or the tier card is unavailable', async () => {
    mocks.profile = null
    setCatalogTier('vram_8')
    mocks.recommended[0].model = null
    mocks.picks = [pick('AtomicChat/Ornith-1.5-9B-GGUF', 3)]
    const { recommended } = await options()
    expect(recommended.map((row) => row.catalog.model_name)).toEqual([
      'AtomicChat/Qwen3.5-4B-GGUF',
      'LiquidAI/LFM2.5-1.2B-Instruct-GGUF',
      'AtomicChat/LFM3-1.7B-Uncensored-GGUF',
    ])
  })

  it('does not list the offer a second time when it is also a Hub pick', async () => {
    mocks.picks = [
      pick('AtomicChat/Qwen3.5-4B-GGUF', 2.5, 'Qwen3.5 4B'),
      pick('google/gemma-3-4b-it-GGUF', 3, 'Gemma 3 4B'),
    ]

    const { recommended } = await options()

    expect(recommended.map((row) => row.title)).toEqual([
      'Qwen3.5 4B',
      'Gemma 3 4B',
    ])
  })

  it('lists the picks on their own when the registry has no offer', async () => {
    mocks.recommended = []
    mocks.picks = [
      pick('google/gemma-3-4b-it-GGUF', 3, 'Gemma 3 4B'),
      pick('ibm-granite/granite-4.0-micro-GGUF', 2, 'Granite 4 Micro'),
    ]

    const { recommended } = await options()

    // Nothing is promoted, and positions start at 0: there is no offer to
    // leave room for.
    expect(
      recommended.map((row) => [row.title, row.bestFit, row.position])
    ).toEqual([
      ['Gemma 3 4B', false, 0],
      ['Granite 4 Micro', false, 1],
    ])
  })

  it('fills open recommendation slots without requiring spill into system RAM', async () => {
    mocks.picks = [
      pick('mistralai/Mistral-Small-24B-GGUF', 14, 'Mistral Small'),
      pick('meta-llama/Llama-3.1-8B-GGUF', 6, 'Llama 3.1 8B'),
      pick('google/gemma-3-4b-it-GGUF', 3, 'Gemma 3 4B'),
    ]

    const { recommended } = await options()

    expect(recommended.map((row) => [row.title, row.fit])).toEqual([
      ['Qwen3.5 4B', 'ok'],
      ['Gemma 3 4B', 'ok'],
      ['Llama 3.1 8B', 'warn'],
    ])
  })

  it('deals the picks so two from one publisher never sit together, starting away from the offer', async () => {
    // The offer counts as the row above the list: it is Qwen here, so the
    // first pick may not be.
    mocks.picks = [
      pick('unsloth/Qwen3.5-2B-GGUF', 1.5, 'Qwen3.5 2B'),
      pick('unsloth/Qwen3.5-0.8B-GGUF', 0.6, 'Qwen3.5 0.8B'),
      pick('google/gemma-3-4b-it-GGUF', 3, 'Gemma 3 4B'),
    ]

    const { recommended } = await options()

    expect(recommended.map((row) => row.title)).toEqual([
      'Qwen3.5 4B',
      'Gemma 3 4B',
      'Qwen3.5 2B',
    ])
  })

  it('judges a CPU-only machine by its memory', async () => {
    mocks.profile = {
      tier: 'cpu_only',
      memoryKind: 'system',
      budgetMib: 32 * 1024,
      systemRamMib: 32 * 1024,
      vramMib: 0,
      hardCeiling: false,
    }

    const { recommended } = await options()

    expect(recommended[0].fit).toBe('ok')
  })

  it('leaves out a pick whose catalog card has not resolved', async () => {
    // The old screen held a disabled row for it; the step offers only what
    // it can start the moment the user presses Continue.
    mocks.picks = [
      { pick: { model_name: 'unsloth/DeepSeek-V4-Flash-GGUF' }, model: null },
      pick('google/gemma-3-4b-it-GGUF', 3, 'Gemma 3 4B'),
    ]

    const { recommended } = await options()

    expect(recommended.map((row) => row.title)).toEqual([
      'Qwen3.5 4B',
      'Gemma 3 4B',
    ])
  })
})
