import { describe, expect, it } from 'vitest'
import { hubFormats } from '@/lib/hub-filters'
import { modelEngineIds } from '@/lib/hub-model-engines'
import { hubModelFacts } from '@/lib/hub-model-facts'
import { groupStrataCatalogRows, strataCatalogRows } from '../catalog'
import fixture from './fixtures/catalog.json'
import qwen4 from './fixtures/qwen4-catalog.json'

describe('Strata Hub catalog', () => {
  it('shows the Qwen4 text card on every supported backend beside older Strata models', () => {
    const models = strataCatalogRows({
      ...fixture,
      models: { ...fixture.models, ...qwen4.models },
      collections: { ...fixture.collections, ...qwen4.collections },
    })
    const qwen4Rows = (backend?: string) =>
      groupStrataCatalogRows(models, backend).filter(
        ({ strata }) => strata?.family === 'qwen4'
      )
    expect(models.map(({ model_name }) => model_name)).toContain(
      'strata/ud-q4-k-xl-mtp'
    )
    for (const backend of [
      'macos-arm64-metal',
      'windows-x64-cuda13',
      'linux-x64-cuda13',
    ]) {
      expect(qwen4Rows(backend)).toMatchObject([
        {
          model_name: 'strata/qwen4-ud-q4-k-xl',
          strata: {
            capabilities: { vision: false, chat: true },
            requirements: { download_bytes: 36239364384 },
          },
        },
      ])
    }
    expect(qwen4Rows('linux-x64-cuda12')).toEqual([])
    expect(qwen4Rows('windows-x64-hip-rdna3')).toEqual([])
    expect(qwen4Rows()).toEqual([])
  })

  it('lets conf add a Qwen4 variation without changing the primary card', () => {
    const catalog = structuredClone(qwen4)
    const [main] = Object.values(catalog.models)
    const collection = catalog.collections['strata-qwen4-v2-models']
    const alternateId = 'qwen4-alternate'
    const models = {
      ...catalog.models,
      [alternateId]: {
        ...main,
        variants: { [alternateId]: { family: 'qwen4' } },
        definition: { ...main.definition, variant_id: alternateId },
      },
    }
    collection.entries.unshift({ model: alternateId, variant: alternateId })
    const rows = strataCatalogRows({ ...catalog, models, schema_version: 1 })

    expect(groupStrataCatalogRows(rows, 'linux-x64-cuda13')).toMatchObject([
      {
        model_name: 'strata/qwen4-ud-q4-k-xl',
        strataVariants: [
          { variant_id: alternateId },
          { variant_id: 'qwen4-ud-q4-k-xl' },
        ],
      },
    ])
  })

  it('keeps the recommended row ID and offers only quantizations for the selected backend', () => {
    const [base] = strataCatalogRows(fixture)
    const model = (variant_id: string, compatible_variants: string[]) => ({
      ...base,
      model_name: `strata/${variant_id}`,
      strata: { ...base.strata!, family: 'qwen38' as const, variant_id, compatible_variants },
    })
    const metal = 'macos-arm64-metal'
    const cuda = 'windows-x64-cuda13'
    const primary = model('iq3-xxs-dflash2', [metal, cuda])
    const lighter = model('q2-0-dflash2', [metal, cuda])
    const cudaOnly = model('iq2-xs-dflash2', [cuda])
    const models = [lighter, primary, cudaOnly]

    expect(groupStrataCatalogRows(models, metal)).toEqual([
      { ...primary, strataVariants: [lighter.strata, primary.strata] },
    ])
    expect(groupStrataCatalogRows(models, cuda)).toEqual([
      { ...primary, strataVariants: [lighter.strata, primary.strata, cudaOnly.strata] },
    ])
    expect(groupStrataCatalogRows(models)).toEqual([primary])
  })

  it('keeps different Flash-Next releases separate and groups the quants of one release', () => {
    const [base] = strataCatalogRows(fixture)
    const cuda = 'linux-x64-cuda13'
    const model = (variant_id: string, family: NonNullable<typeof base.strata>['family']) => ({
      ...base,
      model_name: `strata/${variant_id}`,
      strata: { ...base.strata!, family, variant_id, compatible_variants: [cuda] },
    })
    const original = model('iq3-xxs-dflash2', 'qwen38')
    const swift = model('swift-iq2-xs', 'qwen38')
    const swiftHeavy = model('swift-iq3-s', 'qwen38')
    const deepseek = model('ista-2-00bpw-dspark', 'deepseek41')
    const deepseekCoder = model('ista-coder-dspark', 'deepseek41')
    expect(groupStrataCatalogRows([original, swift, swiftHeavy, deepseek, deepseekCoder], cuda)).toEqual([
      original,
      { ...swift, strataVariants: [swift.strata, swiftHeavy.strata] },
      { ...deepseek, strataVariants: [deepseek.strata, deepseekCoder.strata] },
    ])
  })

  it('groups configured variants by their weights repository and preserves independent install IDs', () => {
    const [base] = strataCatalogRows(fixture)
    const d = base.strata!
    const configured = (variant_id: string, repo: string) => ({
      ...base,
      strata: {
        ...d, variant_id, profile_id: d.variant_id,
        sources: d.sources.map(source => source.id === 'weights' ? { ...source, repo } : source),
      },
    })
    const a = configured('a-small', 'owner/model-a')
    const b = configured('a-large', 'owner/model-a')
    const c = configured('b-small', 'owner/model-b')
    expect(groupStrataCatalogRows([base, a, b, c], d.compatible_variants[0])).toEqual([
      base, { ...a, strataVariants: [a.strata, b.strata] }, c,
    ])
  })

  it('projects pinned variants with their full size and dedicated engine', () => {
    const [model] = strataCatalogRows(fixture)
    expect(model.model_name).toBe('strata/ud-q4-k-xl-mtp')
    expect(modelEngineIds(model)).toEqual(['strata'])
    expect(hubModelFacts(model, { budgetBytes: 100 })).toMatchObject({
      format: 'strata',
      sizeBytes: 23752946592,
      fit: undefined,
    })
  })

  it('has no fallback shelf for an ordinary GGUF', () => {
    expect(strataCatalogRows({ ...fixture, collections: {} })).toEqual([])
    expect(
      modelEngineIds({ model_name: 'test/Example-GGUF', downloads: 0 })
    ).not.toContain('strata')
    expect(hubFormats({ mlx: false, managed: [], strata: true })).toEqual([
      'gguf',
      'strata',
    ])
  })

  it('rejects a descriptor with a missing shard hash', () => {
    const invalid = structuredClone(fixture)
    invalid.models['strata-qwen36-ud-q4-k-xl'].definition.files[0].sha256 = ''
    expect(() => strataCatalogRows(invalid)).toThrow(
      /Invalid Strata descriptor/
    )
  })
})
