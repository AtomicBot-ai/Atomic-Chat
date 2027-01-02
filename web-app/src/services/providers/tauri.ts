/**
 * Tauri Providers Service - Desktop implementation
 */

import { ensureRegistryLoaded } from '@/stores/provider-registry-store'
import { DEFAULT_CTX_LEN } from '@janhq/core'
import { providerModels } from '@/constants/models'
import {
  EngineManager,
  ReasoningControls,
  SettingComponentProps,
} from '@janhq/core'
import { ModelCapabilities } from '@/types/models'
import { modelSettings } from '@/lib/predefined'
import { ExtensionManager } from '@/lib/extension'
import { fetch as fetchTauri } from '@tauri-apps/plugin-http'
import { invoke } from '@tauri-apps/api/core'
import { DefaultProvidersService } from './default'
import type { DiscoveredModel, EndpointCheckResult } from './types'
import { getModelCapabilities } from '@/lib/models'
import { isEngineHidden } from '@/lib/provider-visibility'
import { getProviderTitle } from '@/lib/utils'
import { ownLocalApiServerUrl } from '@/lib/local-api-self-reference'
import { splashModelDisplay } from '@/lib/model-display-name'
import type { SplashJob } from '@/services/splash/install'

/**
 * Turn a raw `get_local_http` failure (e.g. `HTTP 404: 404 page not found`,
 * `Request failed: …`) into a concrete, user-readable reason. Mirrors the
 * status handling on the remote (Tauri-plugin) path so both surface the same
 * kinds of messages to the UI.
 */
function classifyLocalFetchError(
  label: string,
  baseUrl: string,
  triedUrls: string[],
  rawMsg: string
): string {
  if (rawMsg.startsWith('HTTP 401')) {
    return `Authentication failed: an API key is required or invalid for ${label}.`
  }
  if (rawMsg.startsWith('HTTP 403')) {
    return `Access forbidden: check your API key permissions for ${label}.`
  }
  if (rawMsg.startsWith('HTTP 404')) {
    return (
      `Models endpoint not found for ${label}. Tried: ${triedUrls.join(' and ')}. ` +
      `Check the Base URL — most OpenAI-compatible servers expose models at /v1/models.`
    )
  }
  // reqwest network/transport failures surface as "Request failed: …" or
  // "Body read failed: …" from the Rust get_local_http command.
  if (
    rawMsg.startsWith('Request failed') ||
    rawMsg.startsWith('Body read failed')
  ) {
    return (
      `Cannot connect to ${label} at ${baseUrl}. ` +
      `Check that the server is running and the address is correct.`
    )
  }
  return `Cannot fetch models from ${label} at ${baseUrl}: ${rawMsg}`
}

// Unbound lists media and chat together. A discovered OpenAI-compatible
// model gets completion and tools by default, so require both plus streaming.
function isUnboundChatModel(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object') return false
  const row = entry as Record<string, unknown>
  const capabilities = row.capabilities as Record<string, unknown> | undefined
  return (
    row.type === 'text' &&
    typeof row.id === 'string' &&
    row.id.trim().length > 0 &&
    typeof row.name === 'string' &&
    !/spicy|studio/i.test(row.id + ' ' + row.name) &&
    !row.simulated &&
    !row.adult &&
    Array.isArray(row.operations) &&
    row.operations.includes('chat') &&
    Array.isArray(row.input_modalities) &&
    row.input_modalities.includes('text') &&
    Array.isArray(row.output_modalities) &&
    row.output_modalities.includes('text') &&
    capabilities?.streaming === true &&
    capabilities.tools === true
  )
}

/**
 * Extract model ids and context windows from the parsed body of a `/models` endpoint. Handles the
 * OpenAI shape (`{ data: [{ id }] }`), a bare array, and `{ models: [...] }`.
 */
function extractModels(
  rawText: string,
  provider: string
): DiscoveredModel[] {
  const providerLabel = getProviderTitle(provider)
  let data: unknown
  try {
    data = JSON.parse(rawText) as unknown
  } catch (err) {
    throw new Error(
      `Failed to parse JSON response from ${providerLabel}: ${err instanceof Error ? err.message : String(err)}`
    )
  }

  const obj =
    data && typeof data === 'object' ? (data as Record<string, unknown>) : null

  let entries: unknown[]
  if (Array.isArray(obj?.data)) {
    entries = obj.data
  } else if (Array.isArray(data)) {
    entries = data
  } else if (Array.isArray(obj?.models)) {
    entries = obj.models
  } else {
    // An error envelope served with a 2xx (some gateways do this for an
    // invalid token) used to read as "this server has no models" (#293).
    // Say what the server actually said instead.
    const envelope = obj?.error
    const message =
      envelope && typeof envelope === 'object' && 'message' in envelope
        ? String((envelope as { message?: unknown }).message ?? '')
        : typeof envelope === 'string'
          ? envelope
          : ''
    if (message) {
      throw new Error(`${providerLabel} returned an error: ${message}`)
    }
    console.warn('Unexpected response format from provider API:', data)
    return []
  }

  // Some aggregators (e.g. AIML API) list the same model id more than once —
  // dedupe so the UI doesn't show identical rows. Preserve first-seen order.
  const models = new Map<string, DiscoveredModel>()
  for (const entry of entries) {
    if (provider === 'unbound' && !isUnboundChatModel(entry)) continue
    const row = entry as {
      id?: unknown
      context_length?: unknown
      contextWindow?: unknown
      max_model_len?: unknown
      max_context_length?: unknown
      limit?: { context?: unknown }
      meta?: { n_ctx?: unknown }
    } | null
    const id = typeof entry === 'string' ? entry : String(row?.id ?? '')
    if (!id || models.get(id)?.contextLength) continue
    // Pi accepts a u32 window. Output limits describe a different budget.
    const contextLength = [
      row?.context_length,
      row?.contextWindow,
      row?.max_model_len,
      row?.max_context_length,
      row?.limit?.context,
      row?.meta?.n_ctx,
    ].find(
      (n): n is number =>
        typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 0xffffffff
    )
    models.set(id, contextLength ? { id, contextLength } : { id })
  }
  return Array.from(models.values())
}

/**
 * The model-listing request for a provider: `{base}/models`, and
 * `{base}/v1/models` to try on a 404 when the base URL has no `/v1` segment.
 *
 * Most OpenAI-compatible servers (vLLM, llama.cpp, Ollama, …) expose models at
 * /v1/models, but users commonly type the bare host without the prefix — and
 * some serve a bare /models. Trying /models first then /v1/models on a 404
 * covers both shapes without breaking already-prefixed URLs (ATO-211).
 */
function modelsRequest(provider: ModelProvider): {
  baseUrl: string
  urls: string[]
  headers: Record<string, string>
} {
  // Normalise: trim surrounding whitespace (a stray trailing space, e.g.
  // from a paste, otherwise leaks into the path as `/v1 /models` → 404) and
  // strip trailing slashes for consistent URL construction.
  const baseUrl = (provider.base_url ?? '').trim().replace(/\/+$/, '')
  const primaryUrl = `${baseUrl}/models`
  const hasV1Segment = /\/v1(\/|$)/.test(baseUrl)
  const urls = hasV1Segment
    ? [primaryUrl]
    : [primaryUrl, `${baseUrl}/v1/models`]

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }

  // Add Origin header for local providers to avoid CORS issues
  // Some local providers (like Ollama) require an Origin header
  if (baseUrl.includes('localhost:') || baseUrl.includes('127.0.0.1:')) {
    headers['Origin'] = 'tauri://localhost'
  }

  // Only add authentication headers if API key is provided
  if (provider.api_key) {
    headers['x-api-key'] = provider.api_key
    headers['Authorization'] = `Bearer ${provider.api_key}`
  }

  if (provider.custom_header) {
    provider.custom_header.forEach((header) => {
      headers[header.header] = header.value
    })
  }

  return { baseUrl, urls, headers }
}

/** How long a ping waits: a LAN server answers well within it. */
const ENDPOINT_CHECK_TIMEOUT_SECS = 8

/**
 * Why a provider whose address is the app's own Local API Server is refused:
 * every request to it would come straight back through the same proxy.
 */
function ownServerMessage(label: string, serverUrl: string): string {
  return (
    `${label} points at Atomic Chat's own Local API Server (${serverUrl}). ` +
    `Use the address of the server you want to reach.`
  )
}

/**
 * The status and body of a `get_local_http` failure (`HTTP 401: <body>`),
 * if it was an HTTP answer at all.
 */
function httpFailureOf(
  rawMsg: string
): { httpStatus: number; responseBody: string } | undefined {
  const match = /^HTTP (\d{3})\b:?\s*([\s\S]*)$/.exec(rawMsg)
  return match
    ? { httpStatus: Number(match[1]), responseBody: match[2].slice(0, 2000) }
    : undefined
}

/**
 * Custom Endpoint's "Ping": does the server answer its model listing, how
 * fast, and with how many models.
 *
 * One attempt per URL — unlike the model fetch, no retries — so the latency is
 * that of one request and a server that is not there reads as such within the
 * timeout. It writes nothing: the model list changes only on a reload.
 */
export async function checkProviderEndpoint(
  provider: ModelProvider
): Promise<EndpointCheckResult> {
  const { baseUrl, urls, headers } = modelsRequest(provider)
  // Messages name the provider the way the UI does ("Ollama", not "ollama").
  const label = getProviderTitle(provider.provider)
  if (!baseUrl) {
    return {
      ok: false,
      latencyMs: 0,
      modelCount: 0,
      message: 'Provider must have base_url configured',
    }
  }
  const ownServer = ownLocalApiServerUrl(baseUrl)
  if (ownServer) {
    return {
      ok: false,
      latencyMs: 0,
      modelCount: 0,
      message: ownServerMessage(label, ownServer),
    }
  }

  const started = performance.now()
  const elapsed = () => Math.round(performance.now() - started)
  let lastMessage = ''
  for (const url of urls) {
    const attemptStarted = performance.now()
    let rawText: string
    try {
      rawText = await invoke<string>('get_local_http', {
        url,
        headers,
        timeoutSecs: ENDPOINT_CHECK_TIMEOUT_SECS,
      })
    } catch (err) {
      lastMessage = err instanceof Error ? err.message : String(err)
      // Only a wrong path is worth the /v1/models fallback.
      if (lastMessage.startsWith('HTTP 404')) continue
      break
    }
    const latencyMs = Math.round(performance.now() - attemptStarted)
    try {
      const modelCount = extractModels(rawText, provider.provider).length
      return { ok: true, latencyMs, modelCount }
    } catch (err) {
      // It answered, but not with a model list (an HTML page, an error
      // envelope): reachable, and still not something the app can use.
      return {
        ok: false,
        latencyMs,
        modelCount: 0,
        message: err instanceof Error ? err.message : String(err),
      }
    }
  }

  return {
    ok: false,
    latencyMs: elapsed(),
    modelCount: 0,
    message: classifyLocalFetchError(label, baseUrl, urls, lastMessage),
    ...httpFailureOf(lastMessage),
  }
}

/**
 * A provider's registry `key_check`: one GET of `url` with the key and
 * headers its model listing would carry. Any 2xx means the key works; the
 * body is not read. One attempt, the ping's timeout.
 */
export async function checkProviderKeyUrl(
  provider: ModelProvider,
  url: string
): Promise<EndpointCheckResult> {
  const { headers } = modelsRequest(provider)
  const label = getProviderTitle(provider.provider)
  const started = performance.now()
  const elapsed = () => Math.round(performance.now() - started)
  try {
    await invoke<string>('get_local_http', {
      url,
      headers,
      timeoutSecs: ENDPOINT_CHECK_TIMEOUT_SECS,
    })
    return { ok: true, latencyMs: elapsed(), modelCount: 0 }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err)
    // A wrong path is no news about the key; the shared wording for the
    // rest (401, 403, unreachable) names the provider and the address.
    const message = /^HTTP (401|403)\b|^Request failed|^Body read failed/.test(
      rawMsg
    )
      ? classifyLocalFetchError(label, url, [url], rawMsg)
      : `Cannot check the API key with ${label} at ${url}: ${rawMsg}`
    return {
      ok: false,
      latencyMs: elapsed(),
      modelCount: 0,
      message,
      ...httpFailureOf(rawMsg),
    }
  }
}

/** A context length worth keeping: a positive number, or a string of one. */
const isUsableCtxLen = (value: unknown): boolean => {
  const n = typeof value === 'string' ? parseInt(value, 10) : value
  return typeof n === 'number' && Number.isFinite(n) && n > 0
}

type ModelProbe = { tools: boolean; reasoning?: ReasoningControls }
type ProbedEngine = {
  isToolSupported: (modelId: string) => Promise<boolean>
  getReasoningControls: (modelId: string) => Promise<ReasoningControls>
}

const PROBE_TTL_MS = 60_000
const probeCache = new Map<
  string,
  { at: number; result: Promise<ModelProbe> }
>()

/** Test hook: forget every cached probe. */
export const resetModelProbeCache = () => probeCache.clear()

/**
 * Whether a model takes tools and which reasoning controls it has. Both are read
 * out of the model file by the engine, and `getProviders()` asks for every model
 * of every engine on each call — every three seconds while the provider page
 * waits for a backend to be configured. One answer per model per minute, a
 * failure included: a file that cannot be parsed is reported once, not on
 * every poll. The size is part of the key so that a replaced file is asked anew.
 */
export function probeModel(
  providerName: string,
  engine: ProbedEngine,
  model: { id: string; sizeBytes?: number },
  want: { tools: boolean; reasoning: boolean }
): Promise<ModelProbe> {
  const key = JSON.stringify([
    providerName,
    model.id,
    model.sizeBytes ?? null,
    want,
  ])
  const cached = probeCache.get(key)
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) return cached.result

  const result = (async (): Promise<ModelProbe> => {
    const probe: ModelProbe = { tools: false }
    // atomic-engine lists Core's verdict for the active build. An absent
    // capability is a denial, even if a previous build used the same file.
    if (want.tools && providerName !== 'atomic-engine') {
      try {
        probe.tools = Boolean(await engine.isToolSupported(model.id))
      } catch (error) {
        console.warn(
          `Failed to check tool support for model ${model.id}:`,
          error
        )
        // Continue without tool capabilities if check fails
      }
    }
    if (want.reasoning) {
      try {
        probe.reasoning = await engine.getReasoningControls(model.id)
      } catch (error) {
        console.warn(
          `Failed to detect reasoning controls for model ${model.id}:`,
          error
        )
        // Continue without an effort selector if detection fails
      }
    }
    return probe
  })()
  probeCache.set(key, { at: Date.now(), result })
  return result
}

export class TauriProvidersService extends DefaultProvidersService {
  fetch(): typeof fetch {
    // Tauri implementation uses Tauri's fetch to avoid CORS issues
    return fetchTauri as typeof fetch
  }

  private latestDiscovery?: Promise<ModelProvider[]>

  async getProviders(
    onSettings?: (provider: ModelProvider) => void
  ): Promise<ModelProvider[]> {
    const pending = this.discoverProviders(onSettings)
    this.latestDiscovery = pending
    let observed = pending
    let providers = await observed
    // Another engine can hold an older aggregate response after the FLM scan finished.
    // All overlapping consumers must publish the newest discovery, regardless of completion order.
    while (this.latestDiscovery !== observed) {
      observed = this.latestDiscovery!
      providers = await observed
    }
    return providers
  }

  private async discoverProviders(
    onSettings?: (provider: ModelProvider) => void
  ): Promise<ModelProvider[]> {
    try {
      const registryProviders = await ensureRegistryLoaded()
      const builtinProviders = registryProviders
        .map((provider) => {
          let models = (provider.models ?? []) as Model[]

          // Registry is the canonical source for the cloud catalog. We only
          // synthesize models from the in-code `providerModels` lookup when the
          // registry hasn't supplied any (back-compat for older manifests).
          if (
            models.length === 0 &&
            Object.keys(providerModels).includes(provider.provider)
          ) {
            const builtInModels = providerModels[
              provider.provider as unknown as keyof typeof providerModels
            ].models as unknown as string[]

            if (Array.isArray(builtInModels)) {
              models = builtInModels.map(
                (model) =>
                  ({
                    id: model,
                    name: model,
                    capabilities: getModelCapabilities(
                      provider.provider,
                      model
                    ),
                  }) as Model
              )
            }
          }

          return {
            ...provider,
            models,
          }
        })
        .filter(Boolean)

      const runtimeProviders = await Promise.all(
        [...EngineManager.instance().engines]
          .filter(([, engine]) => !isEngineHidden(engine))
          .map(async ([providerName, value]) => {
            const readSettings = async () =>
              (await value.getSettings()).map((setting) => {
                return {
                  key: setting.key,
                  title: setting.title,
                  description: setting.description,
                  controller_type: setting.controllerType as unknown,
                  controller_props: setting.controllerProps as unknown,
                }
              }) as ProviderSetting[]
            const provider: ModelProvider = {
              active: false,
              persist: true,
              provider: providerName,
              base_url:
                'inferenceUrl' in value
                  ? (value.inferenceUrl as string).replace(
                      '/chat/completions',
                      ''
                    )
                  : '',
              settings: await readSettings(),
              models: [],
            }
            // Settings do not depend on model discovery or hardware readiness.
            onSettings?.(provider)
            const models = (await value.list()) ?? []
            const splashJobs = providerName === 'splash' && models.length > 0
              ? await invoke<SplashJob[]>('atomic_splash_jobs').catch(() => [])
              : []
            provider.models = await Promise.all(
              models.map(async (model) => {
                let capabilities: string[] = []

                if (
                  'capabilities' in model &&
                  Array.isArray(model.capabilities)
                ) {
                  capabilities = [...(model.capabilities as string[])]
                }
                // Both answers come from the model file; see `probeModel`.
                const probe = await probeModel(providerName, value, model, {
                  tools: !capabilities.includes(ModelCapabilities.TOOLS),
                  reasoning: !model.embedding && !model.decision,
                })
                if (probe.tools) capabilities.push(ModelCapabilities.TOOLS)

                // Add embeddings capability for embedding models
                if (
                  model.embedding &&
                  !capabilities.includes(ModelCapabilities.EMBEDDINGS)
                ) {
                  capabilities = [...capabilities, ModelCapabilities.EMBEDDINGS]
                }

                // Which reasoning knobs the model's chat template understands.
                // Drives the effort selector in the chat input.
                const reasoning = probe.reasoning

                return {
                  id: model.id,
                  model: model.id,
                  name: model.name,
                  description: model.description,
                  ...(typeof model.contextLength === 'number'
                    ? { contextLength: model.contextLength }
                    : {}),
                  ...(providerName === 'strata'
                    ? { strata: model.strata }
                    : {}),
                  ...(providerName === 'splash' && model.splash
                    ? {
                        splash: model.splash,
                        splashDisplay: splashModelDisplay(model.splash, splashJobs),
                      }
                    : {}),
                  capabilities,
                  reasoning,
                  embedding: model.embedding, // Preserve embedding flag for filtering in UI
                  // Decision GGUFs belong in the decision selectors, outside chat.
                  decision: model.decision,
                  // Origin of an imported model, for the UI badge — and for
                  // `model_load.import_source`, which is the only way to tell an
                  // imported model from a re-load of one downloaded earlier.
                  source: (model as { source?: Model['source'] }).source,
                  // On-disk size, summed across shards when the engine imported
                  // it. Dropped here until now, which is why `model_load` had no
                  // size at all and `size_bucket` existed only on downloads.
                  sizeBytes: (model as { sizeBytes?: number }).sizeBytes,
                  rtxSparkRecipe: model.rtxSparkRecipe,
                  // Broken-link flag: keep out of auto-start, flag in the UI.
                  missing: (model as { missing?: boolean }).missing,
                  // Absolute weights path, for deduping scan candidates.
                  path: (model as { path?: string }).path,
                  provider: providerName,
                  // FLM launch settings belong to its engine schema, not the generic model defaults.
                  settings:
                    providerName === 'atomic-engine' ||
                    providerName === 'splash' ||
                    providerName === 'fastflowlm' ||
                    providerName === 'strata'
                      ? {}
                      : Object.values(modelSettings).reduce(
                          (acc, setting) => {
                            let value = setting.controller_props.value
                            // A missing or unusable context length gets the default;
                            // a value the user set is theirs. This used to overwrite
                            // every model's `ctx_len` with 16384 on every load, so
                            // the setting could be edited but never kept (ATO-465).
                            if (
                              setting.key === 'ctx_len' &&
                              !isUsableCtxLen(value)
                            ) {
                              value = DEFAULT_CTX_LEN
                            }
                            acc[setting.key] = {
                              ...setting,
                              controller_props: {
                                ...setting.controller_props,
                                value: value,
                              },
                            }
                            return acc
                          },
                          {} as Record<string, ProviderSetting>
                        ),
                } as Model
              })
            )
            // Discovery may take long enough for the user to edit an already visible setting.
            provider.settings = await readSettings()
            return provider
          })
      )

      return runtimeProviders.concat(builtinProviders as ModelProvider[])
    } catch (error: unknown) {
      console.error('Error getting providers in Tauri:', error)
      return []
    }
  }

  async fetchModelsFromProvider(provider: ModelProvider): Promise<DiscoveredModel[]> {
    if (!provider.base_url) {
      throw new Error('Provider must have base_url configured')
    }

    const { baseUrl, urls, headers } = modelsRequest(provider)
    const label = getProviderTitle(provider.provider)
    // The app's own `/v1/models` would come back as this endpoint's models.
    const ownServer = ownLocalApiServerUrl(baseUrl)
    if (ownServer) throw new Error(ownServerMessage(label, ownServer))
    const hasApiKey = Boolean(provider.api_key)
    const [primaryUrl, fallbackUrl] = urls

    // The Tauri HTTP plugin runs requests through the Rust IPC layer, which
    // means they DO NOT appear in the WebView Network tab. Surface them via
    // explicit console logs so the user can see something is happening.
    console.info(
      `[providers:${provider.provider}] GET ${primaryUrl} (api_key=${hasApiKey ? 'present' : 'missing'})${fallbackUrl ? ` (fallback: ${fallbackUrl})` : ''}`
    )

    // All providers — cloud, self-hosted (vLLM/llama.cpp on a LAN host), and
    // loopback (Ollama/LM Studio) — go through the Rust `reqwest` command
    // rather than the Tauri HTTP plugin. The plugin's webview body-streaming
    // has been observed to hang reading the response for many providers
    // (GitHub #90 Home-Lab: "Reading response body timed out after 15s" on a
    // perfectly healthy server). Doing the GET server-side also sidesteps CORS.
    const MAX_ATTEMPTS = 3
    let lastError: unknown

    for (const url of urls) {
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
          const rawText = await invoke<string>('get_local_http', {
            url,
            headers,
            timeoutSecs: 30,
          })
          const models = extractModels(rawText, provider.provider)
          console.info(
            `[providers:${provider.provider}] parsed ${models.length} models (url=${url}, attempt=${attempt})`
          )
          return models
        } catch (err) {
          lastError = err
          const msg = err instanceof Error ? err.message : String(err)
          console.warn(
            `[providers:${provider.provider}] get_local_http ${url} failed (attempt ${attempt}): ${msg}`
          )

          // HTTP status errors (404/401/403/5xx) are deterministic — retrying
          // the same URL won't help, so stop the retry loop. So is an IPC
          // command that does not exist on this platform: retrying that just
          // burned ~0.9s before failing anyway (#293).
          if (msg.startsWith('HTTP ') || /not found|not allowed/i.test(msg))
            break
          // Transport errors (connection reset, stale pooled socket, body
          // read) are worth a quick retry with a fresh request.
          if (attempt < MAX_ATTEMPTS) {
            await new Promise((r) => setTimeout(r, 300 * attempt))
          }
        }
      }

      // Fall through to the next URL only on a 404 (wrong path → try the
      // /v1/models fallback). Any other failure stops here.
      const lastMsg =
        lastError instanceof Error ? lastError.message : String(lastError)
      if (!lastMsg.startsWith('HTTP 404')) break
    }

    const msg =
      lastError instanceof Error ? lastError.message : String(lastError)
    throw new Error(classifyLocalFetchError(label, baseUrl, urls, msg))
  }

  async checkProviderEndpoint(
    provider: ModelProvider
  ): Promise<EndpointCheckResult> {
    return checkProviderEndpoint(provider)
  }

  async checkProviderKeyUrl(
    provider: ModelProvider,
    url: string
  ): Promise<EndpointCheckResult> {
    return checkProviderKeyUrl(provider, url)
  }

  async updateSettings(
    providerName: string,
    settings: ProviderSetting[]
  ): Promise<void> {
    try {
      return ExtensionManager.getInstance()
        .getEngine(providerName)
        ?.updateSettings(
          settings.map((setting) => ({
            ...setting,
            controllerProps: {
              ...setting.controller_props,
              value:
                setting.controller_props.value !== undefined
                  ? setting.controller_props.value
                  : '',
            },
            controllerType: setting.controller_type,
          })) as SettingComponentProps[]
        )
    } catch (error) {
      console.error('Error updating settings in Tauri:', error)
      throw error
    }
  }
}
