import { expect, it, vi } from 'vitest'
import baseline from '../../../../core/src/browser/modelCatalogBaseline.json'
import { isDeepSeek1214, matchesAtomicQuant, requiresR2 } from '../atomic-engine-model-id'
import type { CatalogModel, HuggingFaceRepo } from '@/services/models/types'
import { atomicModelCatalogBaseline, parseAtomicModelCatalog, projectAtomicModelCollection } from '@janhq/core'
import {
  atomicEngineCards,
  atomicEngineDiscoveryCards,
  catalogChatModel,
  hfRepoToCatalogModel,
} from '@/services/models/hf-catalog'
import { findInstalledLocalModel, quantModelIds, withInstalledAtomicTools } from '../hub-installed'
import { downloadQuantLabel, pickDownloadQuant } from '../model-card'
import { hubModelFacts, hubSupportsTools } from '../hub-model-facts'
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
  const repo = 'AtomicChat/Qwen4-35B-A3B-GGUF'
  collection.entries!.find((ref) => ref.model === 'chat:' + repo)!.variant = 'default'
  expect(atomicEngineCards(catalog).get(repo.toLowerCase())?.num_quants).toBe(3)
  const empty = {
    ...catalog,
    collections: {
      ...catalog.collections,
      'atomic-engine-models': { ...collection, entries: [] },
      'atomic-engine-v5-models': { ...collection, entries: [] },
    },
  }
  expect(atomicEngineCards(empty).size).toBe(0)
})

it('lists documented weights in the filter and reserves the native action for qualified files', () => {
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
  expect(discovery.size).toBe(entries.length + atomicEngineCards().size)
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

it('keeps adapter 5 opt-in and the shared GGUF outside the legacy launch selection', () => {
  vi.stubGlobal('IS_LINUX', true)
  try {
    const catalog = structuredClone(atomicModelCatalogBaseline())
    const name = 'atomic-engine-v5-models'
    const muse = 'AtomicChat/Muse-Glimmer-1.5-30B-GGUF'
    const nano = 'AtomicChat/NemoChonk-Nano-95B-A7B-GGUF'
    const refs = catalog.collections[name].entries!
    expect(refs.map(ref => ref.model)).toEqual(['chat:' + muse, 'chat:' + nano])
    expect(projectAtomicModelCollection(catalog, name).models).toEqual(
      refs.map(ref => catalog.models[ref.model].definition)
    )
    const legacy = catalog.collections['atomic-engine-models'].entries!
    expect(legacy.some(ref => refs.some(item => item.model === ref.model))).toBe(false)
    delete catalog.collections[name]
    expect(projectAtomicModelCollection(parseAtomicModelCatalog(catalog), name).models).toEqual([])
    const cards = atomicEngineCards(catalog)
    expect(cards.has(muse.toLowerCase())).toBe(false)
    expect(cards.has(nano.toLowerCase())).toBe(false)
    expect(cards.has('atomicchat/qwen4-35b-a3b-gguf')).toBe(true)
    expect(catalogChatModel(muse, catalog)?.quants!.length).toBeGreaterThan(2)
    catalog.collections[name] = { header: { schema_version: 1 }, entries: [legacy[0]] }
    expect(() => parseAtomicModelCatalog(catalog)).toThrow('Invalid adapter 5 selection')
  } finally {
    vi.unstubAllGlobals()
  }
})

it('uses the same Nano id for direct HF and managed downloads while finding nested installations', () => {
  const modelId = 'AtomicChat/NemoChonk-Nano-95B-A7B-GGUF'
  const catalog = atomicModelCatalogBaseline()
  const entry = catalog.models['chat:' + modelId]
  const repo = {
    author: 'AtomicChat',
    modelId,
    sha: entry.definition.revision,
    siblings: entry.files!.map(({ path, size }) => ({ rfilename: path, size })),
  } as HuggingFaceRepo
  const direct = hfRepoToCatalogModel(repo)
  expect(direct.quants).toEqual(catalogChatModel(modelId, catalog)?.quants)
  expect(direct.quants).toHaveLength(3)
  for (const q of direct.quants!) {
    const leaf = q.model_id.split('/')[1]
    const old = q.model_id + '/' + leaf
    const provider = 'llamacpp-upstream'
    expect(
      findInstalledLocalModel(
        [{ provider, models: [{ id: old }] } as ModelProvider],
        quantModelIds(direct, q.model_id)
      )
    ).toEqual({ provider, modelId: old })
  }
  const other = hfRepoToCatalogModel({
    ...repo,
    author: 'Other',
    modelId: 'Other/Nano',
  })
  expect(other.quants?.[0].model_id.split('/')).toHaveLength(3)
})

it.each(['macos', 'linux'])(
  'keeps the bundled r16 model IDs usable offline on %s',
  (os) => {
    const metal = os === 'macos'
    vi.stubGlobal('IS_MACOS', metal)
    vi.stubGlobal('IS_WINDOWS', false)
    vi.stubGlobal('IS_LINUX', !metal)
    try {
      const cards = atomicEngineCards(
        structuredClone(atomicModelCatalogBaseline())
      )
      const nano = cards.get('atomicchat/nemochonk-nano-95b-a7b-gguf')!
      const muse = cards.get('atomicchat/muse-glimmer-1.5-30b-gguf')!
      const formats = metal ? ['IQ2_M'] : ['IQ2_M', 'Q4_K_M', 'MXFP4_MOE']
      expect(nano.quants?.map((q) => q.model_id)).toEqual(
        formats.map(
          (format) => 'AtomicChat/NemoChonk-Nano-95B-A7B-Preview-' + format
        )
      )
      expect(muse.quants?.map((q) => q.model_id)).toEqual([
        'AtomicChat/Muse-Glimmer-1.5-30B-' +
          (metal ? 'IQ4_XS' : 'GSQ-RCO-7460M-IQ2_XXS_XS'),
      ])
      expect(muse.preferredQuantId).toBe(muse.quants?.[0].model_id)
      const shared = catalogChatModel(muse.model_name)!
      const ids = shared.quants?.map((q) => q.model_id)
      expect(ids).toContain('AtomicChat/Muse-Glimmer-1.5-30B-IQ4_XS')
      expect(ids).toContain(
        'AtomicChat/Muse-Glimmer-1_5-30B-GSQ-RCO-7460M-IQ2_XXS_XS'
      )
      expect(ids).not.toContain(
        'AtomicChat/Muse-Glimmer-1.5-30B-GSQ-RCO-7460M-IQ2_XXS_XS'
      )
    } finally {
      vi.unstubAllGlobals()
    }
  }
)

it.each([
  { runtime: 'Nano', repo: 'AtomicChat/NemoChonk-Nano-95B-A7B-GGUF', metal: true },
  { runtime: 'Muse', repo: 'AtomicChat/Muse-Glimmer-1.5-30B-GGUF', metal: true },
  { runtime: 'Muse', repo: 'AtomicChat/Muse-Glimmer-1.5-30B-GGUF', metal: false },
])('uses installed $runtime tools over the v5 variant (Metal $metal)', ({ runtime, repo, metal }) => {
  vi.stubGlobal('IS_MACOS', metal)
  vi.stubGlobal('IS_WINDOWS', !metal)
  try {
    const catalog = structuredClone(atomicModelCatalogBaseline())
    catalog.models['chat:' + repo].variants['atomic-engine'].tools = true
    const cards = atomicEngineCards(catalog)
    const card = cards.get(repo.toLowerCase())!
    const id = card.quants![0].model_id
    const nano = runtime === 'Nano'
    const alias = nano ? id + '/' + id.split('/')[1] : id.replace('1.5', '1_5')
    const installed = (provider: string, capabilities: string[]) => ({
      provider, active: true, settings: [], models: [{ id: alias, capabilities }],
    })
    const old = withInstalledAtomicTools(card, [
      installed('llamacpp-upstream', ['tools']),
      installed('atomic-engine', nano ? ['reasoning'] : []),
    ])
    expect(hubSupportsTools({ model: old, pick: { categories: ['tools'] } })).toBe(false)
    if (!nano) expect(old.description).toBe('')
    expect(hubSupportsTools({ model: card })).toBe(true)
    expect(hubModelFacts(card, { budgetBytes: 0 }).capabilities.map((c) => c.label))
      .toEqual(nano ? ['Tool Use', 'Reasoning'] : ['Tool Use'])
    expect(hubSupportsTools({ model: catalogChatModel(repo, catalog)! })).toBe(false)
    const legacy = structuredClone(catalog)
    legacy.models['chat:' + repo].variants['atomic-engine'].tools = false
    const oldCard = atomicEngineCards(legacy).get(repo.toLowerCase())!
    expect(hubSupportsTools({ model: oldCard })).toBe(false)
    const current = withInstalledAtomicTools(oldCard, [installed('atomic-engine', ['tools'])])
    expect(hubSupportsTools({ model: current })).toBe(true)
    if (!nano) expect(current.description).toBe('')
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each(['macos', 'windows', 'linux'])(
  'selects r16 Nano and Muse weights before installation on %s',
  (os) => {
    vi.stubGlobal('IS_MACOS', os === 'macos')
    vi.stubGlobal('IS_WINDOWS', os === 'windows')
    vi.stubGlobal('IS_LINUX', os === 'linux')
    try {
      const catalog = structuredClone(atomicModelCatalogBaseline())
      catalog.collections['atomic-engine-v5-models'].entries = []
      const nano = 'NemoChonk-Nano-95B-A7B-Preview'
      const muse = 'Muse-Glimmer-1.5-30B'
      const repo = 'AtomicChat/NemoChonk-Nano-95B-A7B-GGUF'
      const museRepo = 'AtomicChat/' + muse + '-GGUF'
      const iq2 = nano + '-IQ2_M'
      const q4 = nano + '-Q4_K_M'
      const mx = nano + '-MXFP4_MOE'
      const metal = muse + '-IQ4_XS'
      const cuda = muse + '-GSQ-RCO-7460M-IQ2_XXS_XS'
      const split = (name: string) => [2, 1].map((part) =>
        name + '/' + name + '-0000' + part + '-of-00002.gguf'
      )
      function add(name: string, runtime: string, paths: string[]) {
        const model = 'chat:' + name
        catalog.models[model] = {
          kind: 'chat',
          format: 'gguf',
          definition: { model_name: name, revision: 'a'.repeat(40), summary: 'Multimodal reasoning' },
          files: paths.map((path) => ({
            path,
            size: 2 ** 30,
            model_id: 'AtomicChat/' + path.split('/').pop()!.replace(/(-0000\d-of-00002)?\.gguf$/, ''),
          })),
          variants: { default: {}, 'atomic-engine': { runtime, files: [...paths, paths[0]] } },
        }
        catalog.collections['atomic-engine-v5-models'].entries!.push({ model, variant: 'atomic-engine' })
        catalog.collections['atomic-engine-discovery'].entries!.push({ model, variant: 'default' })
      }
      add(repo, 'nemochonk', [
        ...split(q4), ...split(mx), iq2 + '/' + iq2 + '.gguf', 'dflash2/model.safetensors',
      ])
      add(museRepo, 'muse-glimmer', [
        metal + '.gguf', cuda + '.gguf', 'dflash-' + muse + '-Q4_0.gguf',
      ])

      const cards = atomicEngineDiscoveryCards(catalog)
      const nanoCard = cards.get(repo.toLowerCase())!
      const museCard = cards.get(museRepo.toLowerCase())!
      const mac = os === 'macos'
      expect(nanoCard.quants?.map((q) => downloadQuantLabel(q.model_id))).toEqual(
        mac ? ['IQ2_M'] : ['Q4_K_M', 'MXFP4_MOE', 'IQ2_M']
      )
      if (!mac) {
        for (const q of nanoCard.quants!.slice(0, 2)) {
          expect(q.path).toMatch(/-00001-of-00002\.gguf$/)
          expect(q.file_size).toBe('2.0 GB')
        }
      }
      const target = mac ? metal : cuda
      expect(museCard.quants).toEqual([expect.objectContaining({
        path: 'https://huggingface.co/' + museRepo + '/resolve/' + 'a'.repeat(40) + '/' + target + '.gguf',
        model_id: 'AtomicChat/' + target,
      })])
      expect(pickDownloadQuant(museCard)?.model_id).toBe('AtomicChat/' + target)
      for (const card of [nanoCard, museCard]) {
        expect(card).toBe(atomicEngineCards(catalog).get(card.model_name.toLowerCase()))
        expect(card.safetensors_files).toEqual([])
        expect(hubSupportsTools({ model: card, pick: { categories: ['tools'] } })).toBe(false)
        const facts = hubModelFacts(card, { budgetBytes: 0, categories: ['vision', 'tools'] })
        expect(facts.capabilities.map((c) => c.label)).toEqual(card === nanoCard ? ['Reasoning'] : [])
      }
      expect(cards.has('atomicchat/qwen4-35b-a3b-gguf')).toBe(true)
      expect(catalogChatModel(repo, catalog)?.quants).toHaveLength(3)
      expect(catalogChatModel(museRepo, catalog)?.quants).toHaveLength(2)
      const partial = structuredClone(catalog)
      partial.models['chat:' + repo].files = [{ path: split(q4)[0], size: 2 ** 30 }]
      expect(atomicEngineDiscoveryCards(partial).has(repo.toLowerCase())).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  }
)

it.each([false, true])('keeps four DeepSeek quants and exactly one mandatory R2 choice offline, Uncensored=%s', (uncensored) => {
  const name = 'AtomicChat/DeepSeek-V4.1-Flash-1214-' + (uncensored ? 'Uncensored-' : '') + 'GSQ-RCO-'
  const catalog = parseAtomicModelCatalog(baseline)
  const card = atomicEngineDiscoveryCards(catalog).get((name + 'GGUF').toLowerCase())!
  const ids = card.quants!.map((q) => q.model_id)
  const revision = uncensored ? 'v2-' : ''
  expect(ids.sort()).toEqual(['IQ1_M', 'IQ2_XXS', revision + 'IQ2_XS', revision + 'Q2_K-Fast']
    .map((suffix) => name + suffix).sort())
  expect(ids.filter(isDeepSeek1214)).toEqual(ids)
  expect(ids.filter(requiresR2)).toEqual([name + 'IQ2_XXS'])
  for (const id of ids) {
    const alias = id.split('/')[1].replace('4.1', '4_1')
    expect(matchesAtomicQuant([id], [alias])).toBe(true)
    expect(matchesAtomicQuant(ids.filter((other) => other !== id), [alias])).toBe(false)
    expect(isDeepSeek1214('Other/' + alias)).toBe(false)
  }
  for (const suffix of ['IQ2_XS', 'Q2_K-Fast'])
    expect(isDeepSeek1214(name + (uncensored ? '' : 'v2-') + suffix)).toBe(false)
  expect(hubModelFacts(card, { budgetBytes: 32 * 1024 ** 3 }).fit).toBe('streaming')
})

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
