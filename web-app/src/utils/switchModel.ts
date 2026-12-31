import { toast } from 'sonner'
import { MODEL_LOAD_CANCELLED_CODE } from '@janhq/core'
import { modelStopKey, useAppState } from '@/hooks/useAppState'
import { useLocalApiServer } from '@/hooks/useLocalApiServer'
import { useModelLoad } from '@/hooks/useModelLoad'
import { findAtomicModel, isDeepSeek1214 } from '@/lib/atomic-engine-model-id'
import { findProviderModel, useModelProvider } from '@/hooks/useModelProvider'
import { readProviderFit } from '@/lib/provider-fit'
import { DEFAULT_CTX_LEN } from '@/lib/context-size'
import { useThreads } from '@/hooks/useThreads'
import { localStorageKey } from '@/constants/localStorage'
import { showModelLoadErrorToast } from '@/containers/ModelLoadErrorToast'
import i18n from '@/i18n/setup'
import type { IntegrationAgent } from '@/constants/integrations'
import {
  decideAgentsBeforeSwitch,
  reopenAgentsAfterSwitch,
  reportAgentsStopped,
  stopAgentsForSwitch,
} from '@/utils/agentSwitchGuard'
import type { ServiceHub } from '@/services'
import type { ModelLoadProgress } from '@/lib/inference-status'
import { knownLoadStage } from '@/lib/managed-engine/types'
import { withDraftWatchdog } from '@/lib/model-load-watchdog'
import { loadWatchdogMs } from '@/lib/managed-engine/chat'
import { isManagedProvider, managedEngines } from '@/lib/managed-engines'
import {
  heldModels,
  pendingModelStart,
  shareModelStart,
  waitForModelHolds,
  type ModelRef,
} from '@/lib/model-lifecycle'
import {
  isKeylessRemoteProvider,
  isSubscriptionProvider,
  registerRemoteProvider,
} from '@/utils/registerRemoteProvider'
import { syncActiveModelsFromEngines } from '@/utils/activeModelsSync'
import {
  hasResidentDecisionModel,
  hasResidentEmbeddingModel,
  hasResidentMediaModel,
  setLocalApiServerRunning,
} from '@/utils/localApiServerControl'
import {
  isRecoverableModelLoadCode,
  loadBackendFromProvider,
  normalizeModelId,
  classifyModelLoadFailure,
  execBackend,
  gpuOffloadBucket,
  mmprojProjectorType,
  rememberExecBackend,
  modelLoadSource,
  oomSubtype,
  quantFromModelId,
  rememberLoadId,
  sanitizeStderrTail,
  shouldCaptureModelLoadSentry,
  shouldEmitModelLoadFailure,
  shouldEmitModelLoadSuccess,
  sizeBucket,
  telemetryId,
  type RuntimeDeviceSnapshot,
} from '@/lib/telemetry'
import { loadDiagProps, parseLoadDiag, stripLoadDiag } from '@/lib/load-diag'
import { queuedCapture } from '@/lib/telemetry-queue'
import { ExtensionManager } from '@/lib/extension'
import { captureHandledError } from '@/lib/sentry'
import { reportMlxEngineInstallFailure } from '@/lib/mlx-engine'
import {
  installMlxEngine,
  isMlxEngineInstallCancelled,
  pendingMlxEngineInstall,
} from '@/services/engine-builds/mlx'
import {
  getProviderTitle,
  MODEL_LOAD_WATCHDOG_MS,
  OPERATION_TIMED_OUT_CODE,
  SERVER_START_WATCHDOG_MS,
  withTimeout,
} from '@/lib/utils'

type ModelSettingEntry = { controller_props?: { value?: unknown } }
type LoadableModel = {
  id: string
  capabilities?: string[]
  settings?: Record<string, ModelSettingEntry>
  /** Scanner that found an imported model (ollama / lmstudio / unsloth / …). */
  source?: string
  /** On-disk size, summed across shards by the engine at import time. */
  sizeBytes?: number
}

function settingNum(
  settings: Record<string, ModelSettingEntry> | undefined,
  key: string
): number | null {
  const value = settings?.[key]?.controller_props?.value
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim() !== '' && !isNaN(Number(value)))
    return Number(value)
  return null
}

function settingStr(
  settings: Record<string, ModelSettingEntry> | undefined,
  key: string
): string | null {
  const value = settings?.[key]?.controller_props?.value
  return typeof value === 'string' && value ? value : null
}

/**
 * ATO-109: emit the `model_load` telemetry event. Local engines only (cloud
 * providers do not load weights). PII contract: only ids/enums/numbers; the
 * stderr tail is byte-capped and PII-scrubbed by `sanitizeStderrTail`.
 */
/**
 * Ask the engine what the loaded model actually ran on.
 *
 * Resolved through `ExtensionManager` rather than the service hub because
 * only the llama.cpp engines can answer — MLX and foundation-models have no
 * equivalent, and an older bundled extension will not have the method at all,
 * so both degrade to `null`. Never throws: telemetry must not break a load.
 */
async function readRuntimeDevice(
  modelId: string
): Promise<RuntimeDeviceSnapshot | null> {
  try {
    const engines = ExtensionManager.getInstance().listExtensions()
    for (const ext of engines) {
      const reader = (
        ext as unknown as {
          getRuntimeDeviceInfo?: (id: string) => Promise<unknown>
        }
      ).getRuntimeDeviceInfo
      if (typeof reader !== 'function') continue
      const info = await reader.call(ext, modelId)
      if (info) return info as RuntimeDeviceSnapshot
    }
  } catch (err) {
    console.debug('runtime device read failed:', err)
  }
  return null
}

function emitModelLoad(
  status: 'success' | 'failed',
  args: {
    modelId: string
    providerName: string
    durationMs: number
    model?: LoadableModel
    error?: unknown
    isAutoStart?: boolean
    runtimeDevice?: RuntimeDeviceSnapshot | null
  }
): void {
  try {
    const settings = args.model?.settings
    const backend = loadBackendFromProvider(args.providerName)
    // ATO-468: successes were never throttled, so a stop/start oscillation
    // that keeps working emitted without limit. One device produced 62.9% of
    // every `model_load` event in the project.
    if (status === 'success' && !shouldEmitModelLoadSuccess(args.modelId, backend))
      return
    // One id per emitted load. A success's id rides on the model's later
    // `chat_request_sent` events as `last_load_id`, so a load joins to the
    // turns it served — the first one above all.
    const loadId = telemetryId()
    const props: Record<string, unknown> = {
      load_id: loadId,
      // NOT `status`. PostHog types a property globally by its observed values,
      // and `api_server_request.status` (an HTTP code) already claimed that
      // name as numeric — so these strings silently read back as null. That is
      // why the "model_load.status is currently empty" note has been sitting on
      // the Models & Errors dashboard: ~42k events of success/failed were
      // unreadable. Keep this name event-specific.
      load_status: status,
      model_id: normalizeModelId(args.modelId),
      backend,
      model_source: modelLoadSource(args.modelId),
      // Where an imported model came from — the scanner that found it
      // (ollama / lmstudio / unsloth / hf cache). Persisted in `model.yml` and
      // already on the store model; `model_source: 'local_disk'` on its own
      // cannot tell an import from a re-load of something downloaded earlier.
      import_source: args.model?.source ?? null,
      // ATO-468: separates loop traffic from loads a user asked for, without
      // any heuristic — the flag is already on the call.
      is_auto_start: args.isAutoStart ?? false,
      load_duration_ms: args.durationMs,
      backend_version: settingStr(settings, 'version_backend'),
      ctx: settingNum(settings, 'ctx_len') ?? settingNum(settings, 'ctx_size'),
      // Under fit the engine sizes the context itself and `ctx` is what the
      // *previous* load settled on (mirrored back from `/props`), not a
      // request. Read from the provider, where the flag lives.
      fit_enabled: readProviderFit(
        useModelProvider.getState().getProviderByName(args.providerName)
      ),
      // The UI setting, i.e. what was *asked for*. 98.3% of events read 100,
      // the "offload everything" sentinel that is set on every model of every
      // engine — including MLX, where the concept does not apply. How many
      // layers actually landed on the GPU is not known here; see ATO-468.
      n_gpu_layers_requested:
        settingNum(settings, 'ngl') ?? settingNum(settings, 'n_gpu_layers'),
      n_gpu_layers:
        settingNum(settings, 'ngl') ?? settingNum(settings, 'n_gpu_layers'),
      size_bucket: sizeBucket(args.model?.sizeBytes),
      // What actually happened, as opposed to what was asked for. This is the
      // field "what share of devices run on GPU versus CPU" is counted on.
      gpu_offload_bucket: gpuOffloadBucket(args.runtimeDevice),
      gpu_layers_offloaded: args.runtimeDevice?.gpu_layers_offloaded ?? null,
      gpu_layers_total: args.runtimeDevice?.total_layers ?? null,
      // The backend that computed, not the build the device downloaded — the
      // distinction `active_backend` never made.
      exec_backend: execBackend(args.runtimeDevice),
      // A CUDA build that cannot find its runtime silently falls back to CPU;
      // without this that is indistinguishable from a healthy CPU load.
      cuda_runtime_missing: args.runtimeDevice?.cuda_runtime_missing ?? null,
      has_device_init_error: Boolean(args.runtimeDevice?.device_init_error),
      is_multimodal:
        (args.model?.capabilities || []).includes('vision') ||
        settingStr(settings, 'mmproj_path') != null,
      device_used: settingStr(settings, 'device'),
    }
    if (status === 'failed') {
      const rawErr = toErrorObject(args.error)
      // The core's `atomic-core-diag {json}` last line: exit code, startup
      // stage, the backend that actually ran, fallbacks. Reported as its own
      // properties and removed from everything below, where its JSON would
      // feed the text heuristics (`"signal"` reads as a crash, `"cuda"` as a
      // CUDA memory domain) and fill the stderr tail.
      const diag =
        parseLoadDiag(rawErr.details) ?? parseLoadDiag(rawErr.message)
      const err: ErrorObject = {
        ...rawErr,
        message: stripLoadDiag(rawErr.message) ?? rawErr.message,
        details: stripLoadDiag(rawErr.details),
      }
      const haystack = err.details ?? err.message
      const errorCode = err.code ?? null
      // ATO-133: a model stuck in a load crashloop emits the same failure over
      // and over; drop duplicates within the throttle window so event-weighted
      // metrics aren't dominated by a handful of stuck devices.
      if (!shouldEmitModelLoadFailure(args.modelId, errorCode)) return
      Object.assign(props, loadDiagProps(diag))
      // The actual OOM flag, from the same predicate the Sentry severity
      // already uses. On macOS a Metal OOM arrives as
      // `LLAMA_CPP_PROCESS_ERROR` with the cause only in the stderr tail —
      // 2251 events across 124 devices, against 16 carrying `OUT_OF_MEMORY` —
      // so every alert built on `error_code = 'OUT_OF_MEMORY'` was blind to
      // the whole platform.
      const isOom = isOutOfMemoryError(err)
      props.error_code = errorCode
      // Null on 68% of failures, which is why `load_failure_kind` exists.
      props.load_failure_kind = classifyModelLoadFailure(
        errorCode,
        haystack,
        isOom
      )
      props.is_oom = isOom
      // What `oom_subtype` always was: a memory-domain tag written on every
      // failure with a default of 'unknown', not a sign of running out.
      props.memory_domain = oomSubtype(haystack)
      props.oom_subtype = oomSubtype(haystack)
      props.mmproj_projector_type = mmprojProjectorType(haystack)
      props.stderr_tail = sanitizeStderrTail(haystack)
    }
    queuedCapture('model_load', props)
    if (status === 'success') rememberLoadId(args.modelId, loadId)
  } catch (telemetryError) {
    console.debug('model_load telemetry failed:', telemetryError)
  }
}

// Local providers whose models are served by on-device engines.
// Every managed engine (`isManagedProvider`) is one too: the core serves it from a container.
const LOCAL_PROVIDERS = [
  'llamacpp',
  'llamacpp-upstream',
  'atomic-prism',
  'mlx',
  'foundation-models',
  'foundry-local',
  'litert-lm',
  'geniex',
  'fastflowlm',
  'strata',
  'splash',
  'atomic-engine',
] as const

/** Every local engine provider, the managed engines last. */
function localEngineProviders(): string[] {
  return [...LOCAL_PROVIDERS, ...managedEngines().map((engine) => engine.id)]
}

function isLocalEngineProvider(providerName: string): boolean {
  return (
    (LOCAL_PROVIDERS as readonly string[]).includes(providerName) ||
    isManagedProvider(providerName)
  )
}

// ATO-270: `doSwitchToModel` has no ceiling on how long it waits for the
// model to load or the proxy server to start — if either step gets stuck on
// an un-timeboxed network call somewhere in backend preparation, the promise
// never settles and the "Starting Server" UI (`serverStatus === 'pending'`)
// hangs forever, with no error and no way to retry. `MODEL_LOAD_WATCHDOG_MS`
// / `SERVER_START_WATCHDOG_MS` (see `@/lib/utils`) are a last-resort safety
// net, not a replacement for fixing the underlying stall: on expiry the
// `catch` block below runs exactly as it would for any other failure
// (status reset, toast, telemetry) instead of leaving the app stuck.
const LOCAL_API_SERVER_START_TIMEOUT_CODE = 'LOCAL_API_SERVER_START_TIMEOUT'

/** Re-tags a `withTimeout` expiry with the ATO-270-specific error code used
 * to force a toast even on auto-start (see `reportModelLoadError`), while
 * leaving every other rejection (a genuine failure, not a timeout) untouched. */
function taggedWithTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string
): Promise<T> {
  return withTimeout(promise, ms, message).catch((error: unknown) => {
    if (
      error &&
      typeof error === 'object' &&
      (error as { code?: string }).code === OPERATION_TIMED_OUT_CODE
    ) {
      (error as { code?: string }).code = LOCAL_API_SERVER_START_TIMEOUT_CODE
    }
    throw error
  })
}

function setLastUsedModel(provider: string, model: string) {
  try {
    localStorage.setItem(
      localStorageKey.lastUsedModel,
      JSON.stringify({ provider, model })
    )
  } catch (error) {
    console.debug('Failed to set last used model in localStorage:', error)
  }
}

// Tail of the switch queue. Every `switchToModel` chains onto this so switches
// run strictly one-at-a-time. Crucially this is a real queue, NOT a
// `while (activeSwitchPromise) await` spin: the spin let *every* waiter wake and
// fall through the moment the in-flight promise resolved, so two switches could
// then run `doSwitchToModel` concurrently — one engine spins up while the other
// `stopAllModels()`-es it away, producing the "turboquant switch briefly
// launched an MLX server, dropped it, failed, then worked on retry" race.
let activeSwitchPromise: Promise<void> | null = null
/** Agent submissions join the same switch the model picker is showing. */
export function pendingModelSwitch() {
  return activeSwitchPromise
}
/**
 * The last switch the user declined because it would cut off running agents,
 * with the newest switch number asked for by then: a switch for the same
 * model queued while the question was open is dropped rather than asking
 * again.
 */
let declinedSwitch: { key: string; seq: number } | null = null
// Monotonic id of the most recently *enqueued* switch. A queued switch compares
// its own id against this right before doing work; if a newer switch has since
// been enqueued it supersedes this one, so we skip the stale load entirely
// (e.g. an auto-start of the previous model that the user's manual pick already
// replaced — no more wasted engine spawn + teardown).
let switchSeq = 0

// WS2 (Sentry desktop top-10): the ChatInput auto-start effect re-fires whenever
// `serverStatus` / `loadingModel` change, and a failed load flips both — so a
// model that cannot load (e.g. its file was deleted) spins in a tight loop,
// restarting on a fresh port every ~1s and flooding telemetry. We record the
// last auto-start outcome per (provider, model): terminal failures (missing
// model / binary) are never auto-retried, and any other failure is backed off.
// Explicit user switches (dropdown / send) bypass this gate entirely.
type AutoStartFailure = { ts: number; terminal: boolean }
const autoStartFailures = new Map<string, AutoStartFailure>()
const AUTO_START_BACKOFF_MS = 30_000
const TERMINAL_LOAD_CODES = new Set([
  'MODEL_FILE_NOT_FOUND',
  // A partial / corrupt download (ATO-187) won't fix itself on auto-retry —
  // only a manual re-download resolves it, so don't loop the auto-start.
  'MODEL_FILE_CORRUPT',
  // A multi-part GGUF missing shards is the same situation: only fetching the
  // rest of the set fixes it.
  'MODEL_SHARDS_INCOMPLETE',
  'BINARY_NOT_FOUND',
  // The engine build can't parse this model's architecture/format (e.g. a
  // newer qwen3vl GGUF). Retrying loads the same unsupported file — never auto-retry.
  'MODEL_ARCH_NOT_SUPPORTED',
  // ATO-190: the bundled macOS engine requires a newer macOS than the host
  // (missing Metal symbol). This never resolves on retry, so never auto-retry.
  'OS_VERSION_UNSUPPORTED',
  // The core refused the file before starting anything: it needs another
  // engine (PrismML) or a newer build of it, or it is a superseded Bonsai
  // packing. Only the user's choice changes that.
  'MODEL_ENGINE_INCOMPATIBLE',
  'MODEL_FORMAT_LEGACY',
])

function autoStartKey(providerName: string, modelId: string): string {
  return `${providerName}::${modelId}`
}

// A user-initiated switch (dropdown pick / send) already drives the engines to
// the requested target, and it changes the selection the moment it starts. The
// ChatInput auto-start effect reacts to that same change, so without this marker
// it re-probes every engine and enqueues a second switch for the identical
// target — which, being enqueued later, supersedes the explicit one and
// downgrades its error reporting to the silent auto-start path.
let pendingExplicitSwitch: string | null = null

export function isExplicitSwitchPending(
  providerName: string,
  modelId: string
): boolean {
  return pendingExplicitSwitch === autoStartKey(providerName, modelId)
}

function clearAutoStartFailure(providerName: string, modelId: string): void {
  autoStartFailures.delete(autoStartKey(providerName, modelId))
}

function recordAutoStartFailure(
  providerName: string,
  modelId: string,
  errorCode: string | null
): void {
  autoStartFailures.set(autoStartKey(providerName, modelId), {
    ts: Date.now(),
    terminal: errorCode != null && TERMINAL_LOAD_CODES.has(errorCode),
  })
  if (autoStartFailures.size > 200) autoStartFailures.clear()
}

/**
 * WS2: whether the automatic (effect-driven) start may attempt loading this
 * model. Returns false when the previous auto-start failed terminally (missing
 * model/binary — never auto-retried) or, for any other failure, while still
 * within the backoff window. A successful load (or an explicit user switch that
 * succeeds) clears the record. Explicit user-initiated switches do NOT call this.
 */
export function shouldAttemptAutoStart(
  providerName: string,
  modelId: string
): boolean {
  if (isExplicitSwitchPending(providerName, modelId)) return false
  // Stopped by hand: stays down until the user asks for it again.
  if (isStoppedByUser(providerName, modelId)) return false
  const prev = autoStartFailures.get(autoStartKey(providerName, modelId))
  if (!prev) return true
  if (prev.terminal) return false
  return Date.now() - prev.ts >= AUTO_START_BACKOFF_MS
}

function isStoppedByUser(providerName: string, modelId: string): boolean {
  return useAppState
    .getState()
    .userStoppedModels.includes(modelStopKey(providerName, modelId))
}

function clearUserStop(providerName: string, modelId: string): void {
  const { userStoppedModels, setUserStoppedModels } = useAppState.getState()
  const key = modelStopKey(providerName, modelId)
  if (userStoppedModels.includes(key)) {
    setUserStoppedModels(userStoppedModels.filter((k) => k !== key))
  }
}

/**
 * Stop every local model because the user asked to (the Stop button), and
 * remember which ones so {@link shouldAttemptAutoStart} leaves them down.
 * Without the record, ChatInput's auto-start loaded the model straight back
 * the moment a chat was on screen, and Stop looked like it did nothing. An
 * explicit switch — a pick in the dropdown, a Start, or a Send — clears it.
 */
export async function stopAllLocalModelsByUser(
  serviceHub: ServiceHub
): Promise<void> {
  const loaded = await Promise.all(
    localEngineProviders().map(async (provider) => {
      const models = await serviceHub
        .models()
        .getActiveModels(provider)
        .catch(() => [] as string[])
      return models.map((modelId) => modelStopKey(provider, modelId))
    })
  )
  // Recorded before the unload: an auto-start that fires while it runs must
  // already see the model as stopped.
  const { userStoppedModels, setUserStoppedModels } = useAppState.getState()
  setUserStoppedModels([...new Set([...userStoppedModels, ...loaded.flat()])])
  await serviceHub.models().stopAllModels()
  const { selectedProvider, selectedModel } = useModelProvider.getState()
  if (
    selectedModel &&
    loaded.flat().includes(modelStopKey(selectedProvider, selectedModel.id))
  ) {
    // Some engines return a failed UnloadResult instead of throwing, which
    // stopAllModels does not propagate. Confirm this provider actually stopped.
    const remaining = await serviceHub
      .models()
      .getActiveModels(selectedProvider)
      .catch(() => null)
    if (remaining && !remaining.includes(selectedModel.id)) {
      clearUnloadedSelection(selectedProvider, selectedModel.id)
    }
  }
}

function clearUnloadedSelection(providerName: string, modelId: string): void {
  const state = useModelProvider.getState()
  // An unload may finish after the user has already picked another model,
  // including the same id on another engine, or begun loading this one again.
  if (
    state.selectedProvider === providerName &&
    state.selectedModel?.id === modelId &&
    !isExplicitSwitchPending(providerName, modelId)
  ) {
    state.selectModelProvider('', '')
  }
}

/**
 * Point an empty composer back at a thread's own model before a Retry. A
 * failed load clears the selection (see {@link switchToModel}), and the chat
 * transport answers with whatever is selected, so the Retry under that very
 * failure had no model to try again. A model the user has picked since wins.
 */
export function selectThreadModelIfNone(
  model: { id: string; provider: string } | undefined
): void {
  const state = useModelProvider.getState()
  if (state.selectedModel || !model) return
  state.selectModelProvider(model.provider, model.id)
}

/**
 * A switch the user declined (it would have cut off running agents) puts the
 * selection back on the model the server serves — the caller may already
 * have shown the target as selected. A selection changed since is left be.
 */
function restoreServedSelection(providerName: string, modelId: string): void {
  const state = useModelProvider.getState()
  if (
    state.selectedProvider !== providerName ||
    state.selectedModel?.id !== modelId
  ) {
    return
  }
  const server = useLocalApiServer.getState()
  const served =
    server.lastServerModels?.[0] ?? server.defaultModelLocalApiServer ?? null
  if (served?.model) state.selectModelProvider(served.provider, served.model)
  else state.selectModelProvider('', '')
}

/**
 * Open agents stopped for a switch again once no switch is left in the
 * queue, so they start on the model that ends up served rather than on one a
 * later switch is about to replace.
 */
function reopenAgentsWhenSettled(agents: IntegrationAgent[]): void {
  void (async () => {
    while (activeSwitchPromise) {
      await activeSwitchPromise.catch(() => undefined)
    }
    const served = useLocalApiServer.getState().lastServerModels?.[0]
    if (!served?.model) {
      reportAgentsStopped(agents)
      return
    }
    await reopenAgentsAfterSwitch(agents, {
      modelId: served.model,
      providerName: served.provider,
    })
  })()
}

function clearFailedSelection(providerName: string, modelId: string): void {
  const state = useModelProvider.getState()
  // The user may have picked another model while this one was failing.
  if (
    state.selectedProvider === providerName &&
    state.selectedModel?.id === modelId
  ) {
    state.selectModelProvider('', '')
  }
}

function recordUserStop(providerName: string, modelId: string): void {
  const { userStoppedModels, setUserStoppedModels } = useAppState.getState()
  const key = modelStopKey(providerName, modelId)
  if (!userStoppedModels.includes(key)) {
    setUserStoppedModels([...userStoppedModels, key])
  }
}

/**
 * Unload one local model because the user asked to — the status dot in the
 * composer pill (ATO-530). Recorded like a Stop, so the auto-start leaves it
 * down until the user picks it again. Clear only the runtime selection after
 * a successful unload; the provider and its downloaded models stay registered.
 */
export async function unloadModelByUser(params: {
  modelId: string
  providerName: string
  serviceHub: ServiceHub
}): Promise<void> {
  const { modelId, providerName, serviceHub } = params
  recordUserStop(providerName, modelId)
  let active: string[] | null
  try {
    const result = await serviceHub.models().stopModel(modelId, providerName)
    if (result && !result.success) {
      throw new Error(result.error || `Failed to stop model '${modelId}'`)
    }
    clearUnloadedSelection(providerName, modelId)
  } finally {
    active = await serviceHub
      .models()
      .getActiveModels()
      .catch(() => null)
    if (active) syncActiveModelsFromEngines(active)
  }

  // Only an explicit, successful unload of the last model should close the
  // listener. A switch can temporarily leave the engines empty, too.
  if (active?.length !== 0 || !canStopAfterUnload()) return
  const otherModels = await Promise.all([
    hasResidentMediaModel(serviceHub.diffusion()),
    hasResidentEmbeddingModel(serviceHub.embedding()),
    hasResidentDecisionModel(serviceHub.decision()),
  ])
  if (!otherModels.some(Boolean) && canStopAfterUnload()) {
    await setLocalApiServerRunning(false)
  }
}

function canStopAfterUnload(): boolean {
  const { serverStatus, activeModels, loadingModel } = useAppState.getState()
  return (
    serverStatus === 'running' &&
    activeModels.length === 0 &&
    !loadingModel &&
    !activeSwitchPromise
  )
}

/**
 * The local load `doSwitchToModel` is running, so a Cancel can reach it.
 * Cloud switches load nothing and never set it.
 */
let currentLocalLoad: {
  modelId: string
  providerName: string
  cancelRequested: boolean
} | null = null

function cancelledLoadError(): Error & { code: string } {
  const error = new Error('The model load was cancelled.') as Error & {
    code: string
  }
  error.code = MODEL_LOAD_CANCELLED_CODE
  return error
}

/** Whether a switch ended because the user cancelled its load. */
export function isModelLoadCancelled(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { code } = error as { code?: unknown }
  return typeof code === 'string' && code === MODEL_LOAD_CANCELLED_CODE
}

function throwIfLoadCancelled(): void {
  if (currentLocalLoad?.cancelRequested) throw cancelledLoadError()
}

/**
 * Stop the local model load in flight (ATO-530). The model stays selected
 * but not loaded, recorded as a user stop so the composer's auto-start does
 * not load it straight back. The switch ends with a cancelled error, which
 * raises no failure anywhere.
 */
export async function cancelModelLoad(serviceHub: ServiceHub): Promise<void> {
  const load = currentLocalLoad
  if (!load || load.cancelRequested) return
  load.cancelRequested = true
  useAppState.getState().setLoadingModelCancelling(true)
  recordUserStop(load.providerName, load.modelId)
  // An engine that cannot stop its load finishes it; the switch then unloads
  // the model at its next step instead.
  await serviceHub
    .models()
    .cancelModelLoad(load.providerName, load.modelId)
    .catch((error) => {
      console.warn('[switchToModel] engine could not cancel the load:', error)
    })
}

/**
 * ATO-63: a failed load (e.g. MLX can't load `lfm2_moe`) raises a persistent
 * `model-load-error` toast. If the user then successfully starts the same model
 * through another backend (llama.cpp), the stale toast keeps hanging, making it
 * look as if nothing loaded. Clear both the toast and the stored error on every
 * successful load so the UI reflects reality.
 */
function clearModelLoadError() {
  toast.dismiss('model-load-error')
  useModelLoad.getState().setModelLoadError(undefined)
}

function syncModelSelection(
  providerName: string,
  modelId: string,
  updateThread = true
) {
  const serverState = useLocalApiServer.getState()

  useModelProvider.getState().selectModelProvider(providerName, modelId)

  serverState.setDefaultModelLocalApiServer({
    model: modelId,
    provider: providerName,
  })
  serverState.setLastServerModels([{ model: modelId, provider: providerName }])

  setLastUsedModel(providerName, modelId)

  if (updateThread) {
    useThreads.getState().updateCurrentThreadModel({ id: modelId, provider: providerName })
  }
}

async function isTargetModelAlreadyServing(params: {
  modelId: string
  providerName: string
  serviceHub: ServiceHub
}): Promise<boolean> {
  const { modelId, providerName, serviceHub } = params

  if (isLocalEngineProvider(providerName)) {
    const [serverRunning, providerActive, otherProviderActive] =
      await Promise.all([
        serviceHub.app().getServerStatus().catch(() => false),
        serviceHub.models().getActiveModels(providerName).catch(() => [] as string[]),
        Promise.all(
          localEngineProviders().filter(
            (provider) => provider !== providerName
          ).map((provider) =>
            serviceHub.models().getActiveModels(provider).catch(() => [] as string[])
          )
        ),
      ])

    return (
      serverRunning &&
      providerActive.length === 1 &&
      providerActive[0] === modelId &&
      otherProviderActive.every((models) => models.length === 0)
    )
  }

  // Cloud provider: already "serving" when the proxy is up, the UI active-model
  // pointer is on this cloud model, and no local engines are loaded.
  const [serverRunning, localEngineModels] = await Promise.all([
    serviceHub.app().getServerStatus().catch(() => false),
    Promise.all(
      localEngineProviders().map((provider) =>
        serviceHub.models().getActiveModels(provider).catch(() => [] as string[])
      )
    ),
  ])

  const activeUiModels = useAppState.getState().activeModels
  const noLocalLoaded = localEngineModels.every((models) => models.length === 0)

  return (
    serverRunning &&
    noLocalLoaded &&
    activeUiModels.length === 1 &&
    activeUiModels[0] === modelId
  )
}

/** The start a local switch shares with chat requests (see `lib/model-lifecycle.ts`). */
type LocalEngineStart = {
  /** A request's own start of the same model, already under way when the switch was asked for. */
  startUnderWay: Promise<void> | undefined
  /** Ends the shared start: without an error once the engine serves the model. */
  settle: (error?: unknown) => void
}

/**
 * Wait until no chat request holds a model that `stops` says this switch is
 * about to stop, or until the load is cancelled or superseded. Stopping it
 * would end that request without a reply.
 */
async function waitForRequestsOnModelsToStop(
  stops: (ref: ModelRef) => boolean,
  isAbandoned: () => boolean
): Promise<void> {
  if (!heldModels().some(stops)) return
  console.log(
    '[switchToModel] Waiting for chat requests on the models it stops to finish'
  )
  await waitForModelHolds(stops, isAbandoned)
}

/**
 * Unified model switching function.
 *
 * Ensures only one local model is ever running across both llamacpp and mlx,
 * restarts the Local API Server for the new model, and synchronises all
 * global UI state (dropdown selection, thread model, localStorage, etc.).
 *
 * Serialised: concurrent calls wait for the previous switch to finish so that
 * two callers cannot race against each other (e.g. dropdown + ChatInput effect).
 */
export async function switchToModel(params: {
  modelId: string
  providerName: string
  serviceHub: ServiceHub
  isAutoStart?: boolean
  updateCurrentThread?: boolean
}): Promise<void> {
  if (params.providerName === 'atomic-engine' && isDeepSeek1214(params.modelId)) {
    const models = useModelProvider.getState().getProviderByName(params.providerName)?.models ?? []
    const installed = findAtomicModel(models, params.modelId)
    if (installed) params = { ...params, modelId: installed.id }
  }
  if (params.providerName === 'splash') {
    const models = useModelProvider.getState().getProviderByName('splash')?.models ?? []
    const exact = findProviderModel(models, params.modelId)
    if (exact) params = { ...params, modelId: exact.id }
  }
  // Claim a slot in the queue. `mySeq` lets us detect if a newer switch was
  // enqueued behind us while we waited for earlier ones to finish.
  const mySeq = ++switchSeq
  const prior = activeSwitchPromise

  const isExplicit = !params.isAutoStart
  const explicitKey = autoStartKey(params.providerName, params.modelId)
  if (isExplicit) {
    pendingExplicitSwitch = explicitKey
    // Asking for the model again is what lifts a hand Stop.
    clearUserStop(params.providerName, params.modelId)
  }

  // A local target's start is shared from the moment it is asked for: a chat
  // request for this model made meanwhile (a send while it is still loading)
  // waits for this load instead of starting the model again beside it. It
  // settles as soon as the engine serves the model; a request's own start
  // already under way is waited for before this one loads.
  let engineStart: LocalEngineStart | undefined
  if (isLocalEngineProvider(params.providerName)) {
    const startUnderWay = pendingModelStart(params.providerName, params.modelId)
    let settle!: LocalEngineStart['settle']
    const started = new Promise<void>((resolve, reject) => {
      settle = (error?: unknown) =>
        error === undefined ? resolve() : reject(error)
    })
    shareModelStart(params.providerName, params.modelId, started)
    engineStart = { startUnderWay, settle }
  }

  const run = async (): Promise<void> => {
    // Supersession: another switch was requested after this one while we were
    // waiting our turn. That later request is the user's real intent, so drop
    // this stale load instead of spinning up an engine the next switch would
    // immediately tear down (root of the MLX-then-drop race on manual picks).
    if (mySeq !== switchSeq) {
      console.log(
        '[switchToModel] Superseded by a newer switch, skipping:',
        params.modelId,
        'provider:',
        params.providerName
      )
      return
    }

    if (await isTargetModelAlreadyServing(params)) {
      const activeModels = await params.serviceHub
        .models()
        .getActiveModels()
        .catch(() => [] as string[])

      useAppState.getState().setServerStatus('running')
      // getActiveModels() is local-engine only; preserve any cloud model that
      // is already "active" in the UI so re-selecting the same cloud target
      // does not wipe out the global active-model state.
      syncActiveModelsFromEngines(activeModels || [])
      syncModelSelection(
        params.providerName,
        params.modelId,
        params.updateCurrentThread
      )
      // WS2: the target is healthy — clear any prior auto-start failure record.
      clearAutoStartFailure(params.providerName, params.modelId)
      // ATO-63: the model is up — drop any stale "Failed to load" toast.
      clearModelLoadError()
      console.log(
        '[switchToModel] Target already active, skipping restart:',
        params.modelId,
        'provider:',
        params.providerName
      )
      return
    }

    // Agents Atomic Chat opened that run on another model are cut off by
    // this switch: the user is asked first. A no changes nothing; a yes stops
    // them now and opens them again once the new model is served.
    const switchKey = autoStartKey(params.providerName, params.modelId)
    if (declinedSwitch?.key === switchKey && mySeq <= declinedSwitch.seq) {
      throw cancelledLoadError()
    }
    const agents = await decideAgentsBeforeSwitch(params)
    if (agents.kind === 'declined') {
      declinedSwitch = { key: switchKey, seq: switchSeq }
      restoreServedSelection(params.providerName, params.modelId)
      throw cancelledLoadError()
    }
    // A switch asked for while the question was open owns the change; it
    // asks again for the agents that still run.
    if (mySeq !== switchSeq) return
    const restarted = agents.kind === 'restart' ? agents.agents : []
    if (restarted.length > 0) await stopAgentsForSwitch(restarted)

    try {
      await doSwitchToModel(params, () => mySeq !== switchSeq, engineStart)
    } catch (error) {
      // A failed load leaves nothing to chat with, so the composer goes back
      // to "Select Model" rather than showing the model that did not come
      // up. A cancel keeps its selection, and a switch requested after this
      // one owns the selection from here on.
      if (!isModelLoadCancelled(error) && mySeq === switchSeq) {
        clearFailedSelection(params.providerName, params.modelId)
      }
      if (restarted.length > 0) {
        // A newer switch took over: the agents open on what it serves.
        if (mySeq !== switchSeq) reopenAgentsWhenSettled(restarted)
        else reportAgentsStopped(restarted)
      }
      throw error
    }
    if (restarted.length > 0) reopenAgentsWhenSettled(restarted)
  }

  // Chain strictly after any in-flight/queued switch. A prior failure must not
  // break the chain, so swallow it and still run ours.
  const chained = (prior ?? Promise.resolve()).then(run, run)
  activeSwitchPromise = chained
  try {
    await chained
    // Already serving, superseded, or a cloud hop: whoever joined finds out
    // from the engine whether the model is there.
    engineStart?.settle()
  } catch (error) {
    engineStart?.settle(error ?? new Error('Model switch failed'))
    throw error
  } finally {
    // Only clear the tail if nobody chained after us; otherwise the later
    // switch owns the tail and must keep the queue intact.
    if (activeSwitchPromise === chained) {
      activeSwitchPromise = null
    }
    // A newer explicit switch owns the marker from here on.
    if (isExplicit && pendingExplicitSwitch === explicitKey) {
      pendingExplicitSwitch = null
    }
  }
}

// The engine needs a beat to settle before the proxy is pointed at it, but the
// previous blind 500ms sleep charged the full budget to every single switch.
// Wait the short floor, then return as soon as the engine reports the model.
const ENGINE_SETTLE_FLOOR_MS = 100
const ENGINE_SETTLE_BUDGET_MS = 500
const ENGINE_SETTLE_POLL_MS = 50

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function settleAfterLocalStart(
  serviceHub: ServiceHub,
  providerName: string,
  modelId: string
): Promise<void> {
  const deadline = Date.now() + ENGINE_SETTLE_BUDGET_MS
  await sleep(ENGINE_SETTLE_FLOOR_MS)

  for (;;) {
    const active = await serviceHub
      .models()
      .getActiveModels(providerName)
      .catch(() => [] as string[])
    if (active?.includes(modelId)) return
    if (Date.now() >= deadline) return
    await sleep(ENGINE_SETTLE_POLL_MS)
  }
}

/** How often a load waiting for the MLX engine install checks for a Cancel or a newer switch. */
const MLX_INSTALL_WAIT_POLL_MS = 250

/**
 * Wait for the MLX engine install running now, if any, until it settles or
 * `stop()` says the load is no longer wanted. Joins only an install already
 * running; a failed or cancelled one ends the wait like a finished one.
 */
async function waitForRunningMlxEngineInstall(
  stop: () => boolean
): Promise<void> {
  const install = pendingMlxEngineInstall()
  if (!install) return
  let timer: ReturnType<typeof setInterval> | undefined
  const stopped = new Promise<void>((resolve) => {
    timer = setInterval(() => {
      if (stop()) resolve()
    }, MLX_INSTALL_WAIT_POLL_MS)
  })
  try {
    await Promise.race([
      install.then(
        () => undefined,
        () => undefined
      ),
      stopped,
    ])
  } finally {
    clearInterval(timer)
  }
}

async function doSwitchToModel(
  params: {
    modelId: string
    providerName: string
    serviceHub: ServiceHub
    isAutoStart?: boolean
    updateCurrentThread?: boolean
  },
  /** A switch requested after this one is waiting behind it. */
  isSuperseded: () => boolean = () => false,
  /** The start this switch shares with chat requests; local targets only. */
  engineStart?: LocalEngineStart
): Promise<void> {
  const { modelId, providerName, serviceHub, isAutoStart } = params

  const { setServerStatus, setActiveModels, updateLoadingModel } =
    useAppState.getState()
  const serverState = useLocalApiServer.getState()

  // Capture whether the proxy was already up before step 2 tears it down. With
  // auto-start disabled we still keep a manually-started server alive across a
  // switch, but we never stand a new one up on our own for a local model.
  const wasServerRunning = useAppState.getState().serverStatus === 'running'

  const isLocal = isLocalEngineProvider(providerName)
  let loadStartTs = 0
  let modelConfig: LoadableModel | undefined

  // The :1337 proxy is only (re)started for cloud models, when the user opted
  // into auto-start, or when it was already running manually. When it will stay
  // down (local model + auto-start off + not running), never flip the status to
  // 'pending' — otherwise the Local API Server panel briefly renders a
  // "Starting Server" spinner before snapping back to 'stopped'.
  const shouldStartServer =
    !isLocal || serverState.enableOnStartup || wasServerRunning

  const startLocalApiServer = async (): Promise<void> => {
    let actualPort: number | undefined
    try {
      const startServerCall = window.core?.api?.startServer({
        host: serverState.serverHost,
        port: serverState.serverPort,
        prefix: serverState.apiPrefix,
        apiKey: serverState.apiKey,
        trustedHosts: serverState.trustedHosts,
        isCorsEnabled: serverState.corsEnabled,
        isVerboseEnabled: serverState.verboseLogs,
        proxyTimeout: serverState.proxyTimeout,
      }) as Promise<number> | undefined
      actualPort = startServerCall
        ? await taggedWithTimeout(
            startServerCall,
            SERVER_START_WATCHDOG_MS,
            'Timed out waiting for the Local API Server to start.'
          )
        : undefined
    } catch (startErr) {
      const msg =
        startErr instanceof Error ? startErr.message : String(startErr)
      if (!msg.includes('already running')) throw startErr
    }

    console.log('[switchToModel] Server started on port:', actualPort)

    if (actualPort && actualPort !== serverState.serverPort) {
      serverState.setServerPort(actualPort)
    }
    setServerStatus('running')
  }

  setServerStatus(shouldStartServer ? 'pending' : 'stopped')
  // ATO-535: a switch that has to tear a *running local engine* down first is
  // a restart, not a cold start — a different wait, and the status surface says
  // which of the two the user is looking at. `activeModels` also carries cloud
  // model ids (step 6 writes them), and those hold no engine, so the id is
  // matched back to its provider rather than merely counted.
  const localEngineWasServing = useAppState
    .getState()
    .activeModels.some(
      (active) =>
        active !== modelId &&
        useModelProvider
          .getState()
          .providers.some(
            (candidate) =>
              isLocalEngineProvider(candidate.provider) &&
              candidate.models?.some((model) => model.id === active)
          )
    )
  updateLoadingModel(true, {
    modelId,
    kind: localEngineWasServing ? 'restart' : 'start',
  })
  const { setLoadingModelProgress } = useAppState.getState()
  const load = isLocal ? { modelId, providerName, cancelRequested: false } : null
  currentLocalLoad = load
  let localEngineStarted = false
  console.log(
    '[switchToModel] Switching to model:',
    modelId,
    'provider:',
    providerName,
    isLocal ? '(local)' : '(cloud)'
  )

  try {
    // 0. MLX: a new model can land before the engine it runs on, which the
    //    installer does not carry. A load that finds that install running
    //    waits for it under the usual loading status rather than failing
    //    with BINARY_NOT_FOUND, before anything is torn down. A failed or
    //    cancelled install leaves the load to fail as before, with its
    //    Install; a Cancel or a newer switch ends the wait.
    if (providerName === 'mlx' && pendingMlxEngineInstall()) {
      setLoadingModelProgress({ kind: 'installingEngine' })
      await waitForRunningMlxEngineInstall(
        () => Boolean(load?.cancelRequested) || isSuperseded()
      )
      if (isSuperseded()) throw cancelledLoadError()
      throwIfLoadCancelled()
    }

    // 1. Stop every other local model (llamacpp + mlx) so only one model is
    //    ever "active" globally. For a local target the target engine's own
    //    copy is left alone: `startModel` short-circuits on an already-loaded
    //    model, so a switch whose only job is to drop a stray copy in another
    //    provider never kills a server that may be streaming right now.
    //    A chat request still waiting on, or reading from, a model about to
    //    be stopped is let finish first: stopping it under the request ended
    //    the turn without a reply. A Cancel or a newer switch ends the wait.
    const stopsModel = (ref: ModelRef) =>
      isLocalEngineProvider(ref.provider) &&
      (!isLocal ||
        (ref.provider === 'fastflowlm') === (providerName === 'fastflowlm')) &&
      !(isLocal && ref.provider === providerName && ref.modelId === modelId)
    if (heldModels().some(stopsModel)) {
      setLoadingModelProgress({ kind: 'unloadingPrevious' })
      await waitForRequestsOnModelsToStop(
        stopsModel,
        () => Boolean(load?.cancelRequested) || isSuperseded()
      )
      if (isSuperseded()) throw cancelledLoadError()
      throwIfLoadCancelled()
    }
    if (isLocal) {
      if (localEngineWasServing) {
        setLoadingModelProgress({ kind: 'unloadingPrevious' })
      }
      await serviceHub.models().stopAllModelsExcept(modelId, providerName)
      const stillActive = await serviceHub
        .models()
        .getActiveModels()
        .catch(() => [] as string[])
      setActiveModels(stillActive)
      console.log('[switchToModel] Other local models stopped')
    } else {
      await serviceHub.models().stopAllModels()
      setActiveModels([])
      console.log('[switchToModel] All local models stopped')
    }

    // 2. Stop the API server so we start it fresh with the new configuration —
    //    unless a chat request is going through it now (a cloud model's
    //    requests are proxied by it): restarting it would cut that request
    //    off. Step 5's start then finds it running, which it accepts, and the
    //    new configuration applies at the next restart.
    if (heldModels().some((ref) => !isLocalEngineProvider(ref.provider))) {
      console.log(
        '[switchToModel] Server left running: a chat request is going through it'
      )
    } else {
      try {
        await window.core?.api?.stopServer()
        console.log('[switchToModel] Server stopped')
      } catch {
        // Server may not have been running — that's fine
      }
    }
    throwIfLoadCancelled()

    // 3. Resolve the provider definition.
    const allProviders = useModelProvider.getState().providers
    const provider = allProviders.find((p) => p.provider === providerName)
    if (!provider) {
      throw new Error(`Provider '${providerName}' not found`)
    }
    modelConfig = provider.models?.find((m) => m.id === modelId) as
      | LoadableModel
      | undefined

    if (isLocal) {
      // 4a. Local branch — load the model into its engine. An out-of-memory
      //     failure is retried down a ladder (smaller context, then CPU)
      //     rather than surfaced as a dead end; see `planOomRetry`.
      //     A chat request that was already starting this model itself is
      //     let finish first; the load below then finds the model up instead
      //     of starting it a second time beside it. Its failure is its own:
      //     this load still runs, with the OOM ladder the request lacks.
      if (engineStart?.startUnderWay) {
        await engineStart.startUnderWay.catch(() => undefined)
        throwIfLoadCancelled()
      }
      loadStartTs = Date.now()
      modelConfig = await loadLocalModelWithOomRetry({
        serviceHub,
        providerName,
        modelId,
        onProgress: setLoadingModelProgress,
      })
      localEngineStarted = true
      // The load came back before a Cancel could stop it — an engine that
      // cannot cancel, or one that became ready first. The user still asked
      // for the model to be gone.
      if (load?.cancelRequested) {
        throw cancelledLoadError()
      }
      // Awaited rather than fired-and-forgotten: the event has to carry it,
      // and the read is a single IPC against an already-running process.
      const runtimeDevice = await readRuntimeDevice(modelId)
      // Cached so chat responses can name the executing backend without an
      // IPC on the response path.
      rememberExecBackend(modelId, execBackend(runtimeDevice))
      emitModelLoad('success', {
        modelId,
        providerName,
        durationMs: Date.now() - loadStartTs,
        model: modelConfig,
        isAutoStart,
        runtimeDevice,
      })
      console.log('[switchToModel] Local model started:', modelId)
      await settleAfterLocalStart(serviceHub, providerName, modelId)
      if (providerName === 'splash') {
        const fresh = await ExtensionManager.getInstance().getEngine('splash')?.get(modelId).catch(() => undefined)
        const store = useModelProvider.getState()
        const current = store.getProviderByName('splash')
        if (fresh && current) {
          store.updateProvider('splash', { models: current.models.map((model) =>
            model.id === modelId ? { ...model, capabilities: fresh.capabilities,
              contextLength: fresh.contextLength,
              reasoning: { supportsThinking: fresh.capabilities.includes('reasoning') },
            } : model
          ) })
        }
      }
      throwIfLoadCancelled()
      // The engine serves the model: a request waiting on this load may go
      // now, without waiting for the Local API Server and the bookkeeping.
      engineStart?.settle()
    } else {
      // 4b. Cloud branch — register the provider so the proxy can route
      //     requests for `modelId` to provider.base_url.
      //     Subscriptions (ChatGPT/Codex) carry no `api_key` by design — the
      //     bearer token lives in the Rust backend and the proxy attaches it
      //     itself — so they must pass this gate exactly like keyless
      //     self-hosted servers do. Mirrors `registerRemoteProvider` and
      //     `ensureRemoteProviderReady`.
      if (
        !provider.api_key &&
        !isKeylessRemoteProvider(provider) &&
        !isSubscriptionProvider(providerName)
      ) {
        throw new Error(
          `Provider '${providerName}' has no API key. Add one in Settings before selecting this model.`
        )
      }
      await registerRemoteProvider(provider)
      console.log('[switchToModel] Cloud provider registered:', providerName)
    }

    // 5. Start the Local API Server. It's a process-wide singleton (one
    //    proxy on serverState.serverPort shared by every provider), so a
    //    "Server is already running" rejection here just means some other
    //    switch/startup path already stood it up — not a load failure. This
    //    matters most on crash recovery (ATO-244): the model above may have
    //    just loaded successfully while a concurrent start-server call (e.g.
    //    from another in-flight switch) wins the race, and without this
    //    guard that benign race would surface as a spurious "Failed to load
    //    the model" toast on top of a model that is, in fact, running fine.
    //    Mirrors the same handling in hermes-agent.tsx.
    //
    //    Gating: the :1337 proxy is a user-facing surface, not a hard
    //    requirement for chatting with a *local* engine (llamacpp/mlx connect
    //    to their own port directly). So when the "Auto-start" toggle is off we
    //    leave it down for a local model — unless it was already running
    //    (manually started), in which case we bring it back up after step 2's
    //    stop. Cloud/remote models always need the proxy to route requests, so
    //    they start it regardless of the toggle (see `shouldStartServer`
    //    computed up front).
    if (shouldStartServer) {
      if (isLocal) setLoadingModelProgress({ kind: 'startingServer' })
      await startLocalApiServer()
      throwIfLoadCancelled()
    } else {
      // Local model + auto-start disabled + server wasn't running: keep the
      // Local API Server down. The local engine already serves this chat on
      // its own port; the :1337 proxy stays off until the user enables it.
      setServerStatus('stopped')
      console.log(
        '[switchToModel] Local API Server left stopped (auto-start disabled)'
      )
    }

    // 6. Publish active model(s). For local engines we query the engine; for
    //    cloud we mark the target model as the single active one so the UI
    //    reflects it (engine query would return empty).
    if (isLocal) {
      const active = await serviceHub.models().getActiveModels()
      throwIfLoadCancelled()
      setActiveModels(active || [])
    } else {
      setActiveModels([modelId])
    }

    // 7. Synchronise the rest of global state (dropdown, thread, localStorage).
    syncModelSelection(providerName, modelId, params.updateCurrentThread)

    // WS2: load succeeded — clear any prior auto-start failure record so the
    // model is eligible for automatic start again.
    clearAutoStartFailure(providerName, modelId)
    // ATO-63: a previous backend may have raised a persistent "Failed to load"
    // toast; this load succeeded, so dismiss it and clear the stored error.
    clearModelLoadError()
    console.log('[switchToModel] Global state synchronised')
  } catch (error) {
    const cancelled =
      isModelLoadCancelled(error) || Boolean(load?.cancelRequested)
    if (cancelled) {
      // Cancel remains available during post-load bookkeeping and server
      // startup, after the engine's own cancel tracker has already finished.
      if (localEngineStarted) {
        const stopped = await serviceHub.models().stopModel(modelId, providerName)
        if (stopped && !stopped.success) {
          throw new Error(stopped.error || `Failed to stop model '${modelId}'`)
        }
      }
      if (!wasServerRunning && shouldStartServer) {
        await window.core?.api?.stopServer()
      }
      console.log('[switchToModel] Load cancelled by the user:', modelId)
    } else {
      console.error('[switchToModel] Failed to switch model:', error)
    }
    if (wasServerRunning) {
      try {
        await startLocalApiServer()
        console.log(
          '[switchToModel] Restored Local API Server after switch failure'
        )
      } catch (restoreError) {
        console.error(
          '[switchToModel] Failed to restore Local API Server:',
          restoreError
        )
        useAppState.getState().setServerStatus('stopped')
      }
    } else {
      useAppState.getState().setServerStatus('stopped')
    }
    if (cancelled) {
      // The user's choice, not a failure: no auto-start backoff, telemetry,
      // crash report or toast. The stop record set by `cancelModelLoad` is
      // what keeps the model down.
      const active = await serviceHub
        .models()
        .getActiveModels()
        .catch(() => null)
      if (active) syncActiveModelsFromEngines(active)
      throw cancelledLoadError()
    }
    // WS2: record the failure so the auto-start effect doesn't re-loop on it —
    // terminal codes (missing model/binary) are never auto-retried; others back
    // off. Explicit user switches bypass `shouldAttemptAutoStart`, so a manual
    // retry is always possible.
    recordAutoStartFailure(providerName, modelId, toErrorObject(error).code ?? null)
    if (isLocal) {
      emitModelLoad('failed', {
        modelId,
        providerName,
        durationMs: loadStartTs ? Date.now() - loadStartTs : 0,
        model: modelConfig,
        error,
        isAutoStart,
      })
    }
    // ATO-113 / WS1.5: explicit Sentry capture at the model-load choke point with
    // the typed error_code + zero-PII tags (stderr tail is scrubbed by beforeSend).
    // Recoverable user/config conditions (missing file, unsupported projector) are
    // NOT crashes and are skipped, and repeats are throttled (model+code, 5-min
    // window) so a load crashloop cannot flood the crash channel.
    // A local engine's failure is reported by the core, to its own project and
    // with the engine's context, whoever asked for the load (core ADR
    // 2026-09-21-report-core-errors-to-its-own-sentry-project); reporting it here
    // too would count every such failure twice. Only cloud providers remain.
    {
      const err = toErrorObject(error)
      const haystack = err.details ?? err.message
      const settings = modelConfig?.settings
      const errorCode = err.code ?? null
      if (
        !isLocal &&
        !isRecoverableModelLoadCode(errorCode) &&
        shouldCaptureModelLoadSentry(modelId, errorCode)
      ) {
        captureHandledError(
          error,
          isOutOfMemoryError(err) ? 'fatal' : 'error',
          {
            feature: 'model_load',
            error_code: err.code ?? 'unknown',
            oom_subtype: oomSubtype(haystack),
            backend: isLocal
              ? loadBackendFromProvider(providerName)
              : providerName,
            model_id: normalizeModelId(modelId),
            quant: quantFromModelId(modelId),
            context_length:
              settingNum(settings, 'ctx_len') ??
              settingNum(settings, 'ctx_size'),
          },
          { stderr_tail: sanitizeStderrTail(haystack) }
        )
      }
    }
    reportModelLoadError(error, providerName, isAutoStart, modelId, serviceHub)
    throw error
  } finally {
    if (currentLocalLoad === load) currentLocalLoad = null
    useAppState.getState().updateLoadingModel(false)
  }
}

/**
 * Out-of-memory retry ladder (ATO-465).
 *
 * A load that ran out of memory used to be the end of the road: a toast
 * saying "pick a smaller model or reduce the context", and nothing tried
 * either. With fit off the ladder halves the context down to
 * {@link OOM_RETRY_CTX_FLOOR}, then sends the model to the CPU; each rung is
 * persisted on the model so the next launch starts from what worked. With
 * fit on the engine already sized the context, so the one thing worth
 * trying is a wider fit margin. Partial GPU offload is not a rung: the
 * layer count is only known to the engine, and fit covers that case.
 */
const OOM_RETRY_MAX_ATTEMPTS = 4
const OOM_RETRY_CTX_FLOOR = 4096
const OOM_RETRY_DEFAULT_FIT_TARGET_MIB = 1024

export type OomRetryStep =
  | { kind: 'ctx'; from: number; to: number }
  | { kind: 'ngl'; from: number; to: number }
  | { kind: 'fit_target'; from: number; to: number }

function modelSettingNumber(
  model:
    | { settings?: Record<string, { controller_props?: { value?: unknown } }> }
    | undefined,
  key: string
): number | undefined {
  const raw = model?.settings?.[key]?.controller_props?.value
  const n = typeof raw === 'string' ? Number(raw) : raw
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

function providerFitTargetMib(provider: ModelProvider): number {
  const raw = provider.settings?.find((s) => s.key === 'fit_target')
    ?.controller_props?.value
  const first = String(raw ?? '')
    .split(',')[0]
    .trim()
  const n = Number(first)
  return Number.isFinite(n) && n > 0 ? n : OOM_RETRY_DEFAULT_FIT_TARGET_MIB
}

/**
 * The next thing to try after an OOM, or `null` when the ladder is spent.
 * Pure: reads the provider as it is now, so a rung already taken is not
 * taken twice.
 */
export function planOomRetry(
  provider: ModelProvider,
  modelId: string,
  attempt: number
): OomRetryStep | null {
  const model = provider.models?.find((m) => m.id === modelId)
  if (readProviderFit(provider) === true) {
    // The engine chose the context; ask it to leave more room, once.
    if (attempt > 0) return null
    const from = providerFitTargetMib(provider)
    return { kind: 'fit_target', from, to: from * 2 }
  }
  const ctx = modelSettingNumber(model, 'ctx_len') ?? DEFAULT_CTX_LEN
  if (ctx > OOM_RETRY_CTX_FLOOR) {
    return {
      kind: 'ctx',
      from: ctx,
      to: Math.max(OOM_RETRY_CTX_FLOOR, Math.floor(ctx / 2)),
    }
  }
  const ngl = modelSettingNumber(model, 'ngl') ?? 100
  if (ngl !== 0) return { kind: 'ngl', from: ngl, to: 0 }
  return null
}

function applyOomRetryStep(
  serviceHub: ServiceHub,
  provider: ModelProvider,
  modelId: string,
  step: OomRetryStep
): void {
  const { updateProvider } = useModelProvider.getState()
  if (step.kind === 'fit_target') {
    const settings = (provider.settings ?? []).map((s) =>
      s.key === 'fit_target'
        ? {
            ...s,
            controller_props: { ...s.controller_props, value: String(step.to) },
          }
        : s
    )
    void serviceHub.providers().updateSettings(provider.provider, settings)
    updateProvider(provider.provider, { settings })
    return
  }
  const key = step.kind === 'ctx' ? 'ctx_len' : 'ngl'
  const models = (provider.models ?? []).map((m) =>
    m.id === modelId
      ? {
          ...m,
          settings: {
            ...m.settings,
            [key]: {
              ...(m.settings?.[key] ?? { key }),
              controller_props: {
                ...(m.settings?.[key]?.controller_props ?? {}),
                value: step.to,
              },
            },
          },
        }
      : m
  )
  updateProvider(provider.provider, { models: models as Model[] })
}

function emitModelLoadRetry(args: {
  modelId: string
  providerName: string
  attempt: number
  step: OomRetryStep
  outcome: 'retrying' | 'recovered' | 'exhausted'
  fitEnabled: boolean | null
}): void {
  try {
    queuedCapture('model_load_retry', {
      model_id: normalizeModelId(args.modelId),
      backend: loadBackendFromProvider(args.providerName),
      retry_attempt: args.attempt,
      retry_reason: 'oom',
      retry_step: args.step.kind,
      retry_outcome: args.outcome,
      fit_enabled: args.fitEnabled,
      ctx_before: args.step.kind === 'ctx' ? args.step.from : null,
      ctx_after: args.step.kind === 'ctx' ? args.step.to : null,
      ngl_before: args.step.kind === 'ngl' ? args.step.from : null,
      ngl_after: args.step.kind === 'ngl' ? args.step.to : null,
      fit_target_before: args.step.kind === 'fit_target' ? args.step.from : null,
      fit_target_after: args.step.kind === 'fit_target' ? args.step.to : null,
    })
  } catch (telemetryError) {
    console.debug('model_load_retry telemetry failed:', telemetryError)
  }
}

/**
 * Load a local model, walking the OOM ladder on each out-of-memory failure.
 * Resolves to the model as it was finally loaded (its settings may have
 * changed); rethrows the last error when the ladder is spent or the failure
 * is not memory.
 */
async function loadLocalModelWithOomRetry(args: {
  serviceHub: ServiceHub
  providerName: string
  modelId: string
  onProgress?: (progress: ModelLoadProgress) => void
}): Promise<LoadableModel | undefined> {
  const { serviceHub, providerName, modelId, onProgress } = args
  let lastStep: OomRetryStep | null = null
  for (let attempt = 0; attempt < OOM_RETRY_MAX_ATTEMPTS; attempt++) {
    const provider = useModelProvider
      .getState()
      .providers.find((p) => p.provider === providerName)
    if (!provider) throw new Error(`Provider '${providerName}' not found`)
    const fitEnabled = readProviderFit(provider)
    const retry = lastStep?.kind
    try {
      const load = serviceHub.models().startModel(provider, modelId, true, {
        onStage: (stage) =>
          onProgress?.(
            stage.kind === 'startingEngine'
              ? { ...stage, stage: knownLoadStage(stage.stage), retry }
              : { ...stage, retry }
          ),
      })
      const message = `Timed out waiting for model "${modelId}" to finish loading.`
      if (providerName === 'atomic-engine') {
        await withDraftWatchdog((watch) => {
          watch(serviceHub, modelId)
          return load
        }, message, LOCAL_API_SERVER_START_TIMEOUT_CODE)
      } else {
        await taggedWithTimeout(
          load,
          loadWatchdogMs(providerName, MODEL_LOAD_WATCHDOG_MS),
          message
        )
      }
      if (lastStep) {
        emitModelLoadRetry({
          modelId,
          providerName,
          attempt,
          step: lastStep,
          outcome: 'recovered',
          fitEnabled,
        })
        toast.info(i18n.t('model-errors:oomRetryRecoveredTitle'), {
          id: `oom-retry-${providerName}-${modelId}`,
          description:
            lastStep.kind === 'ctx'
              ? i18n.t('model-errors:oomRetryRecoveredContext', {
                  context: lastStep.to,
                })
              : lastStep.kind === 'ngl'
                ? i18n.t('model-errors:oomRetryRecoveredCpu')
                : i18n.t('model-errors:oomRetryRecoveredFit'),
        })
      }
      return provider.models?.find((m) => m.id === modelId) as
        | LoadableModel
        | undefined
    } catch (error) {
      if (isModelLoadCancelled(error)) throw error
      if (!isOutOfMemoryError(toErrorObject(error))) throw error
      // A managed engine's context is a setting of its provider, which the core reads; the ladder
      // changes the model's `ctx_len` and `ngl`, which no managed engine reads, so it would only
      // repeat the same load. Its failure is shown at once, with the reason and the logs (change
      // add-sglang-runtime, design D7). A load the user cancelled still ends as cancelled.
      throwIfLoadCancelled()
      if (isManagedProvider(providerName)) throw error
      const step =
        attempt < OOM_RETRY_MAX_ATTEMPTS - 1
          ? planOomRetry(provider, modelId, attempt)
          : null
      if (!step) {
        if (lastStep) {
          emitModelLoadRetry({
            modelId,
            providerName,
            attempt,
            step: lastStep,
            outcome: 'exhausted',
            fitEnabled,
          })
        }
        throw error
      }
      console.warn(
        `[switchToModel] ${modelId} ran out of memory; retrying with ${step.kind} ${step.from} → ${step.to}`
      )
      applyOomRetryStep(serviceHub, provider, modelId, step)
      // Said at once: the next attempt reports its own steps only once the
      // engine reaches them.
      onProgress?.({
        kind: 'loadingWeights',
        cachedFraction: null,
        retry: step.kind,
      })
      emitModelLoadRetry({
        modelId,
        providerName,
        attempt: attempt + 1,
        step,
        outcome: 'retrying',
        fitEnabled,
      })
      lastStep = step
    }
  }
  return undefined
}

const OOM_CODES = new Set(['OUT_OF_MEMORY', 'OutOfMemory', 'OOM'])

const OOM_MESSAGE_PATTERNS = [
  'out of memory',
  'insufficient memory',
  'failed to allocate',
  'erroroutofdevicememory',
  'kiogpucommandbuffercallbackerroroutofmemory',
  'cuda_error_out_of_memory',
  'requires more ram',
]

function toErrorObject(error: unknown): ErrorObject {
  if (error && typeof error === 'object') {
    const candidate = error as Partial<ErrorObject> & { toString?: () => string }
    const message =
      typeof candidate.message === 'string' && candidate.message.length > 0
        ? candidate.message
        : (candidate.toString?.() ?? 'Unknown error')
    return {
      code: typeof candidate.code === 'string' ? candidate.code : undefined,
      message,
      details:
        typeof candidate.details === 'string' ? candidate.details : undefined,
    }
  }
  return { message: String(error ?? 'Unknown error') }
}

/** Longest reason we keep inline before it counts as a log, not a sentence. */
const MAX_SUMMARY_LENGTH = 200
/** The tail holds the crash; anything earlier is startup noise. */
const MAX_DETAILS_LENGTH = 20_000

/** `formatLoadError` appends the engine error code as a ` [CODE]` suffix. */
function stripErrorCodeSuffix(message: string): string {
  return message.replace(/\s*\[[A-Z0-9_]+\]\s*$/, '')
}

function clampDetails(details: string): string {
  if (details.length <= MAX_DETAILS_LENGTH) return details
  return `…\n${details.slice(details.length - MAX_DETAILS_LENGTH)}`
}

/**
 * The llama.cpp extensions hand us `"<one-line reason>\n<raw engine output>"`
 * (see `formatLoadError`), which the toast used to print verbatim — a screenful
 * of GGML backtrace hiding the sentence that mattered. Split it back apart so
 * the toast can show the reason and hide the log behind a toggle.
 */
export function splitModelLoadError(err: ErrorObject): {
  summary: string
  details?: string
} {
  const raw = stripErrorCodeSuffix((err.message ?? '').trim()).trim()
  const newlineAt = raw.indexOf('\n')
  const head = (newlineAt === -1 ? raw : raw.slice(0, newlineAt)).trim()
  const tail = newlineAt === -1 ? '' : raw.slice(newlineAt + 1).trim()
  // The core's `atomic-core-diag {json}` line is for telemetry, not for people.
  const details =
    stripLoadDiag(err.details?.trim())?.trim() ||
    stripLoadDiag(tail)?.trim() ||
    undefined

  if (head.length <= MAX_SUMMARY_LENGTH) {
    return { summary: head, details: details && clampDetails(details) }
  }

  // One unbroken wall of text: keep a readable opening and demote the rest.
  const cut = head.lastIndexOf(' ', MAX_SUMMARY_LENGTH)
  return {
    summary: `${head.slice(0, cut > 0 ? cut : MAX_SUMMARY_LENGTH).trim()}…`,
    details: clampDetails(details ? `${head}\n\n${details}` : head),
  }
}

function isOutOfMemoryError(err: ErrorObject): boolean {
  if (err.code && OOM_CODES.has(err.code)) return true
  const haystack = `${err.message ?? ''} ${err.details ?? ''}`.toLowerCase()
  return OOM_MESSAGE_PATTERNS.some((pattern) => haystack.includes(pattern))
}

// The two on-device llama.cpp engines are interchangeable for most models, so
// when one rejects a model we can point the user at the other. `llamacpp` is the
// turboquant fork; `llamacpp-upstream` is stock llama.cpp. The turboquant engine
// only ships on macOS, so it's only a valid suggestion there — and only when
// the user hasn't deactivated it (it ships disabled on fresh installs).
function alternateLocalBackend(providerName?: string): string | undefined {
  if (providerName === 'llamacpp') return getProviderTitle('llamacpp-upstream')
  // MLX is macOS-only and its arch support is welded to the bundled sidecar,
  // so a brand-new architecture lands here well before the backend is bumped
  // (issue #250). The GGUF build of the same model runs on llama.cpp today —
  // say so, instead of leaving "update the app" as the only advice.
  if (providerName === 'mlx') return getProviderTitle('llamacpp-upstream')
  if (providerName === 'llamacpp-upstream') {
    const fork = useModelProvider.getState().getProviderByName('llamacpp')
    return IS_MACOS && fork?.active !== false
      ? getProviderTitle('llamacpp')
      : undefined
  }
  return undefined
}

/**
 * Build the description for an "unsupported by this backend" toast, naming the
 * current backend and (when available) the backend to switch to. Falls back to
 * a no-alternative variant on platforms that ship a single engine.
 */
function unsupportedDescription(
  t: typeof i18n.t,
  baseKey: 'multimodalUnsupported' | 'archNotSupported',
  providerName?: string
): string {
  const backend = providerName ? getProviderTitle(providerName) : undefined
  const alternative = alternateLocalBackend(providerName)
  if (backend && alternative) {
    return t(`model-errors:${baseKey}Description`, { backend, alternative })
  }
  return t(`model-errors:${baseKey}DescriptionNoAlt`, {
    backend: backend ?? t('model-errors:currentBackendFallback'),
  })
}

/**
 * What to tell the user about a failed model load: one sentence saying what
 * went wrong, and where the copy has one, the next thing to try. `details`
 * carries the raw engine output for the "Show details" toggle.
 *
 * Pure, and separate from the toast, because the compact picker status and the
 * standard failure toast must classify the same engine error the same way.
 */
/** A fix a load failure offers; the toast and the status strip run it. */
export type ModelLoadFailureAction = {
  kind: 'install-mlx-engine'
  label: string
}

export type ModelLoadFailure = {
  title: string
  description: string
  details?: string
  /** The user has to act before this can succeed, so the toast never expires. */
  persistent: boolean
  action?: ModelLoadFailureAction
}

/** The core's compatibility verdict, carried as JSON in the refusal's `details`. */
type CompatibilityRefusal = {
  outcome?: string
  min_prism_build?: number
  replacement?: string
  reason?: string
}

function parseCompatibilityRefusal(details: string | undefined): CompatibilityRefusal {
  if (!details) return {}
  try {
    const parsed: unknown = JSON.parse(details)
    return parsed && typeof parsed === 'object' ? (parsed as CompatibilityRefusal) : {}
  } catch {
    return {}
  }
}

/**
 * `MODEL_ENGINE_INCOMPATIBLE` / `MODEL_FORMAT_LEGACY`: the core refused the
 * file before starting any engine. Say which engine (or which file) it needs.
 */
function describeCompatibilityRefusal(
  t: typeof i18n.t,
  err: ErrorObject
): ModelLoadFailure {
  const verdict = parseCompatibilityRefusal(err.details)
  const engine = getProviderTitle('atomic-prism')
  const details = verdict.reason ?? err.message
  if (err.code === 'MODEL_FORMAT_LEGACY') {
    return {
      title: t('model-errors:formatLegacyTitle'),
      description: verdict.replacement
        ? t('model-errors:formatLegacyDescription', {
            replacement: verdict.replacement,
          })
        : t('model-errors:formatLegacyDescriptionNoReplacement'),
      details,
      persistent: true,
    }
  }
  if (verdict.outcome === 'engine_update_required') {
    return {
      title: t('model-errors:engineUpdateRequiredTitle', { engine }),
      description: t('model-errors:engineUpdateRequiredDescription', {
        engine,
        build: verdict.min_prism_build ?? '',
      }),
      details,
      persistent: true,
    }
  }
  if (verdict.outcome === 'unsupported') {
    return {
      title: t('model-errors:engineUnsupportedTitle'),
      description: t('model-errors:engineUnsupportedDescription'),
      details,
      persistent: true,
    }
  }
  return {
    title: t('model-errors:engineRequiredTitle', { engine }),
    description: t('model-errors:engineRequiredDescription', { engine }),
    details,
    persistent: true,
  }
}

export function describeModelLoadFailure(
  rawError: unknown,
  providerName?: string
): ModelLoadFailure {
  const err = toErrorObject(rawError)
  const t = i18n.t.bind(i18n)

  const simple = (
    key: string,
    persistent = false
  ): ModelLoadFailure => ({
    title: t(`model-errors:${key}Title`),
    description: t(`model-errors:${key}Description`),
    persistent,
  })

  if (err.code === LOCAL_API_SERVER_START_TIMEOUT_CODE) {
    return simple('startupTimedOut')
  }
  // The installer does not carry MLX: a Mac that never installed its engine
  // (one updated from a release that bundled it included) gets it on the
  // first load, one download, then the same load again.
  if (err.code === 'BINARY_NOT_FOUND' && providerName === 'mlx') {
    return {
      ...simple('mlxEngineMissing', true),
      action: {
        kind: 'install-mlx-engine',
        label: t('model-errors:mlxEngineMissingAction'),
      },
    }
  }
  if (isOutOfMemoryError(err)) {
    // The copy is generic; the engine's own words — which allocation failed
    // and how much was free, or a KV cache shorter than the context — stay one
    // click away, the sentence first and the log under it.
    const { summary, details } = splitModelLoadError(err)
    const raw = [summary, details].filter(Boolean).join('\n\n')
    return {
      ...simple('outOfMemory', true),
      details: raw ? clampDetails(raw) : undefined,
    }
  }
  // ATO-121: map well-classified engine errors to an actionable message + hint
  // instead of the opaque generic "unexpected error". The codes come from the
  // Rust plugins' `LlamacppError` (from_stderr / from_exit_status).
  if (err.code === 'MULTIMODAL_PROJECTOR_LOAD_FAILED') {
    return {
      title: t('model-errors:multimodalUnsupportedTitle'),
      description: unsupportedDescription(
        t,
        'multimodalUnsupported',
        providerName
      ),
      persistent: false,
    }
  }
  if (err.code === 'MODEL_ARCH_NOT_SUPPORTED') {
    // The backend names the architecture it choked on, which is the one thing
    // a bug report needs. Keep it one click away instead of dropping it.
    return {
      title: t('model-errors:archNotSupportedTitle'),
      description: unsupportedDescription(t, 'archNotSupported', providerName),
      details: splitModelLoadError(err).details,
      persistent: false,
    }
  }
  if (err.code === 'MODEL_FILE_NOT_FOUND') {
    return simple('modelFileMissing')
  }
  // ATO-549: the core will not stop an image or video job to load a chat
  // model. Its message says what is generating and how to free the GPU.
  if (err.code === 'GPU_BUSY') {
    const { summary, details } = splitModelLoadError(err)
    return {
      title: t('model-errors:gpuBusyTitle'),
      description: summary,
      details,
      persistent: false,
    }
  }
  // A shard set missing members is an incomplete download by another name, and
  // the remedy the corrupt-file copy already gives — delete and download again —
  // is exactly right for it.
  if (
    err.code === 'MODEL_FILE_CORRUPT' ||
    err.code === 'MODEL_SHARDS_INCOMPLETE'
  ) {
    return simple('modelFileCorrupt')
  }
  // ATO-190: the bundled macOS engine links a Metal symbol absent on older
  // macOS (e.g. Catalina), so the binary fails to load. Tell the user their
  // OS is too old instead of showing a generic crash.
  if (err.code === 'OS_VERSION_UNSUPPORTED') {
    return simple('osVersionUnsupported', true)
  }
  // ATO-185: the host CPU lacks the AVX instruction set the bundled engine
  // requires; loading would otherwise crash with a silent SIGILL surfaced as
  // the opaque LLAMA_CPP_PROCESS_ERROR. Tell the user plainly that their CPU
  // is unsupported instead.
  if (err.code === 'CPU_NO_AVX') {
    return simple('cpuNoAvx')
  }
  if (err.code === 'MODEL_ENGINE_INCOMPATIBLE' || err.code === 'MODEL_FORMAT_LEGACY') {
    return describeCompatibilityRefusal(t, err)
  }

  const { summary, details } = splitModelLoadError(err)
  return {
    title: t('model-errors:modelLoadFailedTitle'),
    description: t('model-errors:modelLoadFailedDescription', {
      message: summary,
    }).trim(),
    details,
    persistent: false,
  }
}

/**
 * A load's "Install" when MLX has no engine: the core installs it (one
 * download however often it is asked), then the same model loads again. A
 * failed install says so with a "Retry" that does both again; a cancelled one
 * says nothing.
 */
export async function installMlxEngineAndLoad(params: {
  modelId: string
  providerName: string
  serviceHub: ServiceHub
}): Promise<void> {
  try {
    await installMlxEngine()
  } catch (error) {
    if (!isMlxEngineInstallCancelled(error)) {
      reportMlxEngineInstallFailure(error, () =>
        installMlxEngineAndLoad(params)
      )
    }
    return
  }
  // The switch reports its own failure.
  await switchToModel(params).catch(() => {})
}

/** Run the fix a load failure offers for `params`' model. */
export function runModelLoadFailureAction(
  action: ModelLoadFailureAction,
  params: { modelId: string; providerName: string; serviceHub: ServiceHub }
): Promise<void> {
  switch (action.kind) {
    case 'install-mlx-engine':
      return installMlxEngineAndLoad(params)
  }
}

/**
 * Surface a user-visible banner when a model fails to load.
 * OOM errors get a persistent toast so the user cannot miss them.
 */
function reportModelLoadError(
  rawError: unknown,
  providerName?: string,
  _isAutoStart?: boolean,
  modelId?: string,
  serviceHub?: ServiceHub
): void {
  const err = toErrorObject(rawError)
  useModelLoad.getState().setModelLoadError(err, modelId)

  const failure = describeModelLoadFailure(err, providerName)
  const { action } = failure

  showModelLoadErrorToast({
    title: failure.title,
    description: failure.description,
    details: failure.details,
    duration: failure.persistent ? Infinity : 10000,
    action:
      action && providerName && modelId && serviceHub
        ? {
            label: action.label,
            onClick: () =>
              void runModelLoadFailureAction(action, {
                modelId,
                providerName,
                serviceHub,
              }),
          }
        : undefined,
  })
}
