/**
 * Removing a model from a provider, shared by every entry point that offers it
 * (the Hub download panel, Settings → Model Providers, the cloud model list).
 *
 * Kept in one place because the order matters: the caches must not be updated
 * before the engine confirms the files are gone, or a failed delete leaves the
 * row hidden until the next provider refresh brings it back — which reads as
 * "the model won't delete" with nothing to explain why.
 */

import { sameSplashBinding, splashSourceBindings, splashSourceRegistry } from '@/services/splash/bindings'
import { removeSplashSource, type SplashRemovalPreview } from '@/services/splash/install'
import { useAppState } from '@/hooks/useAppState'
import { useFavoriteModel } from '@/hooks/useFavoriteModel'
import { useModelProvider } from '@/hooks/useModelProvider'
import type { ServiceHub } from '@/services'
import type { ModelDeletionReport } from '@/services/models/types'
import { isManagedProvider } from '@/lib/managed-engines'
import { isLocalProvider } from '@/utils/registerRemoteProvider'

/**
 * Delete a model and reconcile the app state around it.
 *
 * Only local providers (llama.cpp, MLX, …) own weights on disk and register an
 * inference engine, so only they go through `stopModel` + `deleteModel`. A
 * cloud or self-hosted provider (OpenRouter, a custom OpenAI-compatible
 * endpoint) has no engine — asking for one used to reject with "No engine
 * registered for provider" (#264) — and removing its model is purely a
 * store-level tombstone.
 *
 * Rejects when a local engine refuses (unknown model, missing `model.yml`, a
 * managed model the core could not stop); the caller is expected to
 * surface that. Resolves with what the engine freed when it measured it.
 */
export async function deleteLocalModel(
  serviceHub: ServiceHub,
  modelId: string,
  provider: string,
  preview?: SplashRemovalPreview
): Promise<ModelDeletionReport | void> {
  if (preview && (provider === 'splash' || preview.maintenance.dependencies.length > 0)) {
    const { owner, action, dependencies } = preview.maintenance
    if (action !== 'remove' || owner.provider !== provider || owner.model_id !== modelId)
      throw new Error('The confirmed Splash removal is for a different model.')
    const state = useModelProvider.getState()
    const registry = splashSourceRegistry(provider)
    const removed = (entry: ModelProvider, model: Model) => {
      const binding = model.splash
      if (entry.provider === 'splash' && binding) {
        return dependencies.some((dependency) => sameSplashBinding(dependency, binding))
      }
      return splashSourceRegistry(entry.provider) === registry && model.id === modelId
    }
    const removedIds = new Set([modelId])
    for (const entry of state.providers) {
      for (const model of entry.models) {
        if (removed(entry, model)) removedIds.add(model.id)
      }
    }
    await removeSplashSource(preview)
    const active = useAppState.getState()
    const keep = (entry: ModelProvider) => ({
      ...entry,
      models: entry.models.filter((model) => !removed(entry, model)),
    })
    useModelProvider.setState((current) => ({ providers: current.providers.map(keep) }))
    const remaining = useModelProvider.getState().providers
    for (const entry of remaining) {
      for (const { id } of entry.models) removedIds.delete(id)
    }
    for (const id of removedIds) useFavoriteModel.getState().removeFavorite(id)
    active.setActiveModels(active.activeModels.filter((id) => !removedIds.has(id)))
    // Reconcile the selected model by provider and binding.
    state.setProviders(remaining)
    try {
      state.setProviders((await serviceHub.providers().getProviders()).map(keep))
    } catch (error) {
      console.warn('Could not refresh model providers after Splash source removal:', error)
    }
    return
  }

  let report: ModelDeletionReport | void = undefined
  if (isLocalProvider(provider)) {
    const dependencies = splashSourceBindings(useModelProvider.getState().providers, provider, modelId)
      .map(({ variant_id }) => variant_id)
    if (dependencies.length) {
      throw new Error(`Review the affected Splash variants before deleting this model: ${dependencies.join(', ')}.`)
    }
    // A managed engine's delete goes to the core's shared store, which stops
    // the model in whichever managed provider holds it and deletes nothing
    // until Docker confirms the stop (design D12a, spec `managed-model-store`).
    // Unloading here first would mark the model stopped even when that stop
    // fails and the delete is refused, so it is left active until the delete
    // succeeds.
    const stopsInCore = provider === 'strata' || isManagedProvider(provider)
    // A loaded model holds its weights open and keeps showing up as active in
    // the model picker, so unload it before the files go away. A failure here
    // is not fatal to the delete itself.
    const { activeModels, setActiveModels } = useAppState.getState()
    if (!stopsInCore && activeModels.includes(modelId)) {
      await serviceHub
        .models()
        .stopModel(modelId, provider)
        .catch((error) => {
          console.error('[deleteLocalModel] stopModel failed:', error)
        })
    }

    report = await serviceHub.models().deleteModel(modelId, provider)

    setActiveModels(useAppState.getState().activeModels.filter((id) => id !== modelId))
  }

  if (provider === 'strata') {
    // A variant id may also be used by another provider.
    const state = useModelProvider.getState()
    if (state.selectedProvider === provider && state.selectedModel?.id === modelId) {
      useModelProvider.setState({ selectedProvider: '', selectedModel: null })
    }
    await serviceHub.providers().getProviders().then((providers) => state.setProviders(providers))
    return report
  }

  useFavoriteModel.getState().removeFavorite(modelId)
  useModelProvider.getState().deleteModel(modelId)

  // Re-list the engines so a model another provider also registered (both
  // llama.cpp providers read one models directory; every managed engine lists
  // the shared store) disappears too.
  const providers = await serviceHub.providers().getProviders()
  useModelProvider.getState().setProviders(
    providers.map((entry) => ({
      ...entry,
      models: entry.models.filter((model) => model.id !== modelId),
    }))
  )
  return report
}
