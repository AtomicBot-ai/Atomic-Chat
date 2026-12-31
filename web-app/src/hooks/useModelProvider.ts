import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { localStorageKey } from '@/constants/localStorage'
import { getServiceHub } from '@/hooks/useServiceHub'
import { isEngineExcluded } from '@/lib/platform/engine'
import { modelSettings } from '@/lib/predefined'
import { DEFAULT_CTX_LEN } from '@janhq/core'
import { LOCAL_LLAMACPP_PROVIDER } from '@/lib/utils'
import { turboquantDefaultActive } from '@/lib/turboquantDefaultMigration'
import {
  customEndpointName,
  isCloudProvider,
  isProviderConnected,
} from '@/lib/cloud-providers'
import { findAtomicModel } from '@/lib/atomic-engine-model-id'
import { isEmbeddingOnlyModel } from '@/lib/answerable-model'
import { getModelCapabilities, toolCallSupport } from '@/lib/models'

/**
 * Historical provider id retained for one-time migration logic. The
 * TurboQuant `llamacpp` provider now ships beside `llamacpp-upstream` on every
 * desktop platform, so this id must never be aliased away.
 */
const LEGACY_LLAMACPP_PROVIDER = 'llamacpp'

/**
 * Local engines the app withdrew. Their extension no longer registers them,
 * but `setProviders` keeps every persisted provider it is not sent, so a copy
 * an earlier version saved would stay in the picker and in Settings. Apple's
 * on-device model since 2026-09-30 (ADR
 * 2026-09-30-hide-the-apple-on-device-provider); drop it from here when its
 * extension offers it again.
 */
const WITHDRAWN_PROVIDERS: ReadonlySet<string> = new Set(['foundation-models'])

/**
 * Identity mapping for a local llama.cpp provider id.
 *
 * Historically (ADR 2026-05-22) Windows shipped only `llamacpp-upstream`, so
 * this collapsed the turboquant `'llamacpp'` id → `'llamacpp-upstream'` on
 * Windows. As of the 2026-06-23 side-by-side decision the turboquant provider
 * ships on Windows AND Linux too, making `'llamacpp'` a real, registered
 * provider id on every platform — aliasing it away would make it
 * unselectable. The alias is therefore now a pass-through on all platforms;
 * it is kept as a single seam in case a future platform needs id remapping.
 */
const aliasLocalLlamacppProvider = (providerName: string): string =>
  providerName

export function findProviderModel(models: Model[], id: string, provider?: string): Model | undefined {
  if (provider === 'atomic-engine') return findAtomicModel(models, id)
  const exact = models.find((model) => model.id === id)
  if (exact) return exact
  const matching = models.filter((model) => model.splash?.model_id === id)
  return matching.length === 1 ? matching[0] : undefined
}

function matchesProviderModel(left: Model, right: Model) {
  if (!left.splash || !right.splash) return left.id === right.id && left.splash === right.splash
  const a = left.splash
  const b = right.splash
  return a.model_id === b.model_id && a.variant_id === b.variant_id &&
    a.owner.provider === b.owner.provider && a.owner.model_id === b.owner.model_id &&
    a.owner.variant_id === b.owner.variant_id
}

/**
 * Rebind an existing model selection to the provider's current model object.
 * A cloud provider without credentials/catalogue is no longer selectable even
 * if its last fetched models are still cached on the provider.
 */
const resolveSelectedModel = (
  provider: ModelProvider | undefined,
  selectedModel: Model
): Model | null => {
  if (!provider || provider.active === false) return null
  if (isCloudProvider(provider) && !isProviderConnected(provider)) return null
  const model = selectedModel.splash
    ? provider.models.find((model) => matchesProviderModel(model, selectedModel))
    : findProviderModel(provider.models, selectedModel.id, provider.provider)
  // A selection persisted while project indexing could still pick the
  // embedding model (AC-01) is dropped on the next provider refresh.
  if (!model || isEmbeddingOnlyModel(model)) return null
  return model
}

type ModelProviderState = {
  providers: ModelProvider[]
  selectedProvider: string
  selectedModel: Model | null
  deletedModels: string[]
  getModelBy: (modelId: string) => Model | undefined
  setProviders: (providers: ModelProvider[]) => void
  getProviderByName: (providerName: string) => ModelProvider | undefined
  updateProvider: (providerName: string, data: Partial<ModelProvider>) => void
  selectModelProvider: (
    providerName: string,
    modelName: string
  ) => Model | undefined
  addProvider: (provider: ModelProvider) => void
  deleteProvider: (providerName: string) => void
  deleteModel: (modelId: string) => void
  clearDeletedModel: (modelId: string) => void
}

export const useModelProvider = create<ModelProviderState>()(
  persist(
    (set, get) => ({
      providers: [],
      // Upstream is the fresh-install default on every desktop platform.
      // TurboQuant remains separately selectable and persisted when chosen.
      selectedProvider: LOCAL_LLAMACPP_PROVIDER,
      selectedModel: null,
      deletedModels: [],
      getModelBy: (modelId: string) => {
        const provider = get().providers.find(
          (provider) => provider.provider === get().selectedProvider
        )
        if (!provider) return undefined
        return findProviderModel(provider.models, modelId, provider.provider)
      },
      setProviders: (providers) =>
        set((state) => {
          // The turboquant `llamacpp` provider ships side-by-side with
          // `llamacpp-upstream` on every platform (Windows + Linux added
          // 2026-06-23; macOS already shipped both), so it is no longer
          // filtered out of the merge here. `llamacpp-upstream` stays the
          // default selection; the user picks turboquant explicitly in
          // Settings → Model Providers.
          const incoming = providers.filter((p) => !isEngineExcluded(p.provider))
          const existingProviders = state.providers
            // Filter out legacy cortex `llama.cpp` provider for migration
            // Can remove after a couple of releases
            .filter((e) => e.provider !== 'llama.cpp')
            .filter(
              (e) =>
                !WITHDRAWN_PROVIDERS.has(e.provider) && !isEngineExcluded(e.provider)
            )
            .map((provider) => {
              return {
                ...provider,
                models: provider.models.filter(
                  (e) =>
                    ('id' in e || 'model' in e) &&
                    typeof (e.id ?? e.model) === 'string'
                ),
              }
            })

          let legacyModels: Model[] | undefined = []
          /// Cortex Migration
          if (
            localStorage.getItem('cortex_model_settings_migrated') !== 'true'
          ) {
            legacyModels = state.providers.find(
              (e) => e.provider === 'llama.cpp'
            )?.models
            localStorage.setItem('cortex_model_settings_migrated', 'true')
          }
          // Ensure deletedModels is always an array
          const currentDeletedModels = Array.isArray(state.deletedModels)
            ? state.deletedModels
            : []

          const updatedProviders = incoming.map((provider) => {
            const existingProvider = existingProviders.find(
              (x) => x.provider === provider.provider
            )
            const models = (existingProvider?.models || []).filter(
              (e) =>
                ('id' in e || 'model' in e) &&
                typeof (e.id ?? e.model) === 'string'
            )
            const mergedModels = [
              ...(provider?.models ?? []).filter(
                (e) =>
                  ('id' in e || 'model' in e) &&
                  typeof (e.id ?? e.model) === 'string' &&
                  !models.some((m) => m.id === e.id) &&
                  !currentDeletedModels.includes(e.id)
              ),
              ...models,
            ]
            const updatedModels = provider.models?.map((model) => {
              const persistedModels =
                legacyModels && legacyModels.length > 0 ? legacyModels : models
              const persistedModel =
                persistedModels.find((saved) => matchesProviderModel(saved, model)) ??
                (!model.splash ? persistedModels.find(
                  (m) =>
                    m.id
                      .split(':')
                      .slice(0, 2)
                      .join(getServiceHub().path().sep()) === model.id
                ) : undefined)
              const settings = persistedModel?.settings || model.settings
              const existingModel = models.find((saved) => matchesProviderModel(saved, model))
              const mergedCapabilities = [
                ...(model.capabilities || []),
                ...(provider.provider === 'strata' ||
                provider.provider === 'atomic-engine' ||
                provider.provider === 'splash'
                  ? []
                  : (existingModel?.capabilities || []).filter(
                      (cap) => !(model.capabilities || []).includes(cap)
                    )),
              ]
              return {
                ...model,
                settings: settings,
                ...(model.rtxSparkRecipe &&
                model.rtxSparkRecipe === persistedModel?.rtxSparkRecipe
                  ? { sparkOverrides: persistedModel.sparkOverrides }
                  : {}),
                capabilities:
                  mergedCapabilities.length > 0
                    ? mergedCapabilities
                    : undefined,
                displayName: existingModel?.displayName || model.displayName,
              }
            })

            return {
              ...provider,
              models: provider.persist ? updatedModels : mergedModels,
              settings: provider.settings.map((setting) => {
                const existingSetting = provider.persist
                  ? undefined
                  : existingProvider?.settings?.find(
                      (x) => x.key === setting.key
                    )
                return {
                  ...setting,
                  controller_props: {
                    ...setting.controller_props,
                    ...(existingSetting?.controller_props || {}),
                  },
                }
              }),
              api_key: existingProvider?.api_key || provider.api_key,
              base_url: existingProvider?.base_url || provider.base_url,
              // The user's media models outlive every registry refresh, like `models` and the key.
              ...(existingProvider?.media !== undefined
                ? { media: existingProvider.media }
                : provider.media !== undefined
                  ? { media: provider.media }
                  : {}),
              // First registration: TurboQuant defaults to disabled on fresh
              // installs (re-enableable via the Settings toggle); everything
              // else — and every already-persisted provider — keeps its value.
              active: existingProvider
                ? existingProvider.active
                : provider.provider === LEGACY_LLAMACPP_PROVIDER
                  ? turboquantDefaultActive()
                  : true,
            }
          })
          const nextProviders = [
            ...updatedProviders,
            ...existingProviders.filter(
              (e) => !updatedProviders.some((p) => p.provider === e.provider)
            ),
          ]

          const nextSelectedProvider = nextProviders.find(
            (provider) => provider.provider === state.selectedProvider
          )
          const nextSelectedModel = state.selectedModel?.id
            ? resolveSelectedModel(nextSelectedProvider, state.selectedModel)
            : null

          return {
            providers: nextProviders,
            // Keep the provider-only startup/migration state intact. Once a
            // real selection existed, however, provider and model are one
            // atomic selection and must be cleared together when invalidated.
            selectedProvider:
              isEngineExcluded(state.selectedProvider) ||
              (state.selectedModel && !nextSelectedModel)
                ? ''
                : state.selectedProvider,
            selectedModel: nextSelectedModel,
          }
        }),
      updateProvider: (providerName, data) => {
        set((state) => {
          let nextSelectedProvider = state.selectedProvider
          let nextSelectedModel = state.selectedModel

          const nextProviders = state.providers.map((provider) => {
            if (provider.provider !== providerName) {
              return provider
            }

            const updatedProvider = {
              ...provider,
              ...data,
            }

            if (
              state.selectedProvider === providerName &&
              state.selectedModel?.id
            ) {
              nextSelectedModel = resolveSelectedModel(
                updatedProvider,
                state.selectedModel
              )
              if (!nextSelectedModel) nextSelectedProvider = ''
            }

            return updatedProvider
          })

          return {
            providers: nextProviders,
            selectedProvider: nextSelectedProvider,
            selectedModel: nextSelectedModel,
          }
        })
      },
      getProviderByName: (providerName: string) => {
        // Windows-only alias: any legacy `'llamacpp'` lookup transparently
        // resolves to `'llamacpp-upstream'`. Covers leftover references in
        // thread history, lastUsedModel, route params, etc. that escaped
        // the one-time migration.
        const resolvedName = aliasLocalLlamacppProvider(providerName)
        const provider = get().providers.find(
          (provider) => provider.provider === resolvedName
        )

        return provider
      },
      selectModelProvider: (providerName: string, modelName: string) => {
        const resolvedName = aliasLocalLlamacppProvider(providerName)
        // Find the model object
        const provider = get().providers.find(
          (provider) => provider.provider === resolvedName
        )

        let modelObject: Model | undefined = undefined

        if (provider && provider.models) {
          modelObject = findProviderModel(provider.models, modelName, provider.provider)
        }

        // An embedding model cannot chat (AC-01: project indexing loads one,
        // and the composer then sent to it). Whatever path asks for it, the
        // composer keeps the model it has, or stays empty.
        if (isEmbeddingOnlyModel(modelObject ?? { id: modelName })) {
          return undefined
        }

        // Persist the *resolved* provider id so subsequent reads (e.g.
        // `selectedProvider` rendering, model lookups) see the canonical
        // local llama.cpp provider for this OS, not the legacy alias.
        set({
          selectedProvider: modelObject ? resolvedName : '',
          selectedModel: modelObject || null,
        })

        return modelObject
      },
      deleteModel: (modelId: string) => {
        set((state) => {
          // Ensure deletedModels is always an array
          const currentDeletedModels = Array.isArray(state.deletedModels)
            ? state.deletedModels
            : []

          return {
            providers: state.providers.map((provider) => {
              const models = provider.models.filter(
                (model) => model.id !== modelId
              )
              return {
                ...provider,
                models,
              }
            }),
            deletedModels: [...currentDeletedModels, modelId],
            ...(state.selectedModel?.id === modelId
              ? { selectedProvider: '', selectedModel: null }
              : {}),
          }
        })
      },
      // Re-downloading a model has to lift its tombstone, or `setProviders`
      // keeps filtering the fresh id out of every engine listing and the model
      // stays invisible until the store is wiped.
      clearDeletedModel: (modelId: string) => {
        set((state) => ({
          deletedModels: (Array.isArray(state.deletedModels)
            ? state.deletedModels
            : []
          ).filter((id) => id !== modelId),
        }))
      },
      addProvider: (provider: ModelProvider) => {
        if (isEngineExcluded(provider.provider)) return
        set((state) => ({
          providers: [...state.providers, provider],
        }))
      },
      deleteProvider: (providerName: string) => {
        set((state) => {
          const clearsSelection = state.selectedProvider === providerName
          return {
            providers: state.providers.filter(
              (provider) => provider.provider !== providerName
            ),
            ...(clearsSelection
              ? { selectedProvider: '', selectedModel: null }
              : {}),
          }
        })
      },
    }),
    {
      name: localStorageKey.modelProvider,
      storage: createJSONStorage(() => localStorage),
      merge: (saved, current) => {
        const state = { ...current, ...(saved as Partial<ModelProviderState>) }
        // The build can change between launches. Wait for the extension's
        // current list before offering tools for an atomic-engine model.
        const withoutSavedTools = (model: Model) => ({
          ...model,
          capabilities: model.capabilities?.filter((cap) => cap !== 'tools'),
        })
        state.providers = state.providers.filter(
          (p) => !isEngineExcluded(p.provider)
        ).map((p) => p.provider === 'atomic-engine'
          ? { ...p, models: p.models.map(withoutSavedTools) }
          : p
        )
        if (state.selectedProvider === 'atomic-engine' && state.selectedModel)
          state.selectedModel = withoutSavedTools(state.selectedModel)
        if (isEngineExcluded(state.selectedProvider)) {
          state.selectedProvider = ''
          state.selectedModel = null
        }
        return state
      },
      migrate: (persistedState: unknown, version: number) => {
        const state = persistedState as ModelProviderState & {
          providers: Array<
            ModelProvider & {
              models: Array<
                Model & {
                  settings?: Record<string, unknown> & {
                    chatTemplate?: string
                    chat_template?: string
                  }
                }
              >
            }
          >
        }

        if (version <= 1 && state?.providers) {
          state.providers.forEach((provider) => {
            // Update cont_batching description for llamacpp provider
            if (provider.provider === 'llamacpp' && provider.settings) {
              const contBatchingSetting = provider.settings.find(
                (s) => s.key === 'cont_batching'
              )
              if (contBatchingSetting) {
                contBatchingSetting.description =
                  'Enable continuous batching (a.k.a dynamic batching) for concurrent requests.'
              }
            }

            // Migrate model settings
            if (provider.models && provider.provider === 'llamacpp') {
              provider.models.forEach((model) => {
                if (!model.settings) model.settings = {}

                // Migrate chatTemplate key to chat_template
                if (model.settings.chatTemplate) {
                  model.settings.chat_template = model.settings.chatTemplate
                  delete model.settings.chatTemplate
                }

                // Add missing settings with defaults
                if (!model.settings.chat_template) {
                  model.settings.chat_template = {
                    ...modelSettings.chatTemplate,
                    controller_props: {
                      ...modelSettings.chatTemplate.controller_props,
                    },
                  }
                }

                if (!model.settings.override_tensor_buffer_t) {
                  model.settings.override_tensor_buffer_t = {
                    ...modelSettings.override_tensor_buffer_t,
                    controller_props: {
                      ...modelSettings.override_tensor_buffer_t
                        .controller_props,
                    },
                  }
                }

                if (!model.settings.no_kv_offload) {
                  model.settings.no_kv_offload = {
                    ...modelSettings.no_kv_offload,
                    controller_props: {
                      ...modelSettings.no_kv_offload.controller_props,
                    },
                  }
                }
              })
            }
          })
        }

        if (version <= 2 && state?.providers) {
          state.providers.forEach((provider) => {
            // Update cont_batching description for llamacpp provider
            if (provider.provider === 'llamacpp' && provider.settings) {
              const contBatchingSetting = provider.settings.find(
                (s) => s.key === 'cont_batching'
              )
              if (contBatchingSetting) {
                contBatchingSetting.description =
                  'Enable continuous batching (a.k.a dynamic batching) for concurrent requests.'
              }
            }

            // Migrate model settings
            if (provider.models && provider.provider === 'llamacpp') {
              provider.models.forEach((model) => {
                if (!model.settings) model.settings = {}

                if (!model.settings.batch_size) {
                  model.settings.batch_size = {
                    ...modelSettings.batch_size,
                    controller_props: {
                      ...modelSettings.batch_size.controller_props,
                    },
                  }
                }
              })
            }
          })
        }

        if (version <= 3 && state?.providers) {
          state.providers.forEach((provider) => {
            // Migrate Anthropic provider base URL and add custom headers
            if (provider.provider === 'anthropic') {
              if (provider.base_url === 'https://api.anthropic.com') {
                provider.base_url = 'https://api.anthropic.com/v1'
              }

              // Update base-url in settings
              if (provider.settings) {
                const baseUrlSetting = provider.settings.find(
                  (s) => s.key === 'base-url'
                )
                if (
                  baseUrlSetting?.controller_props?.value ===
                  'https://api.anthropic.com'
                ) {
                  baseUrlSetting.controller_props.value =
                    'https://api.anthropic.com/v1'
                }
                if (
                  baseUrlSetting?.controller_props?.placeholder ===
                  'https://api.anthropic.com'
                ) {
                  baseUrlSetting.controller_props.placeholder =
                    'https://api.anthropic.com/v1'
                }
              }

              if (!provider.custom_header) {
                provider.custom_header = [
                  {
                    header: 'anthropic-version',
                    value: '2023-06-01',
                  },
                  {
                    header: 'anthropic-dangerous-direct-browser-access',
                    value: 'true',
                  },
                ]
              }
            }

            if (provider.provider === 'cohere') {
              if (
                provider.base_url === 'https://api.cohere.ai/compatibility/v1'
              ) {
                provider.base_url = 'https://api.cohere.ai/v1'
              }

              // Update base-url in settings
              if (provider.settings) {
                const baseUrlSetting = provider.settings.find(
                  (s) => s.key === 'base-url'
                )
                if (
                  baseUrlSetting?.controller_props?.value ===
                  'https://api.cohere.ai/compatibility/v1'
                ) {
                  baseUrlSetting.controller_props.value =
                    'https://api.cohere.ai/v1'
                }
                if (
                  baseUrlSetting?.controller_props?.placeholder ===
                  'https://api.cohere.ai/compatibility/v1'
                ) {
                  baseUrlSetting.controller_props.placeholder =
                    'https://api.cohere.ai/v1'
                }
              }
            }
          })
        }

        if (version <= 4 && state?.providers) {
          state.providers.forEach((provider) => {
            // Migrate model settings
            if (provider.models && provider.provider === 'llamacpp') {
              provider.models.forEach((model) => {
                if (!model.settings) model.settings = {}

                if (!model.settings.cpu_moe) {
                  model.settings.cpu_moe = {
                    ...modelSettings.cpu_moe,
                    controller_props: {
                      ...modelSettings.cpu_moe.controller_props,
                    },
                  }
                }

                if (!model.settings.n_cpu_moe) {
                  model.settings.n_cpu_moe = {
                    ...modelSettings.n_cpu_moe,
                    controller_props: {
                      ...modelSettings.n_cpu_moe.controller_props,
                    },
                  }
                }
              })
            }
          })
        }
        if (version <= 5 && state?.providers) {
          state.providers.forEach((provider) => {
            // Migrate flash_attn setting to dropdown for llamacpp provider
            if (provider.provider === 'llamacpp' && provider.settings) {
              const flashAttentionSetting = provider.settings.find(
                (s) => s.key === 'flash_attn'
              )
              if (flashAttentionSetting) {
                flashAttentionSetting.controller_type = 'dropdown'
                flashAttentionSetting.controller_props = {
                  ...flashAttentionSetting.controller_props,
                  options: [
                    { name: 'Auto', value: 'auto' },
                    { name: 'On', value: 'on' },
                    { name: 'Off', value: 'off' },
                  ],
                  value: 'auto',
                }
              }
            }
          })
        }
        if (version <= 7 && state?.providers) {
          // Remove 'proactive' capability from all models as it's now managed in MCP settings
          state.providers.forEach((provider) => {
            if (provider.models) {
              provider.models.forEach((model) => {
                if (model.capabilities) {
                  model.capabilities = model.capabilities.filter(
                    (cap) => cap !== 'proactive'
                  )
                }
              })
            }
          })
        }
        if (version <= 8 && state?.providers) {
          state.providers.forEach((provider) => {
            // Migrate Mistral provider base URL to add /v1
            if (provider.provider === 'mistral') {
              if (provider.base_url === 'https://api.mistral.ai') {
                provider.base_url = 'https://api.mistral.ai/v1'
              }

              // Update base-url in settings
              if (provider.settings) {
                const baseUrlSetting = provider.settings.find(
                  (s) => s.key === 'base-url'
                )
                if (
                  baseUrlSetting?.controller_props?.value ===
                  'https://api.mistral.ai'
                ) {
                  baseUrlSetting.controller_props.value =
                    'https://api.mistral.ai/v1'
                }
                if (
                  baseUrlSetting?.controller_props?.placeholder ===
                  'https://api.mistral.ai'
                ) {
                  baseUrlSetting.controller_props.placeholder =
                    'https://api.mistral.ai/v1'
                }
              }
            }
          })
        }

        if (version <= 9 && state?.providers) {
          state.providers = state.providers.filter(
            (provider) => provider.provider !== 'cohere'
          )
        }

        if (version <= 10 && state?.providers) {
          state.providers.forEach((provider) => {
            if (provider.models && provider.provider === 'llamacpp') {
              provider.models.forEach((model) => {
                if (!model.settings) model.settings = {}

                if (!model.settings.auto_increase_ctx_len) {
                  model.settings.auto_increase_ctx_len = {
                    ...modelSettings.auto_increase_ctx_len,
                    controller_props: {
                      ...modelSettings.auto_increase_ctx_len.controller_props,
                    },
                  }
                }
              })
            }
          })
        }
        if (version <= 11 && state?.providers) {
          state.providers.forEach((provider) => {
            if (
              provider.models &&
              (provider.provider === 'llamacpp' || provider.provider === 'mlx')
            ) {
              provider.models.forEach((model) => {
                if (model.settings?.ctx_len?.controller_props) {
                  const current = model.settings.ctx_len.controller_props.value
                  if (current === 8192 || current === '8192') {
                    model.settings.ctx_len.controller_props.value =
                      DEFAULT_CTX_LEN
                  }
                  if (
                    model.settings.ctx_len.controller_props.placeholder ===
                    '8192'
                  ) {
                    model.settings.ctx_len.controller_props.placeholder =
                      String(DEFAULT_CTX_LEN)
                  }
                }
              })
            }
          })
        }

        // v13 — Windows-only: the upstream-only consolidation
        // (ADR 2026-05-22) removed the turboquant `llamacpp` provider
        // from the Windows build. Existing installs upgrading into this
        // version still have a `llamacpp` ModelProvider object in
        // zustand-persisted state — drop it, and redirect any active
        // selection to `'llamacpp-upstream'` so the model picker / Settings
        // → Providers page render cleanly on first launch after the
        // update. Models on disk (under `<data>/llamacpp/models/`) are
        // shared between both providers via `MODELS_PROVIDER_ROOT =
        // 'llamacpp'` in the upstream extension, so no model-level data
        // migration is necessary.
        if (version <= 12 && state?.providers && IS_WINDOWS) {
          state.providers = state.providers.filter(
            (provider) => provider.provider !== LEGACY_LLAMACPP_PROVIDER
          )
          if (state.selectedProvider === LEGACY_LLAMACPP_PROVIDER) {
            state.selectedProvider = LOCAL_LLAMACPP_PROVIDER
            // INTENTIONALLY do NOT null `selectedModel` here. The on-disk
            // GGUFs are shared between providers (both extensions point at
            // `<data>/llamacpp/models/`), so the upstream extension will
            // re-register the same model id at `setProviders` time. The
            // re-resolve block at the bottom of `setProviders`
            // (`nextSelectedModel = nextSelectedProvider?.models.find(...)`)
            // then rebinds `selectedModel` to the upstream provider's copy
            // of the same model on first paint — without that, the user
            // would have to manually re-pick the active model in the
            // dropdown after every update, even though the same model is
            // still on disk.
          }
        }

        // v14 — macOS: ATO-116 made `llamacpp-upstream` the default local
        // engine, but the v13 redirect above is IS_WINDOWS-gated, so macOS
        // users carrying a pre-ATO-116 `selectedProvider: 'llamacpp'` (the
        // turboquant fork, which crashes on new archs like gemma4uv /
        // lfm2moe) were never moved off it — auto-start and the model-bar
        // default kept loading GGUFs on turboquant (ATO-136). Redirect ONLY
        // the global default selection to the upstream provider. We
        // deliberately:
        //   - do NOT remove the turboquant `llamacpp` provider (still shipped
        //     on macOS as an explicit manual choice), and
        //   - do NOT touch per-thread bindings (left to their own history),
        // so this reverses only the *default* clause of the IS_WINDOWS gate.
        // The on-disk GGUF tree is shared (MODELS_PROVIDER_ROOT='llamacpp'),
        // so `setProviders` re-resolves `selectedModel` against the upstream
        // provider's copy of the same model (see the v13 note above).
        if (
          version <= 13 &&
          IS_MACOS &&
          state?.selectedProvider === LEGACY_LLAMACPP_PROVIDER
        ) {
          state.selectedProvider = LOCAL_LLAMACPP_PROVIDER
        }

        // v15 — cloud providers first registered by a build that defaulted
        // them to `active: false` stayed off forever: `setProviders` keeps
        // whatever was persisted, so connecting one on the Cloud page left it
        // out of the model picker *and* out of `syncRemoteProviders` (which
        // registers the proxy route). The result was a provider the Cloud page
        // calls connected and nothing else can use, with no UI saying why.
        //
        // Only providers the user actually connected are re-enabled — an
        // untouched one keeps its flag, so nothing the user deliberately
        // switched off before ever setting it up is resurrected. This runs
        // once per install, so the Settings toggle still has the last word
        // afterwards.
        if (version <= 14 && state?.providers) {
          state.providers.forEach((provider) => {
            if (
              !provider.active &&
              isCloudProvider(provider) &&
              isProviderConnected(provider)
            ) {
              provider.active = true
            }
          })
        }

        // v16 — MiniMax M3 and M3.1-Flash were missing from the hard-coded
        // capability table, so Refresh, Add Model and the loopback auto-load
        // saved them with `completion` only: no tools, no image input, no
        // agent vision. A saved entry is never overwritten by the registry, so
        // re-derive these two from the table once. Like v15 this runs once per
        // install, so the Edit Model toggles keep the last word afterwards
        // (#366).
        if (version <= 15 && state?.providers) {
          const MINIMAX_COMPLETION_ONLY_IDS = new Set([
            'MiniMax-M3',
            'MiniMax-M3.1-Flash',
          ])
          const backfill = (model: Model | null | undefined) => {
            if (!model || !MINIMAX_COMPLETION_ONLY_IDS.has(model.id)) return
            const current = model.capabilities ?? []
            if (current.some((capability) => capability !== 'completion'))
              return
            model.capabilities = getModelCapabilities('minimax', model.id)
          }
          state.providers
            .filter((provider) => provider.provider === 'minimax')
            .forEach((provider) => provider.models?.forEach(backfill))
          if (state.selectedProvider === 'minimax') {
            backfill(state.selectedModel)
          }
        }

        // Older user-added endpoints copied the OpenAI form, including its
        // URL placeholder. Recognize that persisted form even on an offline LAN.
        if (version <= 17 && state?.providers) {
          for (const provider of state.providers) {
            if (
              provider.provider !== 'openai' &&
              !provider.persist &&
              !provider.account_remote &&
              provider.base_url &&
              provider.settings?.some(
                (setting) =>
                  setting.key === 'base-url' &&
                  setting.controller_props?.placeholder ===
                    'https://api.openai.com/v1'
              )
            ) {
              provider.custom_endpoint = true
              const previous = provider.provider
              const base = customEndpointName(previous)
              if (base !== previous && previous === previous.toLowerCase()) {
                let name = base
                for (
                  let index = 2;
                  state.providers.some(
                    (p) => p.provider.toLowerCase() === name.toLowerCase()
                  );
                  index++
                ) {
                  name = `${base} ${index}`
                }
                provider.provider = name
                if (
                  state.selectedProvider === previous &&
                  provider.models?.some(
                    (model) => model.id === state.selectedModel?.id
                  )
                ) {
                  state.selectedProvider = name
                }
              }
            }
          }
        }

        // v17 — /models, Add Model and account sync all copied the ID to
        // `model` and saved just completion when the provider rule was missed.
        // Catalog entries and capabilities explicitly edited by the user win.
        if (version <= 17 && state?.providers) {
          for (const provider of state.providers) {
            if (
              !isCloudProvider(provider) ||
              toolCallSupport(provider.provider) !== true
            )
              continue
            for (const model of provider.models ?? []) {
              if (
                model.model === model.id &&
                !model._userConfiguredCapabilities &&
                model.capabilities?.length === 1 &&
                model.capabilities[0] === 'completion'
              ) {
                model.capabilities = ['completion', 'tools']
                if (
                  state.selectedProvider === provider.provider &&
                  state.selectedModel?.id === model.id
                ) {
                  state.selectedModel.capabilities = model.capabilities
                }
              }
            }
          }
        }

        return state
      },
      version: 18,
    }
  )
)
