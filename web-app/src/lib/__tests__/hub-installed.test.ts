import { describe, expect, it } from 'vitest'
import { EMBEDDING_MODEL_ID } from '@/constants/models'
import { modelFormat } from '@/lib/model-card'
import type { CatalogModel } from '@/services/models/types'
import {
  collectInstalledModels,
  filterInstalledBySearch,
  findInstalledLocalModel,
  LLAMACPP_PROVIDERS,
  mlxModelIds,
  managedProviderIds,
  quantModelIds,
  withStaffPicks,
  FOUNDRY_LOCAL_PROVIDER,
  LITERT_LM_PROVIDER,
  GENIEX_PROVIDER,
} from '../hub-installed'
import { setManagedEnginesForTests, TENSORRT_LLM_ENGINE } from '@/lib/managed-engines'

const gguf = (
  name: string,
  quantIds: string[],
  extra: Partial<CatalogModel> = {}
): CatalogModel => ({
  model_name: name,
  description: '',
  downloads: 0,
  developer: name.split('/')[0],
  is_mlx: false,
  quants: quantIds.map((id) => ({
    model_id: id,
    path: `https://huggingface.co/${name}/resolve/main/${id}.gguf`,
    file_size: '4.0 GB',
  })),
  ...extra,
})

const mlx = (
  name: string,
  extra: Partial<CatalogModel> = {}
): CatalogModel => ({
  model_name: name,
  description: '',
  downloads: 0,
  developer: name.split('/')[0],
  is_mlx: true,
  library_name: 'mlx',
  ...extra,
})

it('keeps Splash variants with their exact installed owner even without the catalog', () => {
  const native = provider('llamacpp-upstream', ['owned-base'])
  const binding = (id: string, owner: string, engine: 'llamacpp' | 'external') => ({
    id,
    name: id,
    splash: {
      model_id: id,
      variant_id: id,
      owner: { provider: engine, model_id: owner, variant_id: 'pinned' },
      fingerprint: id,
      release_id: 'fixture',
    },
  })
  const splash = {
    ...provider('splash', []),
    models: [
      binding('text', 'owned-base', 'llamacpp'),
      binding('images', 'owned-base', 'llamacpp'),
      binding('import', 'owned-base', 'external'),
    ],
  }
  const rows = collectInstalledModels([], [native, splash])
  expect(rows).toHaveLength(2)
  expect(rows.find(({ model_name }) => model_name === 'owned-base')
    ?.splashBindings?.map(({ model_id }) => model_id)).toEqual(['text', 'images'])
  expect(rows.find(({ model_name }) => model_name === 'import')?.splashBindings)
    .toMatchObject([{ model_id: 'import', owner: { provider: 'external' } }])
})

it('keeps distinct Installed rows for equal Splash IDs and stable owner keys after detaching a variant', () => {
  const model = (owner: string, variant: string, suffix: string): Model => {
    const id = 'splash-binding:' + suffix.repeat(64)
    return {
      id,
      splash: {
        launch_id: id, model_id: 'same-name', variant_id: variant,
        owner: { provider: 'external', model_id: owner, variant_id: variant },
        fingerprint: suffix, release_id: 'fixture',
      },
    }
  }
  const first = model('first', 'q4', 'a')
  const second = model('second', 'q4', 'b')
  const firstSibling = model('first', 'q8', 'c')
  const rows = collectInstalledModels([], [{ ...provider('splash', []), models: [first, second, firstSibling] }])
  const [firstRow, secondRow] = rows
  expect(firstRow.model_name).not.toBe(secondRow.model_name)
  expect(firstRow.splashBindings?.map(({ launch_id }) => launch_id)).toEqual([first.id, firstSibling.id])
  expect(secondRow.splashBindings?.map(({ launch_id }) => launch_id)).toEqual([second.id])
  const after = collectInstalledModels([], [{ ...provider('splash', []), models: [firstSibling, second] }])
  expect(after.map(({ model_name }) => model_name)).toEqual([firstRow.model_name, secondRow.model_name])
})

const provider = (name: string, ids: string[]): ModelProvider =>
  ({
    active: true,
    provider: name,
    settings: [],
    models: ids.map((id) => ({ id })),
  }) as ModelProvider

describe('collectInstalledModels', () => {
  it('returns nothing when no local provider carries a model', () => {
    const catalog = [gguf('unsloth/Qwen3-4B-GGUF', ['Qwen3-4B-Q4_K_M'])]
    expect(collectInstalledModels(catalog, [provider('llamacpp', [])])).toEqual(
      []
    )
  })

  it('prefers the catalog entry when it claims the installed id', () => {
    const entry = gguf('unsloth/Qwen3-4B-GGUF', [
      'Qwen3-4B-Q4_K_M',
      'Qwen3-4B-Q8_0',
    ])
    const rows = collectInstalledModels(
      [entry],
      [provider('llamacpp', ['Qwen3-4B-Q4_K_M'])]
    )
    expect(rows).toEqual([entry])
  })

  it('matches a developer-prefixed id registered by the upstream provider', () => {
    const entry = gguf('unsloth/Qwen3-4B-GGUF', ['Qwen3-4B-Q4_K_M'])
    const rows = collectInstalledModels(
      [entry],
      [provider('llamacpp-upstream', ['unsloth/Qwen3-4B-Q4_K_M'])]
    )
    expect(rows).toEqual([entry])
  })

  it('matches an MLX repo through the engine-specific id sanitizer', () => {
    const entry = mlx('mlx-community/Qwen3-4B-4bit')
    const rows = collectInstalledModels(
      [entry],
      [provider('mlx', ['Qwen3-4B-4bit'])]
    )
    expect(rows).toEqual([entry])
  })

  it('synthesizes a row for an installed model the catalog does not carry', () => {
    const rows = collectInstalledModels(
      [gguf('unsloth/Qwen3-4B-GGUF', ['Qwen3-4B-Q4_K_M'])],
      [provider('llamacpp', ['TheBloke/some-local-model-Q5_K_M'])]
    )

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      model_name: 'TheBloke/some-local-model-Q5_K_M',
      developer: 'TheBloke',
      is_mlx: false,
      quants: [{ model_id: 'TheBloke/some-local-model-Q5_K_M' }],
    })
  })

  it('carries the installed weights path into the synthesized quant', () => {
    const providers = [
      {
        active: true,
        provider: 'llamacpp',
        settings: [],
        models: [{ id: 'imported-model', path: '/models/imported-model.gguf' }],
      },
    ] as ModelProvider[]

    const rows = collectInstalledModels([], providers)
    expect(rows[0].quants?.[0].path).toBe('/models/imported-model.gguf')
  })

  it('synthesizes an MLX row without a quant list', () => {
    const rows = collectInstalledModels([], [provider('mlx', ['local-4bit'])])
    expect(rows[0]).toMatchObject({
      model_name: 'local-4bit',
      is_mlx: true,
      developer: undefined,
    })
    expect(rows[0].quants).toBeUndefined()
  })

  it('lists an id registered by both llama.cpp providers once', () => {
    const rows = collectInstalledModels(
      [],
      [
        provider('llamacpp', ['shared-model']),
        provider('llamacpp-upstream', ['shared-model']),
      ]
    )
    expect(rows).toHaveLength(1)
  })

  it('skips embedding models, which cannot serve a chat', () => {
    const providers = [
      {
        active: true,
        provider: 'llamacpp',
        settings: [],
        models: [
          { id: EMBEDDING_MODEL_ID },
          { id: 'bge-small', embedding: true },
          { id: 'chat-model' },
        ],
      },
    ] as ModelProvider[]

    const rows = collectInstalledModels([], providers)
    expect(rows.map((row) => row.model_name)).toEqual(['chat-model'])
  })

  it('ignores models registered by remote providers', () => {
    const rows = collectInstalledModels([], [provider('openai', ['gpt-4o'])])
    expect(rows).toEqual([])
  })
})

describe('collectInstalledModels — TensorRT-LLM', () => {
  it('lists a downloaded TensorRT-LLM model as its repository, with the TensorRT-LLM badge', () => {
    const rows = collectInstalledModels(
      [],
      [provider('tensorrt-llm', ['nvidia/Qwen3-8B-FP8'])]
    )

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      model_name: 'nvidia/Qwen3-8B-FP8',
      developer: 'nvidia',
      is_managed: true,
      readme: 'https://huggingface.co/nvidia/Qwen3-8B-FP8/resolve/main/README.md',
    })
    expect(modelFormat(rows[0])).toBe('tensorrt-llm')
  })

  it('keeps it apart from a GGUF model of the same owner, even one spelled like it', () => {
    const catalog = [
      gguf('nvidia/Qwen3-8B-GGUF', ['Qwen3-8B-Q4_K_M']),
      // A GGUF entry whose quant id happens to read like the TensorRT-LLM repository.
      gguf('nvidia/Qwen3-8B-FP8-GGUF', ['nvidia/Qwen3-8B-FP8']),
    ]
    const rows = collectInstalledModels(catalog, [
      provider('llamacpp', ['nvidia/Qwen3-8B-Q4_K_M']),
      provider('tensorrt-llm', ['nvidia/Qwen3-8B-FP8']),
    ])

    expect(rows.map((row) => [row.model_name, modelFormat(row)])).toEqual([
      ['nvidia/Qwen3-8B-GGUF', 'gguf'],
      ['nvidia/Qwen3-8B-FP8', 'tensorrt-llm'],
    ])
  })

  it('finds the installed TensorRT-LLM model only under its own provider', () => {
    const providers = [
      provider('llamacpp', ['nvidia/Qwen3-8B-FP8']),
      provider('tensorrt-llm', ['nvidia/Qwen3-8B-FP8']),
    ]
    expect(
      findInstalledLocalModel(providers, ['nvidia/Qwen3-8B-FP8'], managedProviderIds())
    ).toEqual({ modelId: 'nvidia/Qwen3-8B-FP8', provider: 'tensorrt-llm' })
    expect(findInstalledLocalModel(providers, ['nvidia/Qwen3-8B-FP8'])).toEqual({
      modelId: 'nvidia/Qwen3-8B-FP8',
      provider: 'llamacpp',
    })
  })
})

describe('collectInstalledModels — Foundry Local (change add-foundry-local)', () => {
  const foundry = (models: Array<{ id: string; name?: string; sizeBytes?: number }>): ModelProvider =>
    ({ active: true, provider: 'foundry-local', settings: [], models }) as unknown as ModelProvider

  it('lists a downloaded variant once, as a Foundry Local entry named as its model.yml names it', () => {
    const rows = collectInstalledModels(
      [],
      [foundry([{ id: 'qwen3-4b-generic-gpu', name: 'Qwen3 4B (WebGPU)', sizeBytes: 2_500_000_000 }])]
    )

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      model_name: 'foundry-local/qwen3-4b-generic-gpu',
      is_foundry_local: true,
      foundry_local: { origin: 'installed', model_id: 'qwen3-4b-generic-gpu', name: 'Qwen3 4B (WebGPU)' },
    })
    expect(modelFormat(rows[0])).toBe('foundry-local')
  })

  it('keeps it apart from a GGUF row whose quant is spelled like the variant', () => {
    const rows = collectInstalledModels(
      [gguf('someone/qwen3-4b-GGUF', ['qwen3-4b-generic-gpu'])],
      [provider('llamacpp', ['someone/other-Q4_K_M']), foundry([{ id: 'qwen3-4b-generic-gpu' }])]
    )

    expect(rows.map((row) => [row.model_name, modelFormat(row)])).toEqual([
      ['someone/other-Q4_K_M', 'gguf'],
      ['foundry-local/qwen3-4b-generic-gpu', 'foundry-local'],
    ])
  })

  it('finds the downloaded variant only under its own provider', () => {
    const providers = [provider('llamacpp', ['qwen3-4b-generic-gpu']), foundry([{ id: 'qwen3-4b-generic-gpu' }])]
    expect(findInstalledLocalModel(providers, ['qwen3-4b-generic-gpu'], [FOUNDRY_LOCAL_PROVIDER])).toEqual({
      modelId: 'qwen3-4b-generic-gpu',
      provider: 'foundry-local',
    })
  })
})

describe('collectInstalledModels — LiteRT-LM (change add-litert-lm-runtime)', () => {
  const liteRt = (models: Array<{ id: string; name?: string; sizeBytes?: number }>): ModelProvider =>
    ({ active: true, provider: 'litert-lm', settings: [], models }) as unknown as ModelProvider

  it('lists a downloaded variant once, as a LiteRT-LM entry named as its model.yml names it', () => {
    const rows = collectInstalledModels(
      [],
      [liteRt([{ id: 'gemma-4-e4b-gpu', name: 'Gemma 4 E4B (GPU)', sizeBytes: 3_650_000_000 }])]
    )

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      model_name: 'litert-lm/gemma-4-e4b-gpu',
      is_litert_lm: true,
      litert_lm: { origin: 'installed', model_id: 'gemma-4-e4b-gpu', name: 'Gemma 4 E4B (GPU)' },
    })
    expect(modelFormat(rows[0])).toBe('litert-lm')
  })

  it('keeps it apart from a Foundry Local or GGUF row spelled alike', () => {
    const rows = collectInstalledModels(
      [gguf('someone/gemma-GGUF', ['gemma-4-e4b-gpu'])],
      [
        provider('llamacpp', ['someone/other-Q4_K_M']),
        ({ active: true, provider: 'foundry-local', settings: [], models: [{ id: 'gemma-4-e4b-gpu' }] }) as unknown as ModelProvider,
        liteRt([{ id: 'gemma-4-e4b-gpu' }]),
      ]
    )

    expect(rows.map((row) => [row.model_name, modelFormat(row)])).toEqual([
      ['someone/other-Q4_K_M', 'gguf'],
      ['foundry-local/gemma-4-e4b-gpu', 'foundry-local'],
      ['litert-lm/gemma-4-e4b-gpu', 'litert-lm'],
    ])
  })

  it('finds the downloaded variant only under its own provider', () => {
    const providers = [provider('llamacpp', ['gemma-4-e4b-gpu']), liteRt([{ id: 'gemma-4-e4b-gpu' }])]
    expect(findInstalledLocalModel(providers, ['gemma-4-e4b-gpu'], [LITERT_LM_PROVIDER])).toEqual({
      modelId: 'gemma-4-e4b-gpu',
      provider: 'litert-lm',
    })
  })
})

describe('collectInstalledModels — GenieX (change add-geniex-runtime)', () => {
  const geniex = (models: Array<{ id: string; name?: string; sizeBytes?: number }>): ModelProvider =>
    ({ active: true, provider: 'geniex', settings: [], models }) as unknown as ModelProvider

  it('lists a downloaded model once, as a GenieX entry named as its model.yml names it', () => {
    // spec geniex-desktop "Скачанные модели GenieX ведут себя как локальные".
    const rows = collectInstalledModels(
      [],
      [geniex([{ id: 'gemma-4-e4b', name: 'Gemma 4 E4B', sizeBytes: 6_000_000_000 }])]
    )

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      model_name: 'geniex/gemma-4-e4b',
      is_geniex: true,
      geniex: { origin: 'installed', model_id: 'gemma-4-e4b', name: 'Gemma 4 E4B' },
    })
    expect(modelFormat(rows[0])).toBe('geniex')
  })

  it('keeps it apart from a GGUF or LiteRT-LM row spelled alike', () => {
    const rows = collectInstalledModels(
      [gguf('someone/gemma-GGUF', ['gemma-4-e4b'])],
      [
        provider('llamacpp', ['someone/other-Q4_K_M']),
        ({ active: true, provider: 'litert-lm', settings: [], models: [{ id: 'gemma-4-e4b' }] }) as unknown as ModelProvider,
        geniex([{ id: 'gemma-4-e4b' }]),
      ]
    )

    expect(rows.map((row) => [row.model_name, modelFormat(row)])).toEqual([
      ['someone/other-Q4_K_M', 'gguf'],
      ['litert-lm/gemma-4-e4b', 'litert-lm'],
      ['geniex/gemma-4-e4b', 'geniex'],
    ])
  })

  it('finds the downloaded model only under its own provider', () => {
    const providers = [provider('llamacpp', ['gemma-4-e4b']), geniex([{ id: 'gemma-4-e4b' }])]
    expect(findInstalledLocalModel(providers, ['gemma-4-e4b'], [GENIEX_PROVIDER])).toEqual({
      modelId: 'gemma-4-e4b',
      provider: 'geniex',
    })
  })
})

describe('filterInstalledBySearch', () => {
  const rows = [
    gguf('unsloth/Qwen3-4B-GGUF', ['Qwen3-4B-Q4_K_M']),
    mlx('mlx-community/gemma-4-12B-it-4bit'),
  ]

  it('keeps every row for an empty query', () => {
    expect(filterInstalledBySearch(rows, '   ')).toHaveLength(2)
  })

  it('matches the id and the developer case-insensitively', () => {
    expect(
      filterInstalledBySearch(rows, 'GEMMA').map((row) => row.model_name)
    ).toEqual(['mlx-community/gemma-4-12B-it-4bit'])
    expect(
      filterInstalledBySearch(rows, 'unsloth').map((row) => row.model_name)
    ).toEqual(['unsloth/Qwen3-4B-GGUF'])
  })
})

describe('findInstalledLocalModel', () => {
  const entry = gguf('unsloth/Qwen3-4B-GGUF', ['Qwen3-4B-Q4_K_M'])

  it('reports the provider that registered the quant', () => {
    expect(
      findInstalledLocalModel(
        [provider('llamacpp-upstream', ['Qwen3-4B-Q4_K_M'])],
        quantModelIds(entry, 'Qwen3-4B-Q4_K_M')
      )
    ).toEqual({ modelId: 'Qwen3-4B-Q4_K_M', provider: 'llamacpp-upstream' })
  })

  it('finds a Bonsai file that only the PrismML provider lists', () => {
    const bonsai = gguf('prism-ml/Bonsai-8B-gguf', ['Bonsai-8B-PQ2_0'])
    expect(
      findInstalledLocalModel(
        [
          provider('llamacpp-upstream', []),
          provider('atomic-prism', ['Bonsai-8B-PQ2_0']),
        ],
        quantModelIds(bonsai, 'Bonsai-8B-PQ2_0'),
        LLAMACPP_PROVIDERS
      )
    ).toEqual({ modelId: 'Bonsai-8B-PQ2_0', provider: 'atomic-prism' })
  })

  it('reports the id the engine actually registered, not the catalog spelling', () => {
    expect(
      findInstalledLocalModel(
        [provider('llamacpp', ['unsloth/Qwen3-4B-Q4_K_M'])],
        quantModelIds(entry, 'Qwen3-4B-Q4_K_M')
      )
    ).toEqual({ modelId: 'unsloth/Qwen3-4B-Q4_K_M', provider: 'llamacpp' })
  })

  it('resolves an id both llama.cpp providers registered to the upstream one', () => {
    // Shared models dir: both engines list the same file. The default engine
    // (upstream) must answer, not the TurboQuant fork.
    expect(
      findInstalledLocalModel(
        [
          provider('llamacpp', ['Qwen3-4B-Q4_K_M']),
          provider('llamacpp-upstream', ['Qwen3-4B-Q4_K_M']),
        ],
        quantModelIds(entry, 'Qwen3-4B-Q4_K_M')
      )
    ).toEqual({ modelId: 'Qwen3-4B-Q4_K_M', provider: 'llamacpp-upstream' })
  })

  it('returns null when no local provider carries the id', () => {
    expect(
      findInstalledLocalModel(
        [provider('llamacpp', ['Qwen3-4B-Q8_0'])],
        quantModelIds(entry, 'Qwen3-4B-Q4_K_M')
      )
    ).toBeNull()
  })

  it('honours the provider whitelist so a GGUF row never matches an MLX id', () => {
    const providers = [provider('mlx', ['Qwen3-4B-Q4_K_M'])]
    expect(
      findInstalledLocalModel(
        providers,
        quantModelIds(entry, 'Qwen3-4B-Q4_K_M'),
        LLAMACPP_PROVIDERS
      )
    ).toBeNull()
  })

  it('finds an MLX repo under the engine-specific id', () => {
    expect(
      findInstalledLocalModel(
        [provider('mlx', ['mlx-community/Qwen3-4B-4bit'])],
        mlxModelIds(mlx('mlx-community/Qwen3-4B-4bit'))
      )
    ).toEqual({
      modelId: 'mlx-community/Qwen3-4B-4bit',
      provider: 'mlx',
    })
  })
})

describe('withStaffPicks', () => {
  // The onboarding pick the curated catalog does not index: its publisher is
  // outside the scrape, so the Hub resolves it from Hugging Face alone.
  const nanbeige = gguf('owao/Nanbeige4.2-3B-GGUF', [
    'owao/Nanbeige4_2-3B-IQ4_XS',
    'owao/Nanbeige4_2-3B-Q4_K_M',
  ])

  it('adds the picks the catalog does not index, after the catalog', () => {
    const catalog = [gguf('unsloth/Qwen3-4B-GGUF', ['Qwen3-4B-Q4_K_M'])]
    expect(
      withStaffPicks(catalog, [nanbeige]).map((entry) => entry.model_name)
    ).toEqual(['unsloth/Qwen3-4B-GGUF', 'owao/Nanbeige4.2-3B-GGUF'])
  })

  it('keeps the catalog entry when a pick names the same repo, in any case', () => {
    const indexed = gguf('bartowski/Qwen3-4B-GGUF', ['Qwen3-4B-Q4_K_M'])
    const pick = gguf('Bartowski/qwen3-4b-gguf', ['Qwen3-4B-Q4_K_M'])
    const merged = withStaffPicks([indexed], [pick])
    expect(merged).toHaveLength(1)
    expect(merged[0]).toBe(indexed)
  })

  it('lets the onboarding download open on its pick instead of a bare row named after the file', () => {
    // What onboarding registers for the pick's IQ4_XS quant.
    const providers = [
      provider('llamacpp-upstream', ['owao/Nanbeige4_2-3B-IQ4_XS']),
    ]

    const catalogOnly = collectInstalledModels([], providers)
    expect(catalogOnly.map((entry) => entry.model_name)).toEqual([
      'owao/Nanbeige4_2-3B-IQ4_XS',
    ])

    const withPicks = collectInstalledModels(
      withStaffPicks([], [nanbeige]),
      providers
    )
    expect(withPicks).toEqual([nanbeige])
  })
})

describe('collectInstalledModels — the shared store of several managed engines', () => {
  it('lists a model every managed provider lists once, and finds it under the first engine', () => {
    setManagedEnginesForTests([{ id: 'second-engine', label: 'Second', i18n: 'second' }, TENSORRT_LLM_ENGINE])
    try {
      const providers = [
        provider('second-engine', ['nvidia/Qwen3-8B-FP8']),
        provider('tensorrt-llm', ['nvidia/Qwen3-8B-FP8']),
      ]
      const rows = collectInstalledModels([], providers)

      expect(rows.map((row) => row.model_name)).toEqual(['nvidia/Qwen3-8B-FP8'])
      expect(findInstalledLocalModel(providers, ['nvidia/Qwen3-8B-FP8'], managedProviderIds())).toEqual({
        modelId: 'nvidia/Qwen3-8B-FP8',
        provider: 'second-engine',
      })
    } finally {
      setManagedEnginesForTests(undefined)
    }
  })
})
