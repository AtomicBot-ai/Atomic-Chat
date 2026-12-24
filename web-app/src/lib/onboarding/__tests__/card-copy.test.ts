import { expect, it } from 'vitest'
import { atomicModelCatalogBaseline } from '@janhq/core'
import {
  BASELINE_RECOMMENDED_MODELS,
  BASELINE_TIER_RECOMMENDATIONS,
  RECOMMENDED_MODEL_FALLBACKS,
} from '@/constants/models'
import { sparkProfiles } from '@/lib/rtx-spark-profiles'
import { onboardingCardCopy, parseCardOverride } from '../card-copy'
import { recommendationCards } from '../recommendation-cards'
import type { DownloadOption } from '@/containers/onboarding/useModelOptions'

it('bundles copy for all tiers, fallback models and Spark recipes', () => {
  const { tiers, onboarding_cards } =
    atomicModelCatalogBaseline().collections.recommended
  const repos = new Set([
    ...Object.values(tiers!)
      .flat()
      .map((row) => String(row.model).split(':')[1]),
    ...Object.values(BASELINE_TIER_RECOMMENDATIONS)
      .flat()
      .map((row) => row.model_name),
    ...BASELINE_RECOMMENDED_MODELS.map((row) => row.model_name),
    ...Object.values(RECOMMENDED_MODEL_FALLBACKS).map((row) => row.model_name),
    ...sparkProfiles.map((row) => row.repo),
  ])
  for (const model_name of repos) {
    const [card] = recommendationCards([
      { catalog: { model_name } } as DownloadOption,
    ])
    expect(onboarding_cards, model_name).toHaveProperty([card.key])
    expect(onboardingCardCopy(card.key, 'en', {}, {}), model_name).toBeDefined()
  }
  expect(onboardingCardCopy('strata:qwen38', 'en', {}, {})?.label).toBe(
    'Coding'
  )
})

const key = 'atomicchat/qwen4-35b-a3b-gguf'
const en = { label: 'Writing', description: 'Draft emails.' }
const fr = { label: 'Rédaction', description: 'Rédigez des e-mails.' }
const catalog = { [key]: { en, fr } }

it('uses localized catalog copy and lets a local preview override a single card', () => {
  const preview = parseCardOverride(JSON.stringify({ [key]: { en } }))
  expect(onboardingCardCopy(key, 'fr-CA', catalog, {})).toEqual(fr)
  expect(onboardingCardCopy(key, 'de-DE', catalog, {})).toEqual(en)
  expect(onboardingCardCopy(key, 'fr', catalog, preview)).toEqual(en)
  expect(
    onboardingCardCopy('strata:qwen38', 'en', catalog, preview)?.label
  ).toBe('Coding')
})

it('ignores malformed overrides and falls back per model for old or invalid catalogs', () => {
  for (const raw of ['{', 'null', '[]', '42']) {
    expect(
      onboardingCardCopy(key, 'en', catalog, parseCardOverride(raw))
    ).toEqual(en)
  }
  for (const copy of [
    null,
    { label: ' ' },
    { ...en, description: 5 },
    { ...en, label: 'x'.repeat(31) },
  ]) {
    expect(
      onboardingCardCopy(key, 'en', { [key]: { en: copy } }, {})?.label
    ).toBe('Everyday & agents')
  }
  expect(onboardingCardCopy('new/model', 'en', {}, {})).toBeUndefined()
})
