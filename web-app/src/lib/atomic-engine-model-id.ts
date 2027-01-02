import { deepSeek1214Id } from '../../../extensions/atomic-engine-extension/src/deepseek'
export {
  deepSeek1214Id,
  findAtomicModel,
  hasR2,
  isDeepSeek1214,
  requiresR2,
} from '../../../extensions/atomic-engine-extension/src/deepseek'

// These five v5 weights have a second Hub spelling. The discovery feed
// sanitizes dots and HF imports used to retain Nano's enclosing directory.
const legacyIds = new Map<string, string>()
for (const suffix of ['IQ4_XS', 'GSQ-RCO-7460M-IQ2_XXS_XS']) {
  const id = 'AtomicChat/Muse-Glimmer-1.5-30B-' + suffix
  legacyIds.set(id, id.replace('1.5', '1_5'))
}
for (const suffix of ['IQ2_M', 'Q4_K_M', 'MXFP4_MOE']) {
  const name = 'NemoChonk-Nano-95B-A7B-Preview-' + suffix
  legacyIds.set('AtomicChat/' + name, 'AtomicChat/' + name + '/' + name)
}
const canonicalIds = new Map([...legacyIds].map(([id, legacy]) => [legacy, id]))

export function atomicEngineModelId(id: string) {
  return canonicalIds.get(id) ?? id
}

export function alternateAtomicModelId(id: string) {
  return legacyIds.get(id) ?? canonicalIds.get(id)
}

export function isAtomicV5Quant(id: string) {
  return legacyIds.has(atomicEngineModelId(id))
}

// Keep the shared Muse ids. For Nano a second registration would put one
// model inside the other model's directory and hide it during library scans.
export function nanoDownloadId(repo: string, id: string) {
  return repo === 'AtomicChat/NemoChonk-Nano-95B-A7B-GGUF'
    ? atomicEngineModelId(id)
    : id
}

export function matchesAtomicQuant(quants: string[], ids: string[]) {
  return ids.some((id) => {
    const canonical = deepSeek1214Id(id)
    return canonical
      ? quants.some((q) => deepSeek1214Id(q) === canonical)
      : quants.includes(atomicEngineModelId(id))
  })
}

export function isAtomicDeepSeek(provider: string, id: string) {
  return provider === 'atomic-engine' && /^(?:AtomicChat\/)?DeepSeek-V4[._]1-Flash-/.test(id)
}
