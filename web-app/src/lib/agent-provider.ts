import { isManagedProvider } from '@/lib/managed-engines'
import {
  isKeylessRemoteProvider,
  isLocalProvider,
  isSubscriptionProvider,
} from '@/utils/registerRemoteProvider'

/** Local providers available through the app-managed model endpoint. */
export const AGENT_LOCAL_PROVIDERS = [
  'llamacpp',
  'llamacpp-upstream',
  'atomic-prism',
  'mlx',
  'foundry-local',
  'litert-lm',
  'geniex',
  'fastflowlm',
  'atomic-engine',
  'strata',
  'splash',
] as const

/** Why Agent mode is unavailable. `null` from the helpers below means it is. */
export type AgentProviderBlockReason =
  | 'unsupported-provider'
  | 'missing-api-key'

export function isAgentLocalProvider(
  provider: string | undefined | null
): boolean {
  if (!provider) return false
  return (
    (AGENT_LOCAL_PROVIDERS as readonly string[]).includes(provider) ||
    isManagedProvider(provider)
  )
}

/** Check provider availability. The pi integration also checks model tool support. */
export function agentProviderBlockReason(
  provider: ModelProvider | undefined | null
): AgentProviderBlockReason | null {
  if (!provider) return 'unsupported-provider'
  if (isAgentLocalProvider(provider.provider)) return null
  // Any other local engine (today: foundation-models) has no transport.
  if (isLocalProvider(provider.provider)) return 'unsupported-provider'
  // Mirrors the registration condition in `DataProvider`: a remote provider is
  // usable when it has a key, when it is a keyless loopback server that needs
  // none, or when it is a subscription whose bearer token the backend attaches
  // itself. Without any of those the proxy cannot authenticate upstream and the
  // run is certain to fail, so it is worth blocking up front.
  if (
    !provider.api_key?.trim() &&
    !isKeylessRemoteProvider(provider) &&
    !isSubscriptionProvider(provider.provider)
  ) {
    return 'missing-api-key'
  }
  return null
}
