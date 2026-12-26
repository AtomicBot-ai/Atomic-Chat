import {
  atomicModelCatalogBaseline,
  atomicModelCatalogSnapshot,
} from '@janhq/core'

type CardMap = Record<string, unknown>

function isRecord(value: unknown): value is CardMap {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseCardOverride(raw?: string): CardMap {
  if (!raw) return {}
  try {
    const value: unknown = JSON.parse(raw)
    if (isRecord(value)) return value
  } catch {
    // Invalid preview copy must never block setup.
  }
  return {}
}

const overrides = parseCardOverride(import.meta.env.VITE_ONBOARDING_CARD_COPY)
let bundled: CardMap | undefined

function readCopy(entry: unknown, language: string) {
  if (!isRecord(entry)) return
  for (const locale of [language, language.split('-')[0], 'en']) {
    const copy = entry[locale]
    if (!isRecord(copy)) continue
    const label = typeof copy.label === 'string' && copy.label.trim()
    const description =
      typeof copy.description === 'string' && copy.description.trim()
    if (label && label.length <= 30 && description && description.length <= 140)
      return { label, description }
  }
}

// The card key is shared by both editions. A cached catalog can predate
// onboarding_cards, so fall back per card without replacing its model or quant.
export function onboardingCardCopy(
  key: string,
  language = 'en',
  catalog = atomicModelCatalogSnapshot().collections.recommended
    .onboarding_cards,
  preview = overrides
) {
  const copy =
    readCopy(preview[key], language) ?? readCopy(catalog?.[key], language)
  if (copy) return copy
  bundled ??=
    atomicModelCatalogBaseline().collections.recommended.onboarding_cards ?? {}
  return readCopy(bundled[key], language)
}
