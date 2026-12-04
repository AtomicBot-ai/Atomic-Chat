import { expect, it } from 'vitest'
import { atomicModelCatalogBaseline } from '@janhq/core'
import { pinnedRecommendationModel, unifiedChatModels } from '../hf-catalog'
import { hubModelFacts } from '@/lib/hub-model-facts'
import { listedDeviceQuant, modelFitsBudget } from '@/lib/hub-filters'
import { downloadQuantLabel, quantFit, residentWeightBytes } from '@/lib/model-card'
import { sanitizeRecommendation } from '@/services/recommended-models-registry'
import { sanitizePick } from '@/services/staff-picks-registry'
import type { CatalogModel } from '../types'

it('uses pinned on-demand tensor sizes across shards without reducing the download size', () => {
  const gib = 1024 ** 3
  const sha256 = 'a'.repeat(64)
  const [model] = unifiedChatModels({
    ...atomicModelCatalogBaseline(),
    models: {
      qwen: {
        kind: 'chat', format: 'gguf', variants: {},
        definition: { model_name: 'atomic/Qwen-MoE', revision: 'd'.repeat(40) },
        files: [
          { path: 'q-AD-Q4_K_M-00001-of-00002.gguf', size: 20 * gib, sha256 },
          { path: 'q-AD-Q4_K_M-00002-of-00002.gguf', size: 14 * gib, sha256, lazy_tensor_bytes: 13 * gib },
          { path: 'q-AD-IQ2_XS.gguf', size: 23 * gib, sha256, lazy_tensor_bytes: 11 * gib },
          { path: 'mmproj-F16.gguf', size: gib, sha256 },
        ],
      },
    },
  })
  expect(model.quants).toHaveLength(2)
  const q4 = model.quants![0]
  expect(residentWeightBytes(model, q4)).toBe(22 * gib)
  expect(quantFit(model, q4, 24 * gib)).toBe('maybe')
  expect(hubModelFacts(model, { budgetBytes: 24 * gib })).toMatchObject({ fit: 'maybe', sizeBytes: 35 * gib })
  expect(listedDeviceQuant(model, 16 * gib)).toBe(model.quants![1])
  expect(modelFitsBudget(model, 16 * gib)).toBe(true)
  expect(modelFitsBudget(model, 8 * gib)).toBe(false)
  expect(downloadQuantLabel('atomic/q-AD-Q4_K_M-Compact')).toBe('AD-Q4_K_M-Compact')
})

it('keeps discovery and the managed recommendation for one repository at independent commits', () => {
  const entry = Object.values(atomicModelCatalogBaseline().models).find(
    (entry) => entry.kind === 'chat'
  )!
  const repo = String(entry.definition.model_name)
  const revision = String(entry.definition.revision)
  const discovery: CatalogModel = {
    model_name: repo,
    revision: 'b'.repeat(40),
    description: '',
    downloads: 10,
    quants: [],
  }
  const sources = [discovery]
  expect(pinnedRecommendationModel(sources, repo)).toBe(discovery)
  const recommended = pinnedRecommendationModel(sources, repo, revision)!
  expect(recommended.revision).toBe(revision)
  expect(recommended.quants.length).toBeGreaterThan(0)
  expect(
    recommended.quants.every((quant) =>
      quant.path.includes(`/resolve/${revision}/`)
    )
  ).toBe(true)
  expect(sources).toEqual([discovery])
  expect(discovery.revision).toBe('b'.repeat(40))
})

it('retains explicit managed revisions through recommendation and staff-pick adapters', () => {
  const revision = 'a'.repeat(40)
  expect(
    sanitizeRecommendation({
      model_name: 'o/r',
      description_key: 'hub:test',
      revision,
    })?.revision
  ).toBe(revision)
  expect(sanitizePick({ model_name: 'o/r', revision })?.revision).toBe(revision)
})

it('refuses to satisfy a pinned recommendation with another discovery revision', () => {
  const sources: CatalogModel[] = [
    {
      model_name: 'outside/model',
      revision: 'b'.repeat(40),
      description: '',
      downloads: 1,
      quants: [],
    },
  ]
  expect(
    pinnedRecommendationModel(sources, 'outside/model', 'a'.repeat(40))
  ).toBeUndefined()
})

it('rejects malformed explicit revisions rather than treating them as floating recommendations', () => {
  expect(
    sanitizeRecommendation({
      model_name: 'o/r',
      description_key: 'hub:test',
      revision: 'main',
    })
  ).toBeNull()
  expect(sanitizePick({ model_name: 'o/r', revision: 'main' })).toBeNull()
})
