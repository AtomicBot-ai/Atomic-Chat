import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import {
  AIEngine,
  type chatCompletion,
  type chatCompletionRequest,
  type modelInfo,
  type SessionInfo,
  type UnloadResult,
} from '@janhq/core'
import {
  createCoreRuntime,
  describeCoreError,
  isCoreError,
} from '../../shared/atomicCoreRuntime'
import {
  createCoreSettingsSync,
  type PersistedSetting,
} from '../../shared/atomicCoreSettingsSync'
import { LoadCancelTracker, toLoadError } from '../../shared/loadCancel'
import { streamChat } from '../../shared/streamChat'
import settings from '../settings.json'

const provider = 'splash'

interface Capabilities {
  tools: boolean
  reasoning: boolean
  vision: boolean
  contextPlan?: { maxCtx: number }
  maxCtxTrain?: number
}

interface Binding {
  model_id: string
  variant_id?: string
  launch_id?: string
  owner: { provider?: string; model_id: string }
}

export default class SplashExtension extends AIEngine {
  readonly provider = provider
  readonly providerId = provider
  private readonly core = createCoreRuntime(provider, invoke)
  private readonly loadCancel = new LoadCancelTracker(this.core, console.warn)
  private readonly coreSettings = createCoreSettingsSync({
    core: this.core,
    readSettings: async () =>
      (await this.getSettings()) as unknown as PersistedSetting[],
    writeSettings: (values) => this.updateSettings(values as never),
    setMirroring: () => {},
  })
  private visible = false
  private known = false
  private reason: string | null = null
  private probe?: Promise<boolean>
  private unlisten?: () => void

  override async onLoad() {
    super.onLoad()
    await this.registerSettings(structuredClone(settings) as never)
    this.unlisten = await listen<{ provider: string }>(
      'atomic-core://settings:changed',
      ({ payload }) => {
        if (payload.provider === provider) {
          void this.coreSettings.mirror().catch(console.warn)
        }
      }
    )
    void this.refreshVisibility()
  }

  onUnload() {
    this.unlisten?.()
  }

  isHidden() {
    return !this.visible
  }

  visibilityKnown() {
    return this.known
  }

  visibilityReason() {
    return this.reason
  }

  refreshVisibility(): Promise<boolean> {
    this.probe ??= this.checkAvailability().finally(() => {
      this.probe = undefined
    })
    return this.probe
  }

  private async checkAvailability() {
    try {
      const catalog = await this.core.engineBuildCatalog(provider)
      this.visible = Boolean(catalog.active || catalog.host_backend_id)
      this.reason = this.visible
        ? null
        : (catalog.host_reason ?? catalog.manifest_error)
      this.known = true
    } catch (error) {
      if (
        isCoreError(error) &&
        ['INVALID_ARGUMENT', 'NOT_FOUND', 'PROVIDER_NOT_FOUND'].includes(
          error.code
        )
      ) {
        this.visible = false
        this.reason = 'Update Atomic Chat to use Splash.'
        this.known = true
      } else {
        console.warn(describeCoreError(error))
      }
    }
    return this.visible
  }

  private async bindings() {
    const snapshot = await invoke<{ splash_bindings?: Binding[] }>(
      'atomic_core_call',
      {
        method: 'GET',
        path: '/snapshot',
        body: null,
      }
    )
    return snapshot.splash_bindings ?? []
  }

  private capabilities(id: string) {
    return invoke<Capabilities>('atomic_core_call', {
      method: 'GET',
      path: `/models/${provider}/${encodeURIComponent(id)}/capabilities`,
      body: null,
    })
  }

  private async describe(binding: Binding): Promise<modelInfo> {
    const id = binding.launch_id ?? binding.model_id
    const caps = await this.capabilities(id).catch(() => undefined)
    return {
      id,
      name: binding.variant_id
        ? `${binding.owner.model_id} · ${binding.variant_id}`
        : binding.owner.model_id,
      providerId: provider,
      path: '',
      port: 0,
      sizeBytes: 0,
      splash: binding,
      contextLength: caps?.contextPlan?.maxCtx,
      capabilities: [
        ...(caps?.tools ? ['tools'] : []),
        ...(caps?.reasoning ? ['reasoning'] : []),
        ...(caps?.vision ? ['vision'] : []),
      ],
    }
  }

  override async get(id: string) {
    const bindings = await this.bindings()
    const exact = bindings.find(({ launch_id }) => launch_id === id)
    if (exact) return this.describe(exact)
    const matching = bindings.filter(({ model_id }) => model_id === id)
    return matching.length === 1 ? this.describe(matching[0]) : undefined
  }

  override async list() {
    return Promise.all(
      (await this.bindings()).map((binding) => this.describe(binding))
    )
  }

  async getMaxCtxTrain(id: string) {
    const caps = await this.capabilities(id)
    return caps.contextPlan?.maxCtx ?? caps.maxCtxTrain
  }

  override async isToolSupported(id: string) {
    return (await this.capabilities(id)).tools
  }

  override async getReasoningControls(id: string) {
    return { supportsThinking: (await this.capabilities(id)).reasoning }
  }

  override async load(
    id: string,
    settings?: Record<string, unknown>,
    isEmbedding?: boolean,
    bypassAutoUnload?: boolean
  ): Promise<SessionInfo> {
    return this.loadCancel.track(id, async () => {
      try {
        await this.coreSettings.ensureReady()
        this.loadCancel.throwIfCancelled(id)
        const { mmproj_path, ...session } = await this.loadCancel.loadInCore(
          id,
          () => this.core.load(id, { settings, isEmbedding, bypassAutoUnload })
        )
        return { ...session, ...(mmproj_path ? { mmproj_path } : {}) }
      } catch (error) {
        throw toLoadError(error)
      }
    })
  }

  override cancelLoad(id: string) {
    return this.loadCancel.cancelLoad(id)
  }

  override getLoadedModels() {
    return this.core.getLoadedModels()
  }

  override async unload(id: string): Promise<UnloadResult> {
    try {
      return await this.core.unload(id)
    } catch (error) {
      return { success: false, error: describeCoreError(error) }
    }
  }

  override async chat(request: chatCompletionRequest, abort?: AbortController) {
    const session = await this.core.findSession(request.model)
    if (!session) throw new Error('The Splash model is no longer loaded.')
    const response = await fetch(
      `http://localhost:${session.port}/v1/chat/completions`,
      {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${session.api_key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(request),
        signal: abort?.signal,
      }
    )
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      throw new Error(
        body?.error?.message ?? `Splash request failed (${response.status}).`
      )
    }
    return request.stream
      ? streamChat(response)
      : ((await response.json()) as chatCompletion)
  }

  override async delete() {
    throw new Error('Manage Splash bindings from their Model Hub card.')
  }

  override async update() {
    throw new Error('Splash model metadata comes from its binding.')
  }

  override async import() {
    throw new Error('Use the Model Hub to import a Splash source set.')
  }

  override async abortImport() {}
}
