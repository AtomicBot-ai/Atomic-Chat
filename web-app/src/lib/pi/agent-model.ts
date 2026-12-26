import { isAnswerableModel } from '@/lib/answerable-model'
import { isCloudProvider, isProviderConnected } from '@/lib/cloud-providers'
import { LLAMACPP_PROVIDERS } from '@/lib/hub-installed'
import { piModelAvailable } from './integrations'

/** Eligibility for an interactive turn, including providers disabled since selection. */
export function canUseAgentModel(provider?: ModelProvider, model?: Model) {
  return (
    !!provider &&
    provider.active !== false &&
    !!model &&
    isAnswerableModel(model) &&
    piModelAvailable(provider, model) &&
    (!isCloudProvider(provider) || isProviderConnected(provider))
  )
}

export function agentChoices(
  providers: ModelProvider[],
  preferred = 'llamacpp-upstream'
) {
  const local = new Set<string>()
  return [...providers]
    .sort(
      (a, b) =>
        Number(b.provider === preferred) - Number(a.provider === preferred)
    )
    .flatMap((provider) => {
      const remote = isCloudProvider(provider)
      return (provider.models ?? []).flatMap((model) => {
        if (!canUseAgentModel(provider, model)) return []
        // Several llama.cpp providers can expose the same file.
        if (LLAMACPP_PROVIDERS.some((name) => name === provider.provider)) {
          if (local.has(model.id)) return []
          local.add(model.id)
        }
        return [{ provider, model, remote }]
      })
    })
}
