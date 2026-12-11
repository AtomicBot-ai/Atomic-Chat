import type { SplashBinding, SplashCatalogProfile } from '@atomic-chat/core/contracts'

export const splashSourceRegistry = (provider: string) =>
  ['llamacpp', 'atomic-prism', 'atomic-engine'].includes(provider) ? 'llamacpp-upstream' : provider

export function sameSplashBinding(first: SplashBinding, second: SplashBinding) {
  return first.model_id === second.model_id && first.variant_id === second.variant_id &&
    first.fingerprint === second.fingerprint &&
    first.owner.provider === second.owner.provider &&
    first.owner.model_id === second.owner.model_id &&
    first.owner.variant_id === second.owner.variant_id
}

export function splashSourceBindings(
  providers: readonly ModelProvider[],
  provider: string,
  modelId: string
): SplashBinding[] {
  return providers.find((entry) => entry.provider === 'splash')?.models.flatMap(({ splash }) =>
    splash && splash.owner.model_id === modelId && splashSourceRegistry(splash.owner.provider) === splashSourceRegistry(provider)
      ? [splash] : []
  ) ?? []
}

export function splashProfileBindings(
  profiles: readonly SplashCatalogProfile[],
  providers: readonly ModelProvider[]
): SplashBinding[] {
  const ids = new Set(profiles.map(({ id }) => id))
  const models = providers.find(({ provider }) => provider === 'splash')?.models ?? []
  return models.flatMap(({ splash }) => {
    if (!splash || !ids.has(splash.owner.variant_id)) return []
    // The pinned profile is the owner variant even when an adapter or vision
    // gives the playable kit a separate variant and launch ID.
    const publicId = `atomic/${splash.variant_id}` +
      (splash.owner.provider === 'external' ? `-${splash.owner.model_id}` : '')
    return splash.model_id === publicId ? [splash] : []
  })
}
