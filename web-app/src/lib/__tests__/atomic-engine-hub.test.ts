import { expect, it } from 'vitest'
import type { CatalogModel } from '@/services/models/types'
import { atomicModelCatalogBaseline } from '@janhq/core'
import { atomicEngineCards, atomicEngineDiscoveryCards } from '@/services/models/hf-catalog'
import { pickDownloadQuant } from '../model-card'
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
  for (const { model } of entries) {
    const repo = model.slice('chat:'.length)
    const card = discovery.get(repo.toLowerCase())!
    expect(card.description).toBe(catalog.models[model].definition.summary)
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
