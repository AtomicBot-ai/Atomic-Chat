import { expect, it, vi } from 'vitest'
import type { CatalogModel } from '@/services/models/types'
import { atomicModelCatalogBaseline } from '@janhq/core'
import {
  atomicEngineCards,
  atomicEngineDiscoveryCards,
  catalogChatModel,
} from '@/services/models/hf-catalog'
import { pickDownloadQuant } from '../model-card'
import { hubModelFacts } from '../hub-model-facts'
import { modelFitsBudget } from '../hub-filters'
import {
  atomicEngineCard,
  hubEngine,
  isAtomicEngineFile,
  modelEngineIds,
} from '../hub-model-engines'

it('adds Atomic Engine to the existing Qwen4 GGUF row and retains the other providers', () => {
  const ids = (name: string, developer?: string) =>
    modelEngineIds({
      model_name: name,
      developer,
      library_name: 'gguf',
    } as CatalogModel)
  expect(hubEngine('atomic-engine')?.format).toBe('gguf')
  expect(ids('AtomicChat/Qwen4-35B-A3B-GGUF')).toEqual([
    'llamacpp-upstream',
    'llamacpp',
    'atomic-engine',
  ])
  expect(ids('Qwen4-35B-A3B-GGUF', 'AtomicChat')).toContain('atomic-engine')
  expect(ids('AnotherOrg/Qwen4-35B-A3B-GGUF')).not.toContain('atomic-engine')
  expect(ids('AtomicChat/Qwen4-35B-A3B-GGUF-copy')).not.toContain(
    'atomic-engine'
  )
})

it('shows three pinned weights on one card and limits the engine action to those exact files', () => {
  const repo = 'AtomicChat/Qwen4-35B-A3B-GGUF'
  const card = atomicEngineCard({ model_name: repo } as CatalogModel)!
  expect([...atomicEngineCards().values()]).toContain(card)
  expect(card.quants?.map((q) => q.model_id)).toEqual(
    ['IQ2_XS', 'IQ3_S', 'Q4_K_M-Compact'].map(
      (suffix) => 'AtomicChat/Qwen4-35B-A3B-AD-' + suffix
    )
  )
  expect(card.mmproj_models).toEqual([])
  expect(pickDownloadQuant(card)?.model_id).toBe('AtomicChat/Qwen4-35B-A3B-AD-IQ2_XS')
  for (const q of card.quants!) {
    expect(q.path).toMatch(/\/resolve\/[a-f0-9]{40}\//)
    expect(isAtomicEngineFile(card, q.path)).toBe(true)
    expect(
      isAtomicEngineFile(
        card,
        q.path.replace(repo, 'OtherOrg/Qwen4-35B-A3B-GGUF')
      )
    ).toBe(false)
  }
  const compact = card.quants![2].path
  expect(isAtomicEngineFile(card, compact.replace('-Compact', ''))).toBe(false)
  expect(
    isAtomicEngineFile(
      card,
      compact.replace('/Qwen4-35B-A3B-AD-', '/copy/Qwen4-35B-A3B-AD-')
    )
  ).toBe(false)
})

it('projects the full llama.cpp repository alongside the pinned Atomic Engine files', () => {
  const repo = 'AtomicChat/Qwen4-35B-A3B-GGUF'
  const catalog = atomicModelCatalogBaseline()
  const pinned = atomicEngineCards(catalog).get(repo.toLowerCase())
  const full = catalogChatModel(repo, catalog)

  expect(pinned?.quants).toHaveLength(3)
  expect(full?.quants?.map(({ model_id }) => model_id)).toContain('AtomicChat/Qwen4-35B-A3B-AD-Q5_K_M')
  expect(full?.quants?.length).toBeGreaterThan(pinned?.quants?.length ?? 0)
  expect(full?.mmproj_models?.length).toBeGreaterThan(0)
})

it('respects removal from the remote collection and narrows a legacy whole-card reference', () => {
  const catalog = structuredClone(atomicModelCatalogBaseline())
  const collection = catalog.collections['atomic-engine-models']
  collection.entries![0].variant = 'default'
  expect([...atomicEngineCards(catalog).values()][0]?.num_quants).toBe(3)
  const empty = {
    ...catalog,
    collections: {
      ...catalog.collections,
      'atomic-engine-models': { ...collection, entries: [] },
    },
  }
  expect(atomicEngineCards(empty).size).toBe(0)
})

it('lists documented weights in the filter and offers the native action only for qualified Qwen4 files', () => {
  const discovery = atomicEngineDiscoveryCards()
  const catalog = structuredClone(atomicModelCatalogBaseline())
  const entries = catalog.collections['atomic-engine-discovery'].entries!
  expect(entries.length).toBeGreaterThan(0)
  for (const { model, variant } of entries) {
    const repo = model.slice('chat:'.length)
    const card = discovery.get(repo.toLowerCase())!
    const entry = catalog.models[model]
    expect(card.description).toBe(entry.variants[variant].summary ?? entry.definition.summary)
    expect(modelEngineIds(card)).toContain('atomic-engine')
    expect(card.quants?.length).toBeGreaterThan(0)
    for (const quant of card.quants!) expect(isAtomicEngineFile(card, quant.path)).toBe(false)
  }
  expect(discovery.size).toBe(entries.length + 2)
  const edited = discovery.get('atomicchat/qwen4-35b-a3b-uncensored-gguf')!
  expect(edited.quants?.map((q) => q.model_id)).toEqual(
    ['IQ2_XS', 'IQ3_S'].map((suffix) => 'AtomicChat/Qwen4-35B-A3B-Uncensored-AD-' + suffix)
  )
  for (const q of edited.quants!) expect(isAtomicEngineFile(edited, q.path)).toBe(true)
  expect(isAtomicEngineFile(edited, edited.quants![0].path.replace('IQ2_XS', 'IQ2_XXS'))).toBe(false)
  const qwen = discovery.get('atomicchat/qwen4-35b-a3b-gguf')!
  const other = discovery.get('unsloth/inkling-2-mini-gguf')!
  expect(isAtomicEngineFile(other, qwen.quants![0].path)).toBe(false)
  delete catalog.collections['atomic-engine-discovery']
  expect([...atomicEngineDiscoveryCards(catalog).keys()]).toEqual([...atomicEngineCards(catalog).keys()])
})

it('prefers the two AtomicChat Q8 builds and keeps other documented PolyStrata sizes', () => {
  const catalog = structuredClone(atomicModelCatalogBaseline())
  catalog.collections['atomic-engine-discovery'].entries!.reverse()
  const cards = atomicEngineDiscoveryCards(catalog)
  const owners = [...cards.values()].map((card) => card.model_name.startsWith('AtomicChat/'))
  expect(owners.lastIndexOf(true)).toBeLessThan(owners.indexOf(false))
  for (const repo of ['lfm2.5-24b-a2b-gguf', 'flint-gguf']) {
    const own = cards.get('atomicchat/' + repo)!
    expect(own.quants?.map((q) => q.path.split('/').pop())).toEqual([
      expect.stringMatching(/-AD-Q8_0\.gguf$/),
    ])
    const unsloth = cards.get('unsloth/' + repo)!
    expect(unsloth.quants?.some((q) => q.path.endsWith('-Q8_0.gguf'))).toBe(false)
    expect(unsloth.quants?.some((q) => q.path.endsWith('-UD-Q3_K_XL.gguf'))).toBe(true)
  }
  expect(cards.get('unsloth/qwen3.6-35b-a3b-mtp-gguf')?.num_quants).toBe(3)
  expect(cards.get('hob-forge/kolibri-1-gguf')?.num_quants).toBe(3)
  expect(cards.get('unsloth/deepseek-v4-flash-0731-gguf')?.num_quants).toBe(1)
})

it.each(['macos', 'windows', 'linux'])(
  'filters Nano in Atomic Engine independently of the general GGUF catalog on %s',
  (os) => {
    vi.stubGlobal('IS_MACOS', os === 'macos')
    vi.stubGlobal('IS_WINDOWS', os === 'windows')
    vi.stubGlobal('IS_LINUX', os === 'linux')
    try {
      const catalog = structuredClone(atomicModelCatalogBaseline())
      const repo = 'AtomicChat/NemoChonk-Nano-95B-A7B-GGUF'
      const model = 'chat:' + repo
      const path = 'NemoChonk-Nano-95B-A7B-Preview-IQ2_M.gguf'
      catalog.models[model] = {
        kind: 'chat',
        format: 'gguf',
        definition: { model_name: repo, revision: 'a'.repeat(40) },
        files: [{ path, size: 34709497440 }],
        variants: { default: {}, 'atomic-engine': { runtime: 'nemochonk', files: [path] } },
      }
      catalog.collections['atomic-engine-models'].entries!.push({ model, variant: 'atomic-engine' })
      catalog.collections['atomic-engine-discovery'].entries!.push({ model, variant: 'default' })

      expect(atomicEngineCards(catalog).has(repo.toLowerCase())).toBe(os !== 'macos')
      const cards = atomicEngineDiscoveryCards(catalog)
      expect(cards.has(repo.toLowerCase())).toBe(os !== 'macos')
      expect(cards.has('atomicchat/qwen4-35b-a3b-gguf')).toBe(true)
      expect(catalogChatModel(repo, catalog)?.quants).toHaveLength(1)
    } finally {
      vi.unstubAllGlobals()
    }
  }
)

it('uses SSD streaming only for a Maya catalog selection and keeps the full shard size', () => {
  const repo = 'AtomicChat/Example-GGUF'
  const model = 'chat:' + repo
  const files = [1, 2].map((part) => ({
    path: 'Example-IQ2_XS-0000' + part + '-of-00002.gguf',
    size: 136 * 1024 ** 3,
    model_id: 'AtomicChat/Example-IQ2_XS',
    sha256: String(part).repeat(64),
  }))
  const catalog = structuredClone(atomicModelCatalogBaseline())
  catalog.models[model] = {
    kind: 'chat',
    format: 'gguf',
    definition: { model_name: repo, revision: 'a'.repeat(40) },
    variants: { selected: { runtime: 'maya-ds4', files: files.map((f) => f.path) } },
    files,
  }
  catalog.collections['atomic-engine-models'].entries!.push({ model, variant: 'selected' })

  const budgetBytes = 32 * 1024 ** 3
  const cards = atomicEngineDiscoveryCards(catalog)
  const maya = cards.get(repo.toLowerCase())!
  const standard = catalogChatModel(repo, catalog)!
  expect(maya.quants).toHaveLength(1)
  expect(hubModelFacts(maya, { budgetBytes })).toMatchObject({
    fit: 'streaming',
    sizeBytes: 272 * 1024 ** 3,
  })
  expect(modelFitsBudget(maya, budgetBytes)).toBe(true)
  expect(hubModelFacts(standard, { budgetBytes }).fit).toBe('no')
  expect(modelFitsBudget(standard, budgetBytes)).toBe(false)
  const qwen = cards.get('atomicchat/qwen4-35b-a3b-gguf')!
  expect(hubModelFacts(qwen, { budgetBytes }).fit).not.toBe('streaming')
})

it('keeps the first RCO card and hides DFlash2 in both catalog views', () => {
  const catalog = structuredClone(atomicModelCatalogBaseline())
  const repo = 'AtomicChat/Qwen4-35B-A3B-Uncensored-GSQ-RCO-GGUF'
  const model = 'chat:' + repo
  const path = 'Qwen4-35B-A3B-Uncensored-v6-IQ2_XS-RCO.gguf'
  const model_id = 'AtomicChat/Qwen4-35B-A3B-Uncensored-v6-RCO-IQ2_XS'
  const title = 'Qwen4 35B A3B Uncensored v6 RCO'
  const dflash2 = 'dflash2/dflash2-Qwen4-35B-A3B-Q4-K-Mixed.gguf'
  catalog.models[model] = {
    kind: 'chat',
    format: 'gguf',
    definition: { model_name: repo, revision: 'a'.repeat(40), title },
    variants: { 'atomic-engine': { files: [path] } },
    files: [
      { path, model_id, size: 24e9, sha256: 'a'.repeat(64), lazy_tensor_bytes: 11e9 },
      { path: dflash2, size: 472657632, sha256: 'b'.repeat(64) },
      { path: 'dflash2/model.safetensors', size: 790326352, sha256: 'c'.repeat(64) },
    ],
  }
  catalog.collections['atomic-engine-models'].entries!.unshift({ model, variant: 'atomic-engine' })
  const card = [...atomicEngineDiscoveryCards(catalog).values()][0]
  expect(card.displayName).toBe(title)
  expect(pickDownloadQuant(card)?.model_id).toBe(model_id)
  for (const view of [card, catalogChatModel(repo, catalog)]) {
    expect(view?.quants).toHaveLength(1)
    expect(view?.safetensors_files).toEqual([])
    expect(view?.quants?.[0]).toMatchObject({ model_id, residentWeightBytes: 13e9 })
  }
})
