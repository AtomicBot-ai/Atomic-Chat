import { projectSplashCollection } from '@atomic-chat/core/client'
import { describe, expect, it } from 'vitest'
import type { AtomicModelCatalog } from '@janhq/core'
import { modelEngineIds } from '@/lib/hub-model-engines'
import type { CatalogModel } from '@/services/models/types'
import { matchesSplashFormat, splashHubCards } from '../catalog'
import { snapshotChoices } from '../snapshot'

const rev = 'a'.repeat(40)
const pin = { size: 12, sha256: 'b'.repeat(64) }
const target = (repo: string, files: Record<string, typeof pin>) => ({
  repo,
  revision: rev,
  access: 'public',
  files,
})
const profile = (id: string, card: unknown, source: string, path: string) => ({
  id,
  card,
  family: 'Flint',
  format: 'gguf',
  quant: 'Q4_K_M',
  recommended: true,
  target: { source, files: [{ path, role: 'weight' }] },
  draft: {
    source: 'flint-draft',
    files: [
      { path: 'config.json', role: 'config' },
      { path: 'model.safetensors', role: 'weight' },
    ],
  },
})
const base: AtomicModelCatalog = {
  schema_version: 1,
  updated_at: '2026-12-09',
  models: {
    flint: {
      kind: 'chat',
      format: 'gguf',
      variants: { q4: {}, q8: {} },
      definition: { model_name: 'owner/Flint-GGUF', revision: rev },
      files: [{ path: 'flint-q4.gguf', ...pin }],
    },
  },
  collections: {},
}
const catalog: AtomicModelCatalog = {
  ...base,
  collections: {
    'splash-models': {
      header: { schema_version: 1, splash_version: '1.8.0' },
      ...{
        sources: {
          'flint-target': target('owner/Flint-GGUF', {
            'flint-q4.gguf': pin,
            'flint-q8.gguf': pin,
          }),
          'flint-standalone': target('other/Flint-GGUF', { 'flint.gguf': pin }),
          'flint-draft': target('incoai/Flint-DFlash2', {
            'config.json': pin,
            'model.safetensors': pin,
          }),
        },
        profiles: [
          profile(
            'flint-q4',
            { model: 'flint', variant: 'q4' },
            'flint-target',
            'flint-q4.gguf'
          ),
          profile(
            'flint-q8',
            { model: 'flint', variant: 'q8' },
            'flint-target',
            'flint-q8.gguf'
          ),
          profile(
            'other-flint',
            { id: 'hf:other/flint-gguf', title: 'Flint' },
            'flint-standalone',
            'flint.gguf'
          ),
        ],
      },
    },
  },
}

const searchHit: CatalogModel = {
  model_name: 'Owner/Flint-GGUF',
  description: 'Search result',
  downloads: 17,
  library_name: 'gguf',
}

describe('Splash Hub cards', () => {
  it('merges case-insensitive repository results into the linked card with both pinned variants', () => {
    const cards = splashHubCards(
      [searchHit, { ...searchHit, model_name: 'owner/flint-gguf' }],
      catalog
    )
    expect(
      cards.filter(
        ({ model_name }) => model_name.toLowerCase() === 'owner/flint-gguf'
      )
    ).toHaveLength(1)
    expect(cards[0]).toMatchObject({
      library_name: 'gguf',
      downloads: 17,
      splashProfiles: [
        { id: 'flint-q4', card: { variant: 'q4' } },
        { id: 'flint-q8', card: { variant: 'q8' } },
      ],
    })
    expect(modelEngineIds(cards[0])).toEqual([
      'llamacpp-upstream',
      'llamacpp',
      'splash',
    ])
  })

  it('retains pinned and discovered files from each repeated Splash repository and format', () => {
    const repo = 'https://huggingface.co/owner/Flint-GGUF/resolve'
    const extra = {
      model_id: 'external-quant', path: `${repo}/main/extra.gguf`, file_size: '1 GiB',
    }
    const weights = [{
      model_id: 'checkpoint', path: `${repo}/main/model.safetensors`, file_size: '2 GiB',
    }]
    const [card] = splashHubCards([
      searchHit,
      { ...searchHit, quants: [extra] },
      { ...searchHit, is_mlx: true, safetensors_files: weights },
    ], catalog)
    expect(card.quants?.map(({ path }) => path)).toEqual([
      extra.path, `${repo}/${rev}/flint-q4.gguf`, `${repo}/${rev}/flint-q8.gguf`,
    ])
    expect(card.safetensors_files).toEqual(weights)
    expect(snapshotChoices(card, projectSplashCollection(catalog)).map(({ path }) => path)).toEqual([
      extra.path, weights[0].path,
    ])
    const secondRevision = weights[0].path.replace('/main/', `/${rev}/`)
    expect(snapshotChoices({
      ...card,
      safetensors_files: [...weights, { ...weights[0], path: secondRevision }],
    }, projectSplashCollection(catalog)).map(({ path }) => path)).toContain(secondRevision)
    expect(modelEngineIds(card)).toContain('splash')
    const mixed = { ...card, splashProfiles: [
      ...card.splashProfiles!,
      { ...card.splashProfiles![0], id: 'flint-prism', quant: 'PQ2_0' },
      { ...card.splashProfiles![0], id: 'flint-mlx', format: 'mlx' as const },
    ] }
    for (const format of ['gguf', 'mlx', 'atomic-prism'] as const) {
      expect(matchesSplashFormat(mixed, format)).toBe(true)
    }
  })

  it('creates a standalone recommendation and shows incomplete checkpoint metadata as needing a check', () => {
    const candidates = [
      {
        model_name: 'third-party/Qwen3.8-27B-Coder',
        description: '',
        downloads: 1,
        num_safetensors: 2,
      },
      {
        model_name: 'third-party/Unrelated',
        description: '',
        downloads: 1,
        num_safetensors: 1,
      },
    ]
    const cards = splashHubCards(candidates, catalog)
    expect(
      cards.find(({ model_name }) => model_name === 'other/Flint-GGUF')
    ).toMatchObject({
      description: 'Flint',
      splashProfiles: [{ id: 'other-flint' }],
    })
    expect(
      cards.find(({ model_name }) => model_name === candidates[0].model_name)
    ).toMatchObject({
      splashCandidate: 'Qwen3.8-27B',
    })
    expect(
      cards.some(({ model_name }) => model_name === candidates[1].model_name)
    ).toBe(false)
  })

  it('continues to read the old catalog without fabricating a pinned profile', () => {
    expect(splashHubCards([searchHit], base)).toEqual([
      { ...searchHit, splashCandidate: 'Flint' },
    ])
  })
})
