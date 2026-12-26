import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { describeHardware, type HardwareProfile } from '@/lib/hardware-tier'
import type { LocalModelCandidate } from '@/services/models/localScan'
import type { CatalogModel } from '@/services/models/types'

const mocks = vi.hoisted(() => ({
  scan: vi.fn(),
  flmHub: vi.fn(),
  recommended: [] as { rec: Record<string, unknown>; model: unknown }[],
  picks: [] as { pick: Record<string, unknown>; model: unknown }[],
  providers: [] as unknown[],
  sources: [] as unknown[],
  profile: null as unknown,
  tierReady: true,
  tier: 'unified_16',
  /** The tier's own offer, when a test gives one per tier. */
  recommendedByTier: null as null | Record<
    string,
    { rec: Record<string, unknown>; model: unknown }[]
  >,
}))

vi.mock('@/hooks/useFastFlowLmHub', () => ({
  useFastFlowLmHubVisible: () => true,
  useFastFlowLmHub: mocks.flmHub,
}))
vi.mock('@/i18n/react-i18next-compat', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@/services/models/localScan', () => ({
  scanLocalModels: mocks.scan,
  collectImportedModelPaths: () => [],
}))
vi.mock('@/services/models/downloadPreflight', () => ({
  getDownloadFreeSpace: async () => ({
    available: 84 * 1024 ** 3,
    headroom: 0,
  }),
}))
vi.mock('@/hooks/useResolvedRecommendedModels', () => ({
  useResolvedRecommendedModels: (_sources: unknown, tier: string) =>
    mocks.recommendedByTier?.[tier] ?? mocks.recommended,
}))
vi.mock('@/hooks/useStaffPicks', () => ({
  useStaffPicks: () => mocks.picks,
}))
vi.mock('@/hooks/useHardwareTier', () => ({
  useHardwareTier: () => ({
    tier: mocks.tier,
    profile: mocks.profile,
    ready: mocks.tierReady,
  }),
}))
vi.mock('@/hooks/useModelSources', () => ({
  useModelSources: (select: (state: unknown) => unknown) =>
    select({
      sources: mocks.sources,
      fetchSources: async () => {},
      loading: false,
    }),
}))
vi.mock('@/stores/recommended-models-registry-store', () => ({
  useRecommendedModelsRegistryStore: { getState: () => ({ refresh: vi.fn() }) },
}))
vi.mock('@/stores/staff-picks-store', () => ({
  useStaffPicksStore: { getState: () => ({ refresh: vi.fn() }) },
}))

import { useHardware } from '@/hooks/useHardware'
import { useModelProvider } from '@/hooks/useModelProvider'

import {
  HARDWARE_TIER_DEADLINE_MS,
  MODEL_INPUT_DEADLINE_MS,
  useModelOptions,
} from '../useModelOptions'

const gguf = (
  name: string,
  sizeGb: number,
  { tags = [], downloads = 0 }: { tags?: string[]; downloads?: number } = {}
): CatalogModel =>
  ({
    model_name: name,
    developer: name.split('/')[0],
    description: tags.length ? `**Tags**: ${tags.join(', ')}` : '',
    downloads,
    quants: [
      {
        model_id: `${name.split('/')[1]}-Q4_K_M`,
        path: `https://huggingface.co/${name}/q4.gguf`,
        file_size: `${sizeGb} GB`,
      },
    ],
  }) as CatalogModel

const machine: HardwareProfile = {
  tier: 'unified_16',
  memoryKind: 'unified',
  budgetMib: 10 * 1024,
  systemRamMib: 16 * 1024,
  vramMib: 0,
  hardCeiling: true,
}

describe('model step options', () => {
  beforeEach(() => {
    vi.useRealTimers()
    mocks.scan.mockReset().mockResolvedValue([])
    mocks.profile = machine
    mocks.tierReady = true
    mocks.tier = 'unified_16'
    mocks.recommendedByTier = null
    mocks.recommended = [
      {
        rec: { modelName: 'unsloth/Qwen3.5-4B' },
        model: gguf('unsloth/Qwen3.5-4B', 2.5),
      },
    ]
    mocks.picks = []
    mocks.sources = []
    mocks.flmHub.mockClear()
    useModelProvider.setState({ providers: [] } as never)
    useHardware.setState((state) => ({
      hardwareData: {
        ...state.hardwareData,
        cpu: { ...state.hardwareData.cpu, name: 'Apple M2' },
      },
    }))
  })

  it('keeps an installed recommendation in Simple without filling spare slots from Hub', async () => {
    const name = 'AtomicChat/Qwen3.5-4B-GGUF'
    const model = gguf(name, 2.5)
    mocks.recommended = [{ rec: { modelName: name, fromTier: true }, model }]
    mocks.picks = [
      {
        pick: { model_name: 'Other/Mistral-GGUF' },
        model: gguf('Other/Mistral-GGUF', 2),
      },
    ]
    mocks.sources = [gguf('Other/Third-GGUF', 1, { tags: ['chat'] })]
    useModelProvider.setState({
      providers: [
        {
          provider: 'llamacpp-upstream',
          active: true,
          models: [{ id: model.quants![0].model_id }],
        },
      ],
    } as never)
    const { result } = renderHook(() => useModelOptions({ simple: true }))
    await waitFor(() => expect(result.current.ready).toBe(true))
    expect(result.current.recommended.map((o) => o.catalog.model_name)).toEqual(
      [name]
    )
    expect(result.current.onDevice).toHaveLength(1)
    expect(result.current.huggingFace).toHaveLength(0)
  })

  it.each([48, 64, 128])(
    'shows exactly two pinned RTX Spark rows at %i GiB',
    async (memory) => {
      const { sparkOffers } = await import('@/lib/rtx-spark')
      const { sparkCard } = await import('@/lib/rtx-spark-download')
      mocks.profile = describeHardware({
        os_type: 'windows',
        cpu: { arch: 'aarch64', name: 'NVIDIA RTX Spark N1X' },
        total_memory: memory === 64 ? 32955 : 16 * 1024,
        installed_memory: memory * 1024,
        gpus: [{ name: 'NVIDIA RTX Spark N1X', total_memory: 31232 }],
      })
      const offers = sparkOffers(memory)
      mocks.recommended = offers.map((p) => ({
        rec: {
          modelName: p.repo,
          fromTier: true,
          mmprojQuant: memory === 128 && p.bucket ? 'BF16' : 'F16',
        },
        model: sparkCard(p),
      }))
      mocks.picks = [
        {
          pick: { model_name: 'Other/Uncensored' },
          model: gguf('Other/Uncensored', 1),
        },
      ]
      mocks.sources = [gguf('Other/More', 1)]
      const { result } = renderHook(() => useModelOptions())
      await waitFor(() => expect(result.current.ready).toBe(true))
      expect(result.current.device.memoryGb).toBe(memory)
      expect(result.current.recommended.map((r) => r.taskId)).toEqual(
        offers.map((p) => p.id)
      )
      expect(result.current.recommended.map((r) => r.bestFit)).toEqual([
        true,
        false,
      ])
      expect(result.current.huggingFace).toEqual([])
    }
  )

  it('does not fetch or offer FLM models during onboarding, including installed variants', async () => {
    useModelProvider.setState({
      providers: [
        {
          provider: 'fastflowlm',
          active: true,
          models: [{ id: 'qwen', name: 'Qwen FLM' }],
        },
      ],
    } as never)
    const { result } = renderHook(() => useModelOptions())
    await waitFor(() => expect(result.current.ready).toBe(true))
    expect(result.current.onDevice).toEqual([])
    expect(
      result.current.recommended.every(
        (model) => model.provider !== 'fastflowlm'
      )
    ).toBe(true)
    expect(result.current).not.toHaveProperty('fastflowlm')
    expect(mocks.flmHub).not.toHaveBeenCalled()
  })

  it('waits for the on-disk scan before showing the list', async () => {
    let answer: (found: LocalModelCandidate[]) => void = () => {}
    mocks.scan.mockReturnValue(
      new Promise<LocalModelCandidate[]>((resolve) => {
        answer = resolve
      })
    )
    const { result } = renderHook(() => useModelOptions())
    expect(result.current.ready).toBe(false)

    await act(async () => answer([]))

    expect(result.current.ready).toBe(true)
  })

  it('stops waiting for a scan that never answers', async () => {
    vi.useFakeTimers()
    mocks.scan.mockReturnValue(new Promise(() => {}))
    const { result } = renderHook(() => useModelOptions())

    await act(async () => {
      vi.advanceTimersByTime(MODEL_INPUT_DEADLINE_MS)
    })

    expect(result.current.ready).toBe(true)
    expect(result.current.detected).toEqual([])
  })

  it('leads with the tier offer, then picks this machine can run, three in all', async () => {
    mocks.picks = [
      { pick: { model_name: 'big/Huge-70B' }, model: gguf('big/Huge-70B', 40) },
      {
        pick: { model_name: 'google/Gemma-4B', title: 'Gemma 4B' },
        model: gguf('google/Gemma-4B', 3),
      },
      {
        pick: { model_name: 'meta/Llama-8B' },
        model: gguf('meta/Llama-8B', 5),
      },
      {
        pick: { model_name: 'mistral/Small-3B' },
        model: gguf('mistral/Small-3B', 2),
      },
      {
        pick: { model_name: 'ibm/Granite-2B' },
        model: gguf('ibm/Granite-2B', 1.5),
      },
      {
        pick: { model_name: 'unsloth/Qwen3.5-4B' },
        model: gguf('unsloth/Qwen3.5-4B', 2.5),
      },
    ]
    const { result } = renderHook(() => useModelOptions())
    await waitFor(() => expect(result.current.ready).toBe(true))

    const rows = result.current.recommended
    expect(rows.map((row) => row.title)).toHaveLength(3)
    expect(rows[0]).toMatchObject({
      catalog: { model_name: 'unsloth/Qwen3.5-4B' },
      bestFit: true,
      position: 0,
      taskId: 'Qwen3.5-4B-Q4_K_M',
      matchIds: ['Qwen3.5-4B-Q4_K_M', 'unsloth/Qwen3_5-4B-Q4_K_M'],
    })
    expect(rows.slice(1).every((row) => !row.bestFit)).toBe(true)
    expect(rows.some((row) => row.catalog.model_name === 'big/Huge-70B')).toBe(
      false
    )
    expect(rows.map((row) => row.position)).toEqual([0, 1, 2])
    expect(rows.every((row) => row.source === 'recommended')).toBe(true)
    expect(rows.find((row) => row.title === 'Gemma 4B')?.fit).toBe('ok')
  })

  it('describes every offer: a pick by its summary, the rest by what they are', async () => {
    mocks.picks = [
      {
        pick: {
          model_name: 'unsloth/Qwen3.5-4B',
          summary: 'Everyday chat, writing & code',
        },
        model: gguf('unsloth/Qwen3.5-4B', 2.5),
      },
      {
        pick: { model_name: 'mistral/Devstral-Small-3B' },
        model: gguf('mistral/Devstral-Small-3B', 2),
      },
    ]
    const { result } = renderHook(() => useModelOptions())
    await waitFor(() => expect(result.current.ready).toBe(true))

    expect(
      result.current.recommended.map((row) => [row.title, row.detail])
    ).toEqual([
      ['Qwen3.5 4B', 'Everyday chat, writing & code'],
      ['Devstral Small 3B', 'onboarding:model.tagline.code'],
    ])
  })

  it('follows the offers with the most downloaded chat models of the catalog, one upload each', async () => {
    const chat = ['conversational', 'text-generation']
    mocks.sources = [
      gguf('unsloth/Qwen3.5-4B', 2.5, { tags: chat, downloads: 900 }),
      gguf('bartowski/Mistral-7B-Instruct-GGUF', 4, {
        tags: [...chat, 'base_model:quantized:mistralai/mistral-7b-instruct'],
        downloads: 500,
      }),
      gguf('lmstudio/Mistral-7B-Instruct-GGUF', 4, {
        tags: [...chat, 'base_model:quantized:mistralai/mistral-7b-instruct'],
        downloads: 300,
      }),
      gguf('kitten/tts-2-GGUF', 0.1, {
        tags: ['text-to-speech', 'conversational'],
        downloads: 800,
      }),
      gguf('someone/Qwen3.5-9B-Uncensored-GGUF', 5, {
        tags: chat,
        downloads: 700,
      }),
      gguf('unsloth/Z-Image-Turbo-GGUF', 4, {
        tags: ['text-to-image'],
        downloads: 600,
      }),
      gguf('big/Huge-120B-GGUF', 70, { tags: chat, downloads: 400 }),
      gguf('liquid/LFM2.5-1.2B-GGUF', 0.8, { tags: chat, downloads: 200 }),
    ]
    const { result } = renderHook(() => useModelOptions())
    await waitFor(() => expect(result.current.ready).toBe(true))

    expect(
      result.current.huggingFace.map((row) => [
        row.catalog.model_name,
        row.detail,
        row.source,
        row.position,
      ])
    ).toEqual([
      [
        'bartowski/Mistral-7B-Instruct-GGUF',
        'onboarding:model.tagline.general',
        'huggingface',
        1,
      ],
      [
        'liquid/LFM2.5-1.2B-GGUF',
        'onboarding:model.tagline.small',
        'huggingface',
        2,
      ],
    ])
    expect(new Set(result.current.huggingFace.map((row) => row.key)).size).toBe(
      2
    )
  })

  it('puts fitting AtomicChat builds first before choosing one upload per model and capping the list', async () => {
    const tags = ['text-generation']
    const community = Array.from({ length: 12 }, (_, i) =>
      gguf(`unsloth/Model-${i}-GGUF`, 2, { tags, downloads: 1000 - i })
    )
    mocks.sources = [
      ...community,
      gguf('AtomicChat/Model-0-GGUF', 2, { tags, downloads: 0 }),
      gguf('AtomicChat/Model-1-GGUF', 70, { tags, downloads: 200 }),
      gguf('AtomicChat/New-GGUF', 2, { tags, downloads: 10 }),
    ]
    const { result } = renderHook(() => useModelOptions())
    await waitFor(() => expect(result.current.ready).toBe(true))

    expect(
      result.current.huggingFace.map((row) => row.catalog.model_name)
    ).toEqual([
      'AtomicChat/New-GGUF',
      'AtomicChat/Model-0-GGUF',
      ...community.slice(1, 11).map((model) => model.model_name),
    ])
  })

  it('describes a Hugging Face upload of a curated model by its summary', async () => {
    mocks.picks = [
      {
        pick: {
          model_name: 'AtomicChat/Qwen3.5-9B-GGUF',
          summary: 'Stronger reasoning while still fitting a 16 GB machine.',
        },
        model: null,
      },
    ]
    mocks.sources = [
      gguf('unsloth/Qwen3.5-9B-GGUF', 5, {
        tags: ['conversational', 'image-text-to-text'],
        downloads: 100,
      }),
    ]
    const { result } = renderHook(() => useModelOptions())
    await waitFor(() => expect(result.current.ready).toBe(true))

    expect(result.current.huggingFace[0].detail).toBe(
      'Stronger reasoning while still fitting a 16 GB machine.'
    )
  })

  it('moves on to the next rung when the offer is already downloaded', async () => {
    mocks.recommended = [
      {
        rec: { modelName: 'unsloth/Qwen3.5-4B' },
        model: gguf('unsloth/Qwen3.5-4B', 2.5),
      },
      {
        rec: { modelName: 'unsloth/Qwen3.5-2B' },
        model: gguf('unsloth/Qwen3.5-2B', 1.2),
      },
    ]
    useModelProvider.setState({
      providers: [
        {
          provider: 'llamacpp-upstream',
          active: true,
          models: [{ id: 'Qwen3.5-4B-Q4_K_M', name: 'Qwen3.5 4B' }],
        },
      ],
    } as never)
    const { result } = renderHook(() => useModelOptions())
    await waitFor(() => expect(result.current.ready).toBe(true))

    expect(result.current.recommended[0].catalog.model_name).toBe(
      'unsloth/Qwen3.5-2B'
    )
    expect(result.current.library).toEqual([
      expect.objectContaining({
        kind: 'library',
        provider: 'llamacpp-upstream',
        modelId: 'Qwen3.5-4B-Q4_K_M',
      }),
    ])
  })

  it('lists models other apps left on disk that can run', async () => {
    mocks.scan.mockResolvedValue([
      {
        id: 'llama.gguf',
        displayName: 'Llama-3.1-8B',
        path: '/lm/llama.gguf',
        format: 'gguf',
        source: 'lmstudio',
        runnable: true,
      },
      {
        id: 'adapter.gguf',
        displayName: 'adapter',
        path: '/lm/adapter.gguf',
        format: 'gguf',
        source: 'lmstudio',
        runnable: false,
      },
    ])
    const { result } = renderHook(() => useModelOptions())
    await waitFor(() => expect(result.current.ready).toBe(true))

    expect(result.current.onDevice).toEqual([
      expect.objectContaining({
        kind: 'scan',
        provider: 'llamacpp-upstream',
        matchIds: ['llama.gguf'],
      }),
    ])
  })

  it('describes the machine for the device card', async () => {
    const { result } = renderHook(() => useModelOptions())
    await waitFor(() => expect(result.current.device.freeGb).toBe(84))

    expect(result.current.device).toEqual({
      name: 'Apple M2',
      memoryGb: 16,
      freeGb: 84,
    })
  })

  it('judges nothing it cannot measure', async () => {
    mocks.profile = null
    const { result } = renderHook(() => useModelOptions())
    await waitFor(() => expect(result.current.ready).toBe(true))

    expect(result.current.recommended[0].fit).toBeNull()
    expect(result.current.device.memoryGb).toBeNull()
  })

  describe('a hardware probe that answers late', () => {
    const fallbackOffer = {
      rec: { modelName: 'unsloth/Qwen3.5-0.8B' },
      model: gguf('unsloth/Qwen3.5-0.8B', 0.6),
    }
    const realOffer = {
      rec: { modelName: 'unsloth/Qwen3.5-9B' },
      model: gguf('unsloth/Qwen3.5-9B', 5.5),
    }

    beforeEach(() => {
      vi.useFakeTimers()
      mocks.tierReady = false
      mocks.profile = null
      mocks.tier = 'fallback'
      mocks.recommendedByTier = {
        fallback: [fallbackOffer],
        vram_8: [realOffer],
      }
    })

    const answer = (rerender: () => void) => {
      mocks.tierReady = true
      mocks.profile = { ...machine, tier: 'vram_8' }
      mocks.tier = 'vram_8'
      rerender()
    }

    it('waits for Spark detection on Windows ARM64 before offering a generic pick', async () => {
      vi.stubGlobal('IS_WINDOWS', true)
      vi.stubGlobal('IS_ARM64', true)
      try {
        const { result, rerender } = renderHook(() => useModelOptions())
        await act(async () => {
          vi.advanceTimersByTime(MODEL_INPUT_DEADLINE_MS)
        })
        expect(result.current.ready).toBe(false)
        await act(async () => answer(rerender))
        expect(result.current.ready).toBe(true)
      } finally {
        vi.unstubAllGlobals()
      }
    })

    it('opens on a provisional offer on x64 and replaces it when the probe answers', async ({
      onTestFinished,
    }) => {
      vi.stubGlobal('IS_ARM64', false)
      onTestFinished(() => {
        vi.unstubAllGlobals()
      })
      const { result, rerender } = renderHook(() => useModelOptions())
      await act(async () => {
        vi.advanceTimersByTime(MODEL_INPUT_DEADLINE_MS)
      })
      expect(result.current.ready).toBe(true)
      expect(result.current.tierFinal).toBe(false)
      expect(result.current.recommended[0].catalog.model_name).toBe(
        'unsloth/Qwen3.5-0.8B'
      )

      await act(async () => {
        vi.advanceTimersByTime(11_000)
      })
      await act(async () => answer(rerender))

      expect(result.current.recommended[0].catalog.model_name).toBe(
        'unsloth/Qwen3.5-9B'
      )
      expect(result.current.tierReady).toBe(true)
      expect(result.current.tierFinal).toBe(true)
      // The real wait, not the 4 s the list opened at.
      expect(result.current.tierResolvedMs).toBeGreaterThanOrEqual(15_000)
    })

    it('leaves the list alone once the user has picked a row', async () => {
      const { result, rerender } = renderHook(
        ({ keep }) => useModelOptions({ keepRecommendation: keep }),
        { initialProps: { keep: false } }
      )
      await act(async () => {
        vi.advanceTimersByTime(MODEL_INPUT_DEADLINE_MS)
      })
      rerender({ keep: true })
      await act(async () => answer(() => rerender({ keep: true })))

      expect(result.current.recommended[0].catalog.model_name).toBe(
        'unsloth/Qwen3.5-0.8B'
      )
      // Still reported as it really went.
      expect(result.current.tierReady).toBe(true)
    })

    it('settles on the fallback once the probe deadline passes', async () => {
      const { result } = renderHook(() => useModelOptions())
      await act(async () => {
        vi.advanceTimersByTime(HARDWARE_TIER_DEADLINE_MS)
      })
      expect(result.current.tierFinal).toBe(true)
      expect(result.current.tierReady).toBe(false)
      expect(result.current.tierResolvedMs).toBeNull()
    })
  })
})
