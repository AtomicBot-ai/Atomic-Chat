import { streamChat } from '../../shared/streamChat'
import {
  AIEngine,
  type chatCompletion,
  type chatCompletionRequest,
  type modelInfo,
  type SessionInfo,
  type UnloadResult,
} from '@janhq/core'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import {
  createCoreRuntime,
  describeCoreError,
} from '../../shared/atomicCoreRuntime'
import {
  createCoreSettingsSync,
  type PersistedSetting,
} from '../../shared/atomicCoreSettingsSync'
import { LoadCancelTracker, toLoadError } from '../../shared/loadCancel'
import settings from '../settings.json'

const provider = 'atomic-engine'
interface Installed {
  id: string
  name: string
  path: string
  sizeBytes: number
  contextLength: number
  capabilities: { tools: boolean; vision: boolean; reasoning: boolean }
}
const check = (id?: string) =>
  invoke<{ supported_host: boolean; models: Installed[] }>('atomic_core_call', {
    method: 'POST',
    path: '/models/atomic-engine/check',
    body: id ? { model_id: id } : {},
  })

export default class AtomicEngineExtension extends AIEngine {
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
  private unlisten?: () => void
  override async onLoad() {
    super.onLoad()
    await this.registerSettings(structuredClone(settings) as never)
    this.unlisten = await listen<{ provider: string }>(
      'atomic-core://settings:changed',
      ({ payload }) => {
        if (payload.provider === provider)
          void this.coreSettings.mirror().catch(console.warn)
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
  private visibilityCheck?: Promise<boolean>
  refreshVisibility() {
    this.visibilityCheck ??= this.checkAvailability().finally(() => {
      this.visibilityCheck = undefined
    })
    return this.visibilityCheck
  }
  private async checkAvailability() {
    try {
      const catalog = await this.core.engineBuildCatalog(provider)
      this.visible = !!(catalog.active || catalog.host_backend_id)
      this.known = true
    } catch {
      this.visible = false
    }
    return this.visible
  }
  private describe(m: Installed): modelInfo {
    return {
      id: m.id,
      name: m.name,
      path: m.path,
      sizeBytes: m.sizeBytes,
      contextLength: m.contextLength,
      providerId: provider,
      port: 0,
      capabilities: ['tools', 'vision', 'reasoning'].filter(
        (k) => m.capabilities[k as keyof Installed['capabilities']]
      ),
    }
  }
  override async list() {
    return (await check()).models.map((m) => this.describe(m))
  }
  override async get(id: string) {
    const m = (await check(id)).models[0]
    return m ? this.describe(m) : undefined
  }
  async getMaxCtxTrain(id: string) {
    return (await check(id)).models[0]?.contextLength
  }
  override async isToolSupported(id: string) {
    return (await check(id)).models[0]?.capabilities.tools ?? false
  }
  override async getReasoningControls(id: string) {
    return {
      supportsThinking:
        (await check(id)).models[0]?.capabilities.reasoning ?? false,
    }
  }
  syncSettings() {
    return this.coreSettings.ensureReady()
  }

  override async load(
    id: string,
    settings?: Record<string, unknown>,
    _embedding?: boolean,
    bypassAutoUnload?: boolean
  ): Promise<SessionInfo> {
    return this.loadCancel.track(id, async () => {
      try {
        await this.syncSettings()
        this.loadCancel.throwIfCancelled(id)
        const { mmproj_path, ...session } = await this.loadCancel.loadInCore(
          id,
          () => this.core.load(id, { settings, bypassAutoUnload })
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
    if (!session)
      throw new Error('The Atomic Engine model is no longer loaded.')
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
        body?.error?.message ??
          `Atomic Engine request failed (${response.status}).`
      )
    }
    return request.stream
      ? streamChat(response)
      : ((await response.json()) as chatCompletion)
  }

  override async delete() {
    throw new Error('Remove shared GGUF weights from their Model Hub card.')
  }
  override async update() {
    throw new Error('Atomic Engine uses the shared GGUF model metadata.')
  }
  override async import() {
    throw new Error('Download the supported GGUF from its Model Hub card.')
  }
  override async abortImport() {}
}
