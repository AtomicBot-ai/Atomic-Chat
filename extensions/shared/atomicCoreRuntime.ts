/**
 * An extension's client of `atomic-chat-core`, for any local provider (PLAN.md §4, stages 3b–6).
 *
 * The core owns every local runtime on desktop: loading a model, unloading it and asking where it
 * is served all happen in another process. This module is everything an extension needs to talk to it
 * — and nothing else: the extension keeps its model catalogue and settings UI.
 *
 * It lives outside the extension packages and imports nothing: every extension has its own
 * `node_modules`, so the caller hands over its own `invoke` and each bundle carries one copy.
 *
 * Two rules it exists to enforce.
 *
 * *Never cache a session.* An extension's session cache was written when the extension owned the
 * process and knew exactly when it died. It no longer does: a core can reload a model with a larger
 * context, or be restarted by someone else entirely, and either way the port changes without the
 * extension being asked. So every lookup goes to the core.
 *
 * *Never reach for the control token.* The webview cannot see it; the `atomic_core_call` command in
 * Rust attaches it. That is also why this is a request builder rather than an HTTP client — there is
 * no URL here to get wrong.
 */

export type CoreProvider =
  | 'llamacpp-upstream'
  | 'llamacpp'
  | 'atomic-prism'
  | 'mlx'
  | 'foundation-models'
  | 'tensorrt-llm'
  | 'vllm'
  | 'sglang'
  | 'foundry-local'
  | 'litert-lm'
  | 'geniex'
  | 'fastflowlm'
  | 'atomic-engine'
  | 'strata'
  | 'splash'

export type Invoke = <T>(
  command: string,
  args?: Record<string, unknown>
) => Promise<T>

/** The error shape the core returns, surfaced by the Rust command unchanged. */
export interface CoreError {
  code: string
  message: string
  details?: string
}

/**
 * How a session's backend runs (control protocol 2). Absent means `native`: every session a core
 * reported before managed runtimes existed is one.
 */
export type CoreSessionExecution = 'native' | 'container'

export interface CoreSessionInfo {
  /**
   * The backend's host process id, or `null` when it has none: a `tensorrt-llm` session runs in a
   * container, and the core never reports a pid it could not stand behind. Never kill by it.
   */
  pid: number | null
  port: number
  model_id: string
  model_path: string
  is_embedding: boolean
  api_key: string
  mmproj_path?: string | null
  runtime_device?: unknown
  execution?: CoreSessionExecution
  /** New on every load of the same model; a stale one addresses a session already replaced. */
  generation?: string
}

/**
 * The stages a container-backed load reports on `atomic-core://session:load-progress` (design D8).
 * A native load has none.
 */
export type CoreSessionLoadStage =
  | 'stopping-previous'
  | 'starting-container'
  | 'initializing-engine'
  | 'ready'

/** Payload of `atomic-core://session:load-progress`. */
export interface CoreSessionLoadProgress {
  provider: string
  model_id: string
  generation: string
  stage: CoreSessionLoadStage
  elapsed_ms: number
  /** Present when the saved card was gone and the load runs on another one. */
  gpu_substituted?: { requested_gpu_id: string; gpu_id: string }
}

export interface CoreSessionSummary extends CoreSessionInfo {
  provider?: string
}

export interface CoreUnloadResult {
  success: boolean
  error?: string
}

export interface CoreStatus {
  running?: boolean
  attached?: { instance_id?: string; generation?: number } | null
}

export interface CoreSettingsSnapshot {
  provider: string
  revision: number
  values: Record<string, unknown>
  migration?: { acknowledged_revision?: number | null } | null
}

export interface CoreLoadOptions {
  /** Per-model overrides, the same object the legacy `load()` takes. */
  settings?: Record<string, unknown>
  /** Only for downloads during this load. Never part of the provider settings. */
  proxy?: CoreProxyConfig | null
  isEmbedding?: boolean
  bypassAutoUnload?: boolean
}

export type CoreCtxIncrease =
  | { ok: true; new_ctx_len: number }
  | {
      ok: false
      reason: string
      current_ctx_len?: number
      max_ctx_len?: number
    }

export interface CoreSettingsImport {
  status: 'imported' | 'unchanged' | 'merged' | 'conflict'
  applied: string[]
  conflicts: Array<{
    key: string
    base: unknown
    core: unknown
    legacy: unknown
  }>
  revision: number
}

export interface CoreBackendPack {
  version: string
  backend: string
  path: string
  active: boolean
}

export interface CoreProxyConfig {
  url: string
  username?: string
  password?: string
  no_proxy?: string[]
  ignore_ssl?: boolean
  verify_proxy_ssl?: boolean
  verify_proxy_host_ssl?: boolean
  verify_peer_ssl?: boolean
  verify_host_ssl?: boolean
}

/**
 * Read the same persisted policy as the engine installer for each load.
 * Undefined means direct access. False means skip the optional download because
 * the policy could not be read safely. Storage and URL errors can contain secrets.
 */
export function loadDownloadProxy(): CoreProxyConfig | undefined | false {
  try {
    const raw = localStorage.getItem('setting-proxy-config')
    if (raw === null) return undefined
    const state = JSON.parse(raw)?.state
    if (state?.proxyEnabled === false) return undefined
    if (state?.proxyEnabled !== true) return false
    const endpoint = new URL(state.proxyUrl)
    if (
      !endpoint.host ||
      !['http:', 'https:', 'socks4:', 'socks5:'].includes(endpoint.protocol)
    )
      return false
    const noProxy = (state.noProxy ?? '')
      .split(',')
      .map((entry: string) => entry.trim())
      .filter(Boolean)
    const auth = state.proxyUsername && state.proxyPassword
    const username = auth
      ? state.proxyUsername
      : decodeURIComponent(endpoint.username)
    const password = auth
      ? state.proxyPassword
      : decodeURIComponent(endpoint.password)
    return {
      url: `${endpoint.protocol}//${endpoint.host}`,
      ...(username || password ? { username, password } : {}),
      ...(noProxy.length ? { no_proxy: noProxy } : {}),
      ignore_ssl: state.proxyIgnoreSSL === true,
    }
  } catch {
    return false
  }
}

export interface CoreOptimalState<T> {
  revision: number
  optimal: T | null
}

/** `GET /hardware/info`: the machine as the core measured it (ADR 2026-09-27). */
export interface CoreHardwareInfo<TSystemInfo = unknown> {
  info: TSystemInfo
  source: 'probe' | 'override'
  probed_at: number
  warnings: string[]
}

export interface CoreBackendVersion {
  version: string
  backend: string
  order?: number
}

export interface CoreBackendCatalogRelease {
  tag: string
  title?: string
  highlights?: string[]
  min_app_version?: string
  variants: Array<{ id: string; asset?: string; size?: number }>
}

/**
 * `POST /backends/:provider/catalog`: what fits this machine. `available` is the hardware-gated,
 * merged and sorted list the extension used to compute itself; `latest_by_type` is the newest
 * `version/backend` per normalized backend type; `releases` is the fork's parsed release index.
 */
export interface CoreBackendCatalog {
  provider: string
  os_type: string
  arch_suffix: 'x64' | 'arm64'
  hardware_source: string
  features: Record<string, boolean>
  supported_backends: string[]
  remote: CoreBackendVersion[]
  installed: CoreBackendVersion[]
  available: CoreBackendVersion[]
  recommended: string | null
  recommended_installed: string | null
  latest_by_type: Record<string, string>
  static_variants: string[]
  source: string
  releases?: CoreBackendCatalogRelease[]
}

export interface CoreBackendCatalogRequest {
  force?: boolean
  app_version?: string | null
  current_backend?: string
  proxy?: CoreProxyConfig | null
}

export type CoreRecommendationOutcome =
  | 'mac'
  | 'detection_failed'
  | 'cpu_optimal'
  | 'already_optimal'
  | 'no_catalog_entry'
  | 'recommend'

/** `POST /backends/:provider/recommendation`. The core has already stored `optimal` at `revision`. */
export interface CoreBackendRecommendation<TRecord = unknown, TPayload = unknown> {
  provider: string
  mode: 'refresh' | 'recheck'
  outcome: CoreRecommendationOutcome
  detection: { kind: 'gpu'; backend: string } | { kind: 'cpu-optimal' } | { kind: 'detection-failed' } | null
  record: TRecord | null
  revision: number
  optimal: TRecord | null
  recommendation: TPayload | null
  elapsed_ms: number
}

export interface CoreBackendRecommendationRequest {
  mode: 'refresh' | 'recheck'
  current_backend?: string
  app_version?: string | null
  proxy?: CoreProxyConfig | null
  force?: boolean
  assume_no_gpu?: boolean
}

/** `POST /backends/:provider/updates`. `offer` is the target when it is newer and the same family. */
export interface CoreBackendUpdateCheck {
  provider: string
  current: string
  current_kind: 'concrete' | 'sentinel' | 'missing'
  update_needed: boolean
  new_version: string
  target_backend: string | null
  same_family: boolean
  offer: string | null
}

export interface CoreBackendUpdateCheckRequest {
  current?: string
  force?: boolean
  app_version?: string | null
  proxy?: CoreProxyConfig | null
}

/**
 * An engine build the core installs itself (`/engine-builds/:engine`, core 0.12.0): MLX's
 * `mlx-server`, bundled with the installer or downloaded by the core, the Foundry Local runtime
 * (change `add-foundry-local`), the LiteRT-LM library (change `add-litert-lm-runtime`) and the
 * Qualcomm GenieX SDK (change `add-geniex-runtime`). snake_case on the wire.
 */
export type CoreEngineBuildId =
  | 'sd-cpp'
  | 'mlx'
  | 'foundry-local'
  | 'litert-lm'
  | 'geniex'
  | 'atomic-engine'
  | 'strata'
  | 'splash'

export interface CoreEngineBuildRef {
  tag: string
  backend_id: string
  origin: 'downloaded' | 'bundled'
}

export interface CoreInstalledEngineBuild extends CoreEngineBuildRef {
  installed_at_ms: number | null
  published_at?: string | null
  removable: boolean
  in_use: boolean
  active: boolean
}

export interface CoreEngineBuildCatalog {
  engine: CoreEngineBuildId
  manifest: {
    tag: string
    published_at?: string
    source: 'remote' | 'cache'
    fetched_at: number
    error: string | null
  } | null
  manifest_error: string | null
  host_backend_id: string | null
  host_reason: string | null
  installed: CoreInstalledEngineBuild[]
  active: CoreInstalledEngineBuild | null
}

export interface CoreEngineBuildUpdateCheck {
  /** `true` only for a build strictly newer than the active one. */
  update_needed: boolean
  current: CoreEngineBuildRef | null
  target: {
    tag: string
    backend_id: string
    published_at?: string
    download_bytes: number
  } | null
}

export interface CoreEngineBuildInstallResult {
  installed: boolean
  reason?: 'already-installed' | 'active-is-newer'
  build: CoreEngineBuildRef
  retired: CoreEngineBuildRef[]
  kept_in_use: CoreEngineBuildRef[]
}

/** `POST /engines/:engine/update` for a llama.cpp provider (openspec change `unify-engine-lifecycle`). */
export interface CoreEngineUpdateRequest {
  task_id: string
  /** The build to move to; without `version`, the newest of `variant` in the catalog. */
  target?: { version?: string; variant: string }
  force?: boolean
  proxy?: CoreProxyConfig | null
  app_version?: string | null
}

export interface CoreEngineUpdateResult {
  updated: boolean
  reason?: 'already-active' | 'no-update'
  /** The build the next load runs from. */
  active: { version: string; variant: string } | null
  retired: { version: string; variant: string }[]
  kept_in_use: { version: string; variant: string }[]
}

export interface CoreModelCapabilities {
  rtxSparkRecipe?: string
  tools?: boolean
  modelId: string
  maxCtxTrain?: number
  mmprojExists: boolean
  isEmbedding: boolean
  vision: boolean
  audio: boolean
  gemmaMtp: boolean
  dflash: boolean
  dflashDrafts: string[]
}

export interface CoreSettingsStatus {
  revision: number
  scopes: Record<
    string,
    {
      migrated: boolean
      acknowledged_revision: number | null
      in_sync: boolean
    }
  >
}

export function isCoreError(value: unknown): value is CoreError {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as CoreError).code === 'string' &&
    typeof (value as CoreError).message === 'string'
  )
}

/** A readable one-liner for a core failure, keeping the code the app branches on. */
export function describeCoreError(error: unknown): string {
  if (!isCoreError(error)) return String(error)
  return error.details
    ? `${error.message} (${error.details}) [${error.code}]`
    : `${error.message} [${error.code}]`
}

/**
 * Whether a `model.yml` was set up by the core for the PrismML engine (`atomic_runtime.provider`).
 * Such a model lives in the shared `llamacpp/models` tree but lists only under `atomic-prism`: the
 * core refuses to load it on upstream llama.cpp or TurboQuant.
 */
export function isPrismModel(config: unknown): boolean {
  if (!config || typeof config !== 'object') return false
  const runtime = (config as { atomic_runtime?: unknown }).atomic_runtime
  return (
    !!runtime &&
    typeof runtime === 'object' &&
    (runtime as { provider?: unknown }).provider === 'atomic-prism'
  )
}

/**
 * The proxy's matching rule, repeated here so an extension resolves a model the same way every
 * other reader does: some clients and some filesystems swap `.` for `_`.
 */
export function modelIdsMatch(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (x === y) continue
    if ((x === '.' && y === '_') || (x === '_' && y === '.')) continue
    return false
  }
  return true
}

export function createCoreRuntime(provider: CoreProvider, invoke: Invoke) {
  const call = <T>(method: string, path: string, body?: unknown): Promise<T> =>
    invoke<T>('atomic_core_call', { method, path, body: body ?? null })

  /** A model id is the rest of the path: ids contain `/` and the core matches on everything after. */
  const modelPath = (modelId: string, suffix: string) =>
    `/models/${provider}/${modelId}/${suffix}`

  async function getStatus(): Promise<CoreStatus> {
    return invoke<CoreStatus>('atomic_core_status')
  }

  async function listSessions(): Promise<CoreSessionSummary[]> {
    const response = await call<{ sessions: CoreSessionSummary[] }>(
      'GET',
      '/sessions'
    )
    // A session without a provider predates providers on the wire and is llama.cpp upstream's.
    return (response?.sessions ?? []).filter(
      (session) => (session.provider ?? 'llamacpp-upstream') === provider
    )
  }

  async function getLoadedModels(): Promise<string[]> {
    try {
      return (await listSessions()).map((session) => session.model_id)
    } catch (error) {
      // The webview can still poll after the app closes its control gate.
      // Keep session lookups for inference and genuine startup errors strict.
      if (
        isCoreError(error) &&
        error.code === 'CORE_NOT_RUNNING' &&
        (error.details === 'the app is starting up or shutting down' ||
          error.message === 'Atomic Chat is shutting down.')
      ) return []
      throw error
    }
  }

  /**
   * Where a model is served right now, or `undefined` when it is not loaded. Asked fresh every
   * time: the cost is one loopback round trip; the alternative is a request sent to a port that
   * belonged to this model ten seconds ago.
   */
  async function findSession(
    modelId: string
  ): Promise<CoreSessionSummary | undefined> {
    return (await listSessions()).find((session) =>
      modelIdsMatch(session.model_id, modelId)
    )
  }

  async function load(
    modelId: string,
    options: CoreLoadOptions = {}
  ): Promise<CoreSessionInfo> {
    const response = await call<{ session: CoreSessionInfo; created: boolean }>(
      'POST',
      modelPath(modelId, 'load'),
      {
        ...(options.settings ? { overrides: options.settings } : {}),
        ...(options.proxy ? { proxy: options.proxy } : {}),
        ...(options.isEmbedding !== undefined
          ? { isEmbedding: options.isEmbedding }
          : {}),
        ...(options.bypassAutoUnload !== undefined
          ? { bypassAutoUnload: options.bypassAutoUnload }
          : {}),
      }
    )
    return response.session
  }

  async function unload(modelId: string): Promise<CoreUnloadResult> {
    return call<CoreUnloadResult>('POST', modelPath(modelId, 'unload'))
  }

  /**
   * Stop a load that has not answered yet. `false` means nothing was pending for the model in the
   * core: the load request has not arrived there yet, or it has already answered.
   */
  async function cancelLoad(modelId: string): Promise<boolean> {
    const response = await call<{ cancelled?: boolean }>(
      'POST',
      modelPath(modelId, 'load/cancel')
    )
    return response?.cancelled === true
  }

  /**
   * Reload a model one context step larger. The core answers with a reason when there is no step to
   * take — `fit`, `at_max`, `unsupported` — outcomes, not failures, so they are returned.
   */
  async function increaseContext(
    modelId: string,
    reason = 'auto_increase_ctx'
  ): Promise<CoreCtxIncrease> {
    return call('POST', modelPath(modelId, 'ctx/increase'), { reason })
  }

  /** Restart a model at the context it already has, because its engine is poisoned. */
  async function recreateSession(
    modelId: string
  ): Promise<{ ok: boolean; reason?: string }> {
    return call('POST', modelPath(modelId, 'recreate'))
  }

  /**
   * Hand the app's settings for this provider to the core — before the first core-owned load
   * (PLAN.md §3.4). A conflict is reported, never resolved here: only the user can say which wins.
   */
  async function importSettings(
    values: Record<string, unknown>,
    resolutions?: Record<string, 'core' | 'legacy' | { value: unknown }>
  ): Promise<CoreSettingsImport> {
    return call('POST', `/settings/${provider}/import`, {
      values,
      ...(resolutions ? { resolutions } : {}),
    })
  }

  async function getSettings(): Promise<CoreSettingsSnapshot> {
    return call<CoreSettingsSnapshot>('GET', `/settings/${provider}`)
  }

  async function acknowledgeSettings(revision: number): Promise<void> {
    await call('POST', `/settings/${provider}/acknowledge`, { revision })
  }

  async function settingsStatus(): Promise<CoreSettingsStatus> {
    return call('GET', '/settings/status')
  }

  /**
   * The machine as the core measured it. Since ADR 2026-09-27 the core probes hardware itself and is
   * the only source backend selection reads; the app never injects an override any more.
   */
  async function getHardwareInfo<T = unknown>(): Promise<CoreHardwareInfo<T>> {
    return call<CoreHardwareInfo<T>>('GET', '/hardware/info')
  }

  /** Probe again (after resume, or when the user asks); answers with the new description. */
  async function refreshHardware<T = unknown>(): Promise<CoreHardwareInfo<T>> {
    return call<CoreHardwareInfo<T>>('POST', '/hardware/refresh')
  }

  /**
   * The three advisor questions (ADR 2026-09-27). POST bodies, because the proxy policy may carry
   * credentials and never travels in a query string.
   */
  async function getBackendCatalog(
    request: CoreBackendCatalogRequest = {}
  ): Promise<CoreBackendCatalog> {
    return call<CoreBackendCatalog>('POST', `/backends/${provider}/catalog`, request)
  }

  async function recommendBackend<TRecord = unknown, TPayload = unknown>(
    request: CoreBackendRecommendationRequest
  ): Promise<CoreBackendRecommendation<TRecord, TPayload>> {
    return call<CoreBackendRecommendation<TRecord, TPayload>>(
      'POST',
      `/backends/${provider}/recommendation`,
      request
    )
  }

  async function checkBackendUpdates(
    request: CoreBackendUpdateCheckRequest = {}
  ): Promise<CoreBackendUpdateCheck> {
    return call<CoreBackendUpdateCheck>('POST', `/backends/${provider}/updates`, request)
  }

  /** Backend packs the core has on disk. `current` marks which row is the one in use. */
  async function listInstalledBackends(
    current = ''
  ): Promise<CoreBackendPack[]> {
    const query = current ? `?current=${encodeURIComponent(current)}` : ''
    const response = await call<{ backends: CoreBackendPack[] }>(
      'GET',
      `/backends/${provider}${query}`
    )
    return response?.backends ?? []
  }

  /**
   * Download and unpack a backend under the caller's task id — the one the progress bar already
   * listens on. `assetName` is TurboQuant's: the file its release index names for this pair.
   */
  async function installBackend(
    version: string,
    backend: string,
    taskId: string,
    force = false,
    proxy: CoreProxyConfig | null = null,
    assetName?: string
  ): Promise<{
    version: string
    backend: string
    installed: boolean
    path: string
  }> {
    return call('POST', `/backends/${provider}/install`, {
      version,
      backend,
      task_id: taskId,
      force,
      proxy,
      ...(assetName ? { asset_name: assetName } : {}),
    })
  }

  /** What the core has installed of `engine` and what this host would install. Reads only. */
  async function engineBuildCatalog(
    engine: CoreEngineBuildId,
    request: { force?: boolean; proxy?: CoreProxyConfig | null } = {}
  ): Promise<CoreEngineBuildCatalog> {
    return call('POST', `/engine-builds/${engine}/catalog`, request)
  }

  /** Whether the manifest names a build strictly newer than the active one. Reads only. */
  async function checkEngineBuildUpdates(
    engine: CoreEngineBuildId,
    request: { force?: boolean; proxy?: CoreProxyConfig | null } = {}
  ): Promise<CoreEngineBuildUpdateCheck> {
    return call('POST', `/engine-builds/${engine}/updates`, request)
  }

  /**
   * Install this host's build of `engine` under `taskId` (progress and cancel as for a backend
   * install); the core unloads the sessions of other builds and retires them.
   */
  async function installEngineBuild(
    engine: CoreEngineBuildId,
    taskId: string,
    proxy: CoreProxyConfig | null = null
  ): Promise<CoreEngineBuildInstallResult> {
    return call('POST', `/engine-builds/${engine}/install`, {
      task_id: taskId,
      ...(proxy ? { proxy } : {}),
    })
  }

  /**
   * Have the core install a build of this provider and make it the active one: it writes
   * `version_backend` and unloads the provider's models (`POST /engines/:engine/update`).
   */
  async function updateEngine(request: CoreEngineUpdateRequest): Promise<CoreEngineUpdateResult> {
    return call('POST', `/engines/${provider}/update`, request)
  }

  async function cancelBackendDownload(taskId: string): Promise<boolean> {
    const response = await call<{ cancelled: boolean }>(
      'POST',
      `/downloads/${taskId}/cancel`
    )
    return response.cancelled
  }

  async function removeBackend(
    version: string,
    backend: string
  ): Promise<boolean> {
    const response = await call<{ removed: boolean }>(
      'DELETE',
      `/backends/${provider}/${version}/${backend}`
    )
    return response?.removed ?? false
  }

  async function getOptimalCache<T>(): Promise<CoreOptimalState<T>> {
    return call<CoreOptimalState<T>>('GET', `/backends/${provider}/optimal`)
  }

  /** Store a detection, or `null` to forget one that no longer describes this machine. */
  async function setOptimalCache<T>(
    record: T | null,
    expectedRevision: number
  ): Promise<CoreOptimalState<T>> {
    const response = await call<{
      status: 'updated'
      current: CoreOptimalState<T>
    }>('PUT', `/backends/${provider}/optimal`, {
      optimal: record,
      expected_revision: expectedRevision,
    })
    return response.current
  }

  async function getOptimalSnapshot<T>(): Promise<CoreOptimalState<T> | null> {
    const response = await invoke<{
      snapshot: { optimal_backends?: Record<string, CoreOptimalState<T>> }
    }>('atomic_core_snapshot')
    return response.snapshot.optimal_backends?.[provider] ?? null
  }

  /** What a model is and can do, answered from the data folder without loading it. */
  async function capabilities(modelId: string): Promise<CoreModelCapabilities> {
    return call('GET', modelPath(modelId, 'capabilities'))
  }

  /** Whether a file can be imported as a text-generation model; answers rather than throws. */
  async function validateGguf(
    path: string
  ): Promise<{
    isValid: boolean
    error?: string
    metadata?: Record<string, string>
  }> {
    return call('POST', '/gguf/validate', { path })
  }

  /** Devices the installed backend reports. Empty when no backend is installed yet. */
  async function devices<T>(): Promise<T[]> {
    const response = await call<{ devices: T[] }>(
      'GET',
      `/hardware/devices?provider=${provider}`
    )
    return response?.devices ?? []
  }

  async function embed(
    input: string[],
    ubatchSize: number,
    modelId = 'sentence-transformer-mini'
  ): Promise<unknown> {
    return call('POST', modelPath(modelId, 'embed'), {
      input,
      ubatch_size: ubatchSize,
    })
  }

  /** Whether Apple's on-device model can run here: the server's own `--check` token. */
  async function foundationModelsAvailability(force = false): Promise<string> {
    const response = await call<{ status: string }>(
      'GET',
      `/runtimes/foundation-models/availability${force ? '?force=1' : ''}`
    )
    return response.status
  }

  return {
    provider,
    getStatus,
    listSessions,
    getLoadedModels,
    findSession,
    load,
    unload,
    cancelLoad,
    increaseContext,
    recreateSession,
    importSettings,
    getSettings,
    acknowledgeSettings,
    settingsStatus,
    getHardwareInfo,
    refreshHardware,
    getBackendCatalog,
    recommendBackend,
    checkBackendUpdates,
    listInstalledBackends,
    installBackend,
    updateEngine,
    cancelBackendDownload,
    removeBackend,
    engineBuildCatalog,
    checkEngineBuildUpdates,
    installEngineBuild,
    getOptimalCache,
    setOptimalCache,
    getOptimalSnapshot,
    capabilities,
    validateGguf,
    devices,
    embed,
    foundationModelsAvailability,
  }
}

export type CoreRuntime = ReturnType<typeof createCoreRuntime>
