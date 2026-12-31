// Only the version number has a sanitized spelling. The v2 suffix belongs
// to two specific Uncensored checkpoints and is part of their identity.
const ids = new Set<string>()
for (const edition of ['', 'Uncensored-']) {
  const revision = edition ? 'v2-' : ''
  for (const quant of ['IQ1_M', 'IQ2_XXS', revision + 'IQ2_XS', revision + 'Q2_K-Fast'])
    ids.add('DeepSeek-V4.1-Flash-1214-' + edition + 'GSQ-RCO-' + quant)
}

export function deepSeek1214Id(id: string) {
  const name = id.replace(/^AtomicChat\//, '').replace('V4_1', 'V4.1')
  return ids.has(name) ? 'AtomicChat/' + name : undefined
}

export function isDeepSeek1214(id: string) {
  return !!deepSeek1214Id(id)
}

export function requiresR2(id: string) {
  return isDeepSeek1214(id) && id.endsWith('-IQ2_XXS')
}

export function findAtomicModel<T extends { id: string }>(models: readonly T[], id: string) {
  const exact = models.find((model) => model.id === id)
  if (exact) return exact
  const canonical = deepSeek1214Id(id)
  if (canonical) return models.find((model) => deepSeek1214Id(model.id) === canonical)
}

export function hasR2(model?: { id: string; runtime?: string; r2Available?: boolean }) {
  return model?.runtime === 'ds41-r2' && model.r2Available === true && isDeepSeek1214(model.id)
}
