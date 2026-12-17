/**
 * The controller props for settings
 */
type ControllerProps = {
  value?: string | boolean | number
  placeholder?: string
  type?: string
  options?: Array<{ value: number | string; name: string }>
  input_actions?: string[]
  recommended?: string
}

/**
 * The setting item for a provider
 */
type ProviderSetting = {
  key: string
  title: string
  description: string
  controller_type: 'input' | 'checkbox' | 'dropdown' | 'slider' | string
  controller_props: ControllerProps
}

/**
 * The model object structure
 */
type Model = {
  rtxSparkRecipe?: string
  sparkOverrides?: import('@/lib/rtx-spark-profiles').SparkValues
  id: string
  model?: string
  name?: string
  displayName?: string
  version?: number | string
  description?: string
  format?: string
  contextLength?: number
  strata?: import('@atomic-chat/core/contracts').StrataModelDescriptor
  splash?: import('@atomic-chat/core/contracts').SplashBinding
  splashDisplay?: { name: string; quant?: string; loop?: boolean }
  capabilities?: string[]
  _userConfiguredCapabilities?: boolean
  /**
   * Reasoning knobs the model's chat template understands, detected from that
   * template by the local backend extensions. Absent for remote providers.
   */
  reasoning?: import('@janhq/core').ReasoningControls
  settings?: Record<string, ProviderSetting>
  /** Whether this model is an embedding model (e.g., BERT-based) */
  embedding?: boolean
  /**
   * A decision model (router / classifier GGUF) the llama.cpp extensions
   * found among the user's models: the decision module serves it, chat never.
   */
  decision?: boolean
  // Origin of a model imported from another app's storage, shown as a UI badge.
  source?:
    | 'ollama'
    | 'lmstudio'
    | 'unsloth'
    | 'local'
    | 'huggingface-cache'
    | 'gpt4all'
    | 'jan'
    | 'msty'
    | 'llamacpp-cache'
  // Runtime-computed: weights file (or Ollama symlink target) is gone — a "broken link".
  missing?: boolean
  // On-disk bytes the engine recorded (shards and projector summed); 0 or absent when it did not.
  sizeBytes?: number
  // Resolved absolute weights path; used to dedupe scan candidates vs imported models.
  path?: string
}

/**
 * The provider object structure
 */
type ProviderObject = {
  active: boolean
  provider: string
  /** Added through Custom Endpoint. Its server decides whether it needs a key. */
  custom_endpoint?: boolean
  explore_models_url?: string
  api_key?: string
  base_url?: string
  settings: ProviderSetting[]
  models: Model[]
  persist?: boolean
  custom_header?: ProviderCustomHeader[] | null
  /**
   * Registry-driven flag controlling whether the Settings → Providers Refresh
   * button probes the provider's live `/v1/models` endpoint. Defaults to
   * `true` (or when absent). Set to `false` in the atomic-chat-conf registry
   * for providers whose live listing is noisy/unusable, so only the curated
   * registry model list is shown. (ATO P2)
   */
  supports_model_listing?: boolean
  /**
   * Registry-driven: the request that checks a key on Connect instead of
   * `GET {base_url}/models`, for a provider whose model list answers without
   * a valid key (`lib/provider-key-check.ts`).
   */
  key_check?: ProviderKeyCheck
  /**
   * The image and video models enabled for this provider, kept apart from
   * `models` so chat never sees them. `undefined` until the provider is first
   * set up (the catalog's defaults are seeded then); `[]` models is a user who
   * removed them all. `image_api` / `video_api` name the core adapter for a
   * custom server; a catalog provider leaves them out.
   */
  media?: ProviderMedia
  /** A server that only generates media (Automatic1111 / Forge): no chat models card. */
  media_only?: boolean
  /**
   * Made by remote access through the account: another computer of the
   * account this device is connected to. Its address and key are kept current
   * by the app (`lib/account-remote-providers.ts`), so the user cannot edit or
   * remove it; disconnecting on Account → Remote models removes it.
   */
  account_remote?: { host_id: string }
}

/**
 * A key-check request from the atomic-chat-conf registry: `path` joins onto
 * the provider's base URL, `url` is an absolute HTTPS URL. Exactly one is set.
 */
type ProviderKeyCheck = {
  path?: string
  url?: string
  method?: 'GET'
}

type ProviderMediaModel = {
  id: string
  kind: 'image' | 'video'
  name?: string
}

type ProviderMedia = {
  image_api?: import('@/services/media/types').MediaDialect | null
  video_api?: import('@/services/media/types').MediaDialect | null
  models: ProviderMediaModel[]
  /**
   * `kind:id` of every catalog model the app has put in `models`, so one the user removed is not
   * put back and one conf adds later is. App-side only: registration sends `models`.
   */
  offered?: string[]
}

/**
 * The model provider type
 */
type ModelProvider = ProviderObject

/**
 * Proxy configuration options
 * @description This type defines the structure of the proxy configuration options.
 */
type ProxyOptions = {
  proxyEnabled: boolean
  proxyUrl: string
  proxyUsername: string
  proxyPassword: string
  proxyIgnoreSSL: boolean
  verifyProxySSL: boolean
  verifyProxyHostSSL: boolean
  verifyPeerSSL: boolean
  verifyHostSSL: boolean
  noProxy: string
}

type ProviderCustomHeader = {
  header: string
  value: string
}
