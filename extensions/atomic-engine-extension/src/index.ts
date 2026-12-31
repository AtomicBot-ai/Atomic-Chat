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
  loadDownloadProxy,
  modelIdsMatch,
} from '../../shared/atomicCoreRuntime'
import {
  createCoreSettingsSync,
  type PersistedSetting,
} from '../../shared/atomicCoreSettingsSync'
import { LoadCancelTracker, toLoadError } from '../../shared/loadCancel'
import { findAtomicModel, hasR2, isDeepSeek1214, requiresR2 } from './deepseek'
import settings from '../settings.json'

const provider = 'atomic-engine'
interface Installed {
  id: string
  name: string
  path: string
  sizeBytes: number
  contextLength: number
  runtime?: string
  r2Available?: boolean
  capabilities: {
    tools: boolean
    vision: boolean
    reasoning: boolean
    dspark?: boolean
  }
}
// The same GGUF can be served by builds with different tool parsers.
const supportsTools = (model?: Installed) => model?.capabilities.tools === true

const check = (id?: string) =>
  invoke<{ supported_host: boolean; models: Installed[] }>('atomic_core_call', {
    method: 'POST',
    path: '/models/atomic-engine/check',
    body: id ? { model_id: id } : {},
  })

const installedModel = async (id: string) =>
  findAtomicModel((await check(id)).models, id)

export default class AtomicEngineExtension extends AIEngine {
  readonly provider = provider
  readonly providerId = provider
  private readonly core = createCoreRuntime(provider, invoke)
  private readonly loadCancel = new LoadCancelTracker(this.core, console.warn)
  private readonly coreSettings = createCoreSettingsSync({
    core: this.core,
    readSettings: async () =>
      (await this.getSettings()).filter(
        (s) => !s.key.startsWith('maya_')
      ) as unknown as PersistedSetting[],
    // Mirroring core values must never start another import.
    writeSettings: (values) => super.updateSettings(values as never),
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
      capabilities: [
        ...(supportsTools(m) ? ['tools'] : []),
        ...(m.capabilities.vision && !hasR2(m) && !requiresR2(m.id) ? ['vision'] : []),
        ...(m.capabilities.reasoning ? ['reasoning'] : []),
      ],
    }
  }
  override async list() {
    return (await check()).models.map((m) => this.describe(m))
  }
  override async get(id: string) {
    const m = await installedModel(id)
    return m ? this.describe(m) : undefined
  }
  async getMaxCtxTrain(id: string) {
    return (await installedModel(id))?.contextLength
  }
  override async isToolSupported(id: string) {
    return supportsTools(await installedModel(id))
  }
  override async getReasoningControls(id: string) {
    const model = await installedModel(id)
    const supportsThinking = model?.capabilities.reasoning ?? false
    if (model?.runtime === 'nemochonk' && supportsThinking) {
      return {
        supportsThinking,
        canDisable: false,
        effortKwarg: 'reasoning_effort' as const,
        effortValues: ['low', 'high', 'max'],
      }
    }
    return { supportsThinking }
  }
  syncSettings() {
    return this.coreSettings.ensureReady()
  }

  override async updateSettings(changes: Parameters<AIEngine['updateSettings']>[0]) {
    const draft = changes.find(({ key }) => key === 'download_dflash2')
    if (!draft) return super.updateSettings(changes)
    const value = draft.controllerProps?.value
    if (typeof value !== 'boolean') throw new Error('Expected a DFlash2 checkbox value.')
    const others = changes.filter(({ key }) => key !== 'download_dflash2')
    if (others.length) await super.updateSettings(others)
    // Complete migration first. An explicit edit may equal the original
    // migration baseline even though a CLI client has since changed core.
    await this.syncSettings()
    await invoke('atomic_core_call', {
      method: 'PATCH',
      path: '/settings/atomic-engine',
      body: { values: { download_dflash2: value } },
    })
    await this.coreSettings.mirror()
  }

  // Maya preferences are app-local. A malformed value must never enter
  // the provider-wide import, which Core validates before choosing a worker.
  private async loadSettings(id: string, overrides?: Record<string, unknown>) {
    const saved = await this.getSettings()
    const changed: Record<string, unknown> = {}
    for (const field of settings) {
      if (!field.key.startsWith('maya_')) continue
      const setting = saved.find((s) => s.key === field.key)
      const value = setting?.controllerProps.value
      const normalized = typeof value === 'string' ? value.trim() : value
      if (
        normalized === undefined ||
        normalized === field.controllerProps.value
      )
        continue
      changed[field.key.slice('maya_'.length)] = normalized
    }
    const deepSeek = isDeepSeek1214(id)
    if (!deepSeek && !Object.keys(changed).length) return overrides

    const result = await check(id).catch((error) => {
      console.warn('atomic-engine model check failed.', error)
      return undefined
    })
    const model = deepSeek
      ? findAtomicModel(result?.models ?? [], id)
      : result?.models?.find((m) => !isDeepSeek1214(m.id) && modelIdsMatch(m.id, id))
    // Only an explicit Maya route may apply saved Maya preferences. Old
    // cores could silently load even the two R2-only checkpoints on Maya.
    if (requiresR2(id) && !hasR2(model))
      throw new Error('DeepSeek 1214 IQ2_XXS requires R2. Check the installed weights, Core and atomic-engine CUDA build.')
    if (deepSeek && !hasR2(model) && model?.runtime !== 'maya-ds4')
      throw new Error('Cannot confirm the DeepSeek 1214 runtime. Check the installed weights and atomic-engine build.')
    if (hasR2(model)) {
      return changed.download_dspark === true
        ? { download_dspark: true, ...overrides }
        : overrides
    }
    if (model?.runtime !== 'maya-ds4') return overrides
    delete changed.download_dspark
    if (!Object.keys(changed).length) return overrides

    // Core enables vision automatically when it finds the pinned projector.
    // The draft and its tuning require the optional DSpark file.
    if (!model.capabilities.dspark) delete changed.dspark
    if ((overrides?.dspark ?? changed.dspark) !== true) {
      delete changed.dspark_vram
      delete changed.dspark_conf
    }
    return { ...changed, ...overrides }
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
        const effectiveSettings = await this.loadSettings(id, settings)
        const proxy = loadDownloadProxy()
        const { mmproj_path, ...session } = await this.loadCancel.loadInCore(
          id,
          () =>
            this.core.load(id, {
              settings:
                proxy === false
                  ? {
                      ...effectiveSettings,
                      download_dflash2: false,
                      r2_offline: true,
                    }
                  : effectiveSettings,
              ...(proxy ? { proxy } : {}),
              bypassAutoUnload,
            })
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
