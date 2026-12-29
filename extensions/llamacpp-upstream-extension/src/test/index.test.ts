import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import llamacpp_extension, {
  BACKEND_DETECTION_FAILED,
  OPTIMAL_BACKEND_CACHE_KEY,
  findTranscriptionModel,
  isTranscriptionModel,
  type TranscriptionModelLike,
} from '../index'

import {
  mapOldBackendToNew,
  readGgufMetadata,
} from '../../../../src-tauri/plugins/tauri-plugin-llamacpp-upstream/guest-js/index'
import {
  getBackendDir,
  getLocalInstalledBackends,
  isBackendInstalled,
  loadCatalog,
} from '../backend'
import * as coreRuntime from '../adapter/coreRuntime'
import { events, fs, joinPath, type SessionInfo } from '@janhq/core'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { basename } from '@tauri-apps/api/path'

// Mock fetch globally
global.fetch = vi.fn()

vi.mock('@tauri-apps/plugin-log', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}))

// Mock backend functions
vi.mock('../backend', async () => {
  // Pure helpers the tested logic reasons *with* rather than *about*: the
  // family predicate the release-tag reconciliation depends on, and the option
  // assembly `configureBackends` builds its dropdown from. Stubbing these would
  // make the tests assert against a mock instead of the real rules.
  const {
    isConcreteOfGpuFamily,
    friendlyBackendLabel,
    mergeBackendOptions,
    parseVersionBackendSetting,
  } = await vi.importActual<typeof import('../backend')>('../backend')

  return {
    isBackendInstalled: vi.fn(),
    getBackendExePath: vi.fn(),
    loadCatalog: vi.fn(),
    getBackendDir: vi.fn(),
    getLocalInstalledBackends: vi.fn(),
    isConcreteOfGpuFamily,
    friendlyBackendLabel,
    mergeBackendOptions,
    parseVersionBackendSetting,
  }
})

vi.mock('../hardware', () => ({
  getSystemInfo: vi.fn(),
  getSystemUsage: vi.fn(),
}))

// The three advisor questions are the core's (ADR 2026-09-27). Everything else
// on the adapter stays real so the optimal-cache and embedding tests keep
// exercising the `atomic_core_call` bridge.
vi.mock('../adapter/coreRuntime', async () => {
  const actual = await vi.importActual<typeof import('../adapter/coreRuntime')>(
    '../adapter/coreRuntime'
  )
  return {
    ...actual,
    getBackendCatalog: vi.fn(),
    recommendBackend: vi.fn(),
    checkBackendUpdates: vi.fn(),
    updateEngine: vi.fn(),
  }
})

/** A catalog answer from the core with every field present; tests override what they read. */
const catalogOf = (
  over: Partial<coreRuntime.CoreBackendCatalog> = {}
): coreRuntime.CoreBackendCatalog => ({
  provider: 'llamacpp-upstream',
  os_type: 'windows',
  arch_suffix: 'x64',
  hardware_source: 'probe',
  features: {},
  supported_backends: [],
  remote: [],
  installed: [],
  available: [],
  recommended: null,
  recommended_installed: null,
  latest_by_type: {},
  static_variants: [],
  source: 'manifest',
  ...over,
})

/** A `recommendation` answer from the core; tests override the outcome and what it carries. */
const recommendationOf = (
  over: Partial<
    coreRuntime.CoreBackendRecommendation<Record<string, unknown>, Record<string, unknown>>
  > = {}
): coreRuntime.CoreBackendRecommendation<Record<string, unknown>, Record<string, unknown>> => ({
  provider: 'llamacpp-upstream',
  mode: 'recheck',
  outcome: 'cpu_optimal',
  detection: { kind: 'cpu-optimal' },
  record: null,
  revision: 1,
  optimal: null,
  recommendation: null,
  elapsed_ms: 1,
  ...over,
})

// The extension imports the guest bridge by relative path, so mock that exact
// module rather than the package alias.
vi.mock(
  '../../../../src-tauri/plugins/tauri-plugin-llamacpp-upstream/guest-js/index',
  async () => {
    const actual = await vi.importActual<
      typeof import('../../../../src-tauri/plugins/tauri-plugin-llamacpp-upstream/guest-js/index')
    >(
      '../../../../src-tauri/plugins/tauri-plugin-llamacpp-upstream/guest-js/index'
    )

    return {
      ...actual,
      mapOldBackendToNew: vi.fn(),
      readGgufMetadata: vi.fn(),
    }
  }
)

describe('llamacpp_extension', () => {
  let extension: llamacpp_extension

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(invoke).mockImplementation(async () => undefined)
    vi.mocked(readGgufMetadata).mockResolvedValue({
      version: 3,
      tensor_count: 1,
      metadata: { 'general.architecture': 'llama' },
    } as any)
    extension = new llamacpp_extension()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('reuses the manual Muse DFlash2 sibling without replacing it or starting a download', async () => {
    const id = 'AtomicChat/Muse-Glimmer-1.5-30B-Uncensored-Q4_K_M'
    const file = 'dflash-Muse-Glimmer-1.5-30B-Q4_0.gguf'
    vi.mocked(joinPath).mockImplementation(async (parts) => parts.join('/'))
    vi.mocked(fs.existsSync).mockImplementation(async (path) =>
      path.endsWith('model.yml') || path.endsWith(file)
    )
    vi.mocked(invoke).mockImplementation(async (command) =>
      command === 'read_yaml' ? { model_path: 'model.gguf' } : undefined
    )
    expect(extension.getDflashSpecType(id)).toBe('draft-dflash2')
    expect(extension.getDflashSpecType('Qwen3.5-9B-Instruct')).toBe('draft-dflash')
    const options = await extension.listDflashDrafts(id)
    expect(options.map((o) => [o.quant, o.local])).toEqual([['Q4_0', true], ['Q8_0', false]])
    await extension.ensureDflashDraft(id, 'Q4_0')
    expect(invoke).toHaveBeenCalledWith('write_yaml', expect.objectContaining({
      data: { model_path: 'model.gguf', dflash_draft_path: 'llamacpp/models/' + id + '/' + file },
    }))
  })

  it.each([
    ['Qwen3-4B', 'Q8_0', 'Qwen3-4B-DFlash.Q8_0.gguf'],
    ['Qwen3.5-9B', 'Q8_0', 'qwen3.5-9b-dflash-Q8_0.gguf'],
    ['Qwen3.6-27B', 'Q8_0', 'Qwen3.6-27B-DFlash-Q8_0.gguf'],
    ['Qwen3.5-9B', 'Q4_K_M', 'qwen3.5-9b-dflash-Q4_K_M.gguf'],
    ['Qwen3.6-27B', 'Q4_K_M', 'dflash-draft.gguf'],
    ['Qwen3-Coder-Next', 'Q8_0', 'dflash-draft-q8_0.gguf'],
  ])('uses the local DFlash file for %s without downloading it', async (target, quant, file) => {
    const id = 'AtomicChat/' + target + '-Q4_K_M'
    vi.mocked(joinPath).mockImplementation(async (parts) => parts.join('/'))
    vi.mocked(fs.existsSync).mockImplementation(async (path) =>
      path.endsWith('model.yml') || path.endsWith('/' + file)
    )
    vi.mocked(invoke).mockImplementation(async (command) =>
      command === 'read_yaml' ? { model_path: 'model.gguf' } : undefined
    )
    const local = (await extension.listDflashDrafts(id)).filter((d) => d.local)
    expect(local.map((d) => d.quant)).toEqual([quant])
    await extension.ensureDflashDraft(id, quant)
    expect(invoke).toHaveBeenCalledWith(
      'write_yaml',
      expect.objectContaining({
        data: { model_path: 'model.gguf', dflash_draft_path: 'llamacpp/models/' + id + '/' + file },
      })
    )
  })

  it('does not download after a local DFlash selection disappeared', async () => {
    vi.mocked(joinPath).mockImplementation(async (parts) => parts.join('/'))
    vi.mocked(fs.existsSync).mockImplementation(async (path) => path.endsWith('model.yml'))
    vi.mocked(invoke).mockImplementation(async () => ({ model_path: 'model.gguf' }))
    await expect(extension.ensureDflashDraft('Qwen3-4B', 'Q8_0', true)).rejects.toThrow(
      'no longer available'
    )
    expect(invoke).not.toHaveBeenCalledWith('write_yaml', expect.anything())
  })

  describe('constructor', () => {
    it('should initialize with correct default values', () => {
      expect(extension.provider).toBe('llamacpp-upstream')
      expect(extension.providerId).toBe('llamacpp-upstream')
      expect(extension.autoUnload).toBe(false)
    })
  })

  describe('backend download', () => {
    it('subscribes before install and completes the existing UI event sequence', async () => {
      vi.mocked(isBackendInstalled).mockResolvedValue(false)
      vi.mocked(localStorage.getItem).mockReturnValue(null)
      const unlisten = vi.fn()
      let progress: ((event: { payload: { transferred: number; total: number } }) => void) | undefined
      vi.mocked(listen).mockImplementation(async (_name, callback) => {
        progress = callback as typeof progress
        return unlisten
      })
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command === 'atomic_core_call') {
          expect(progress, 'listener exists before POST begins').toBeDefined()
          progress?.({ payload: { transferred: 10, total: 20 } })
          progress?.({ payload: { transferred: 5, total: 20 } })
          progress?.({ payload: { transferred: 20, total: 20 } })
          return { installed: true, version: 'b1', backend: 'macos-arm64', path: '/pack' }
        }
        return undefined
      })
      await extension['downloadAndInstallBackend']('b1/macos-arm64')
      const emitted = vi.mocked(events.emit).mock.calls.map(([name]) => name)
      expect(emitted).toEqual([
        'onBackendDownloadStarted', 'onFileDownloadUpdate', 'onFileDownloadUpdate', 'onFileDownloadUpdate',
        'onFileDownloadAndVerificationSuccess', 'onBackendDownloadFinished',
      ])
      expect(vi.mocked(events.emit).mock.calls.filter(([name]) => name === 'onFileDownloadUpdate').map(([, payload]) => (payload as { size: { transferred: number } }).size.transferred)).toEqual([10, 10, 20])
      expect(unlisten).toHaveBeenCalledOnce()
      expect(vi.mocked(listen).mock.calls[0]?.[0]).toBe('download-llamacpp-backend-b1/macos-arm64')
    })

    it('closes the progress row and reports failure when the core install rejects', async () => {
      vi.mocked(isBackendInstalled).mockResolvedValue(false)
      vi.mocked(localStorage.getItem).mockReturnValue(null)
      const unlisten = vi.fn()
      vi.mocked(listen).mockResolvedValue(unlisten)
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command === 'atomic_core_call') throw new Error('cancelled')
        return undefined
      })
      await expect(extension['downloadAndInstallBackend']('b1/macos-arm64')).rejects.toThrow('cancelled')
      expect(vi.mocked(events.emit).mock.calls.map(([name]) => name)).toEqual([
        'onBackendDownloadStarted', 'onFileDownloadError', 'onBackendDownloadFinished',
      ])
      expect(unlisten).toHaveBeenCalledOnce()
    })

    it('routes a relayed stage frame to the row status, not the progress bar', async () => {
      vi.mocked(isBackendInstalled).mockResolvedValue(false)
      vi.mocked(localStorage.getItem).mockReturnValue(null)
      type Frame = { transferred: number; total: number; stage?: { kind: string; attempt: number; maxAttempts: number } }
      let progress: ((event: { payload: Frame }) => void) | undefined
      vi.mocked(listen).mockImplementation(async (_name, callback) => {
        progress = callback as typeof progress
        return vi.fn()
      })
      const stage = { kind: 'retrying', attempt: 2, maxAttempts: 5 }
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command === 'atomic_core_call') {
          progress?.({ payload: { transferred: 10, total: 20 } })
          // What the relay makes of the core's `download:stage`: the same name, counters at zero.
          progress?.({ payload: { transferred: 0, total: 0, stage } })
          progress?.({ payload: { transferred: 15, total: 20 } })
          return { installed: true, version: 'b1', backend: 'macos-arm64', path: '/pack' }
        }
        return undefined
      })
      await extension['downloadAndInstallBackend']('b1/macos-arm64')
      const taskId = 'llamacpp-backend-b1/macos-arm64'
      const updates = vi.mocked(events.emit).mock.calls
        .filter(([name]) => name === 'onFileDownloadUpdate')
        .map(([, payload]) => payload)
      expect(updates).toEqual([
        { modelId: taskId, percent: 0.5, size: { transferred: 10, total: 20 }, downloadType: 'Backend' },
        { modelId: taskId, downloadType: 'Backend', stage },
        { modelId: taskId, percent: 0.75, size: { transferred: 15, total: 20 }, downloadType: 'Backend' },
        // The missing last frame is still made up at the end; the stage frame did not count as one.
        { modelId: taskId, percent: 1, size: { transferred: 20, total: 20 }, downloadType: 'Backend' },
      ])
    })

    it('names the row after the task id when a stage frame comes before any byte', async () => {
      vi.mocked(isBackendInstalled).mockResolvedValue(false)
      vi.mocked(localStorage.getItem).mockReturnValue(null)
      type Frame = { transferred: number; total: number; stage?: { kind: string; attempt: number; maxAttempts: number } }
      let progress: ((event: { payload: Frame }) => void) | undefined
      vi.mocked(listen).mockImplementation(async (_name, callback) => {
        progress = callback as typeof progress
        return vi.fn()
      })
      // The core's order: the preflight's stages, then the bytes.
      const connecting = { kind: 'connecting', attempt: 0, maxAttempts: 6 }
      const retrying = { kind: 'retrying', attempt: 1, maxAttempts: 6 }
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command === 'atomic_core_call') {
          progress?.({ payload: { transferred: 0, total: 0, stage: connecting } })
          progress?.({ payload: { transferred: 0, total: 0, stage: retrying } })
          progress?.({ payload: { transferred: 10, total: 20 } })
          return { installed: true, version: 'b1', backend: 'macos-arm64', path: '/pack' }
        }
        return undefined
      })
      await extension['downloadAndInstallBackend']('b1/macos-arm64')
      const taskId = 'llamacpp-backend-b1/macos-arm64'
      const updates = vi.mocked(events.emit).mock.calls
        .filter(([name]) => name === 'onFileDownloadUpdate')
        .map(([, payload]) => payload)
      expect(updates).toEqual([
        // A progress update names the row (a stage update would leave it blank, and its Cancel
        // would not reach the core task), once.
        { modelId: taskId, percent: 0, size: { transferred: 0, total: 0 }, downloadType: 'Backend' },
        { modelId: taskId, downloadType: 'Backend', stage: connecting },
        { modelId: taskId, downloadType: 'Backend', stage: retrying },
        { modelId: taskId, percent: 0.5, size: { transferred: 10, total: 20 }, downloadType: 'Backend' },
        // The seed changes nothing at the end: the missing last frame is still made up.
        { modelId: taskId, percent: 1, size: { transferred: 20, total: 20 }, downloadType: 'Backend' },
      ])
    })

    it('finishes the existing progress bar even if the last core progress frame is missing', async () => {
      vi.mocked(isBackendInstalled).mockResolvedValue(false)
      vi.mocked(localStorage.getItem).mockReturnValue(null)
      let progress: ((event: { payload: { transferred: number; total: number } }) => void) | undefined
      vi.mocked(listen).mockImplementation(async (_name, callback) => {
        progress = callback as typeof progress
        return vi.fn()
      })
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command === 'atomic_core_call') progress?.({ payload: { transferred: 10, total: 20 } })
        return { installed: true, version: 'b1', backend: 'macos-arm64', path: '/pack' }
      })
      await extension['downloadAndInstallBackend']('b1/macos-arm64')
      expect(vi.mocked(events.emit).mock.calls.filter(([name]) => name === 'onFileDownloadUpdate').map(([, payload]) => (payload as { size: { transferred: number; total: number } }).size)).toEqual([
        { transferred: 10, total: 20 }, { transferred: 20, total: 20 },
      ])
    })
  })

  describe('optimal cache and embeddings', () => {
    const optimal = {
      schemaVersion: 1, provider: 'llamacpp-upstream', detectedAt: 1,
      detectionKind: 'cpu-optimal', currentBackend: 'b1/macos-arm64', recommendedCategory: 'CPU',
    }

    it('adopts the snapshot before reading the synchronous UI copy', async () => {
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command === 'atomic_core_snapshot') return { snapshot: { optimal_backends: { 'llamacpp-upstream': { revision: 3, optimal } } } }
        return undefined
      })
      await extension['adoptOptimalFromCore']()
      expect(localStorage.setItem).toHaveBeenCalledWith(OPTIMAL_BACKEND_CACHE_KEY, JSON.stringify(optimal))
      expect(extension['optimalRevision']).toBe(3)
    })

    it('does not restore an old snapshot after the attachment generation changes', async () => {
      let releaseSnapshot!: (value: unknown) => void
      const snapshot = new Promise((resolve) => { releaseSnapshot = resolve })
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command === 'atomic_core_snapshot') return snapshot
        return undefined
      })
      const pending = extension['adoptOptimalFromCore']()
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('atomic_core_snapshot'))
      extension['optimalEpoch']++
      releaseSnapshot({ snapshot: { optimal_backends: { 'llamacpp-upstream': { revision: 3, optimal } } } })
      await pending
      expect(localStorage.setItem).not.toHaveBeenCalled()
      expect(extension['optimalRevision']).toBe(0)
    })

    it('delegates embeddings to the core, which owns the embedding session', async () => {
      extension.list = vi.fn().mockResolvedValue([{ id: 'sentence-transformer-mini' }])
      extension['ensureCoreIsReady'] = vi.fn().mockResolvedValue(undefined)
      extension['config'] = { ubatch_size: 64 } as never
      vi.mocked(invoke).mockImplementation(async (command, args) => {
        if (command === 'atomic_core_call') {
          expect(args).toMatchObject({ method: 'POST', path: '/models/llamacpp-upstream/sentence-transformer-mini/embed', body: { input: ['hello'], ubatch_size: 64 } })
          return { model: 'sentence-transformer-mini', object: 'list', data: [{ embedding: [1], index: 0 }], usage: { prompt_tokens: 1, total_tokens: 1 } }
        }
        return undefined
      })
      expect((await extension.embed(['hello'])).data).toHaveLength(1)
      // No session lookup and no model load of its own: the embed route is the whole exchange.
      expect(vi.mocked(invoke).mock.calls.map(([command]) => command)).toEqual(['atomic_core_call'])
    })
  })

  describe('allow_candidate_builds', () => {
    const watchCoreHandOff = () => {
      const order: string[] = []
      extension['ensureCoreIsReady'] = vi.fn(async () => {
        order.push('import')
      })
      vi.spyOn(extension, 'configureBackends').mockImplementation(async () => {
        order.push('catalog')
      })
      return order
    }

    it('imports a change into the core, then rebuilds the version list from the new catalog', async () => {
      const order = watchCoreHandOff()
      extension['isInitializing'] = false
      extension['config'] = { allow_candidate_builds: false } as any

      extension.onSettingUpdate('allow_candidate_builds', true)

      await vi.waitFor(() => expect(order).toEqual(['import', 'catalog']))
      expect(extension['config'].allow_candidate_builds).toBe(true)
    })

    it('does nothing for a save that leaves it as it was', async () => {
      const order = watchCoreHandOff()
      extension['isInitializing'] = false
      extension['config'] = { allow_candidate_builds: true } as any

      extension.onSettingUpdate('allow_candidate_builds', true)
      await Promise.resolve()

      expect(order).toEqual([])
    })

    it('leaves the first catalog to the start-up pass', async () => {
      const order = watchCoreHandOff()
      extension['isInitializing'] = true
      extension['config'] = { allow_candidate_builds: false } as any

      extension.onSettingUpdate('allow_candidate_builds', true)
      await Promise.resolve()

      expect(order).toEqual([])
    })

    it('logs, and keeps the new value, when the core cannot take it', async () => {
      extension['ensureCoreIsReady'] = vi.fn().mockRejectedValue(new Error('core gone'))
      const configure = vi.spyOn(extension, 'configureBackends').mockResolvedValue()
      extension['isInitializing'] = false
      extension['config'] = { allow_candidate_builds: false } as any

      extension.onSettingUpdate('allow_candidate_builds', true)

      await vi.waitFor(() => expect(extension['ensureCoreIsReady']).toHaveBeenCalled())
      await Promise.resolve()
      expect(configure).not.toHaveBeenCalled()
      expect(extension['config'].allow_candidate_builds).toBe(true)
    })
  })

  describe('installBackend', () => {
    it('normalizes an upstream macOS tarball before validating it', async () => {
      const archivePath = '/downloads/llama-b9702-bin-macos-arm64.tar.gz'
      const backendDir = '/data/llamacpp-upstream/backends/b9702/macos-arm64'
      const expectedBin = `${backendDir}/build/bin/llama-server`

      vi.mocked(basename).mockResolvedValue(
        'llama-b9702-bin-macos-arm64.tar.gz'
      )
      vi.mocked(getBackendDir).mockResolvedValue(backendDir)
      vi.mocked(joinPath).mockImplementation(async (parts: string[]) =>
        parts.join('/')
      )
      vi.mocked(fs.existsSync).mockImplementation(
        (path: string) => path === archivePath || path === expectedBin
      )
      vi.mocked(mapOldBackendToNew).mockResolvedValue('macos-arm64')
      extension['config'] = {} as any
      extension['configureBackends'] = vi.fn().mockResolvedValue(undefined)
      extension['setStoredBackendType'] = vi.fn()
      extension['getSettings'] = vi.fn().mockResolvedValue([])
      extension['updateSettings'] = vi.fn().mockResolvedValue(undefined)

      await expect(extension.installBackend(archivePath)).resolves.toBe(
        'b9702/macos-arm64'
      )

      expect(invoke).toHaveBeenNthCalledWith(1, 'decompress', {
        path: archivePath,
        outputDir: backendDir,
      })
      expect(invoke).toHaveBeenNthCalledWith(2, 'normalize_backend_layout', {
        outputDir: backendDir,
        exeName: 'llama-server',
      })
      expect(fs.rm).not.toHaveBeenCalled()
      // The core makes it active; the extension writes no `version_backend`.
      expect(extension['updateSettings']).not.toHaveBeenCalled()
    })

    it.each([
      ['ubuntu-cuda-12.8-x64', 'linux-cuda-12.8-x64'],
      ['ubuntu-cuda-13.5-x64', 'linux-cuda-13.5-x64'],
      ['ubuntu-cuda-13.5-arm64', 'linux-cuda-13.5-arm64'],
      ['ubuntu-rocm-10.0-x64', 'linux-rocm-10.0-x64'],
      ['ubuntu-vulkan-x64', 'linux-vulkan-x64'],
      ['ubuntu-sycl-fp16-x64', 'linux-cpu-x64'],
    ])(
      'installs a Linux %s tarball under the %s id',
      async (infix, backend) => {
        vi.stubGlobal('IS_LINUX', true)
        try {
          const archiveName = `llama-b12244-bin-${infix}.tar.gz`
          const archivePath = `/downloads/${archiveName}`
          const backendDir = `/data/llamacpp-upstream/backends/b12244/${backend}`
          vi.mocked(basename).mockResolvedValue(archiveName)
          vi.mocked(getBackendDir).mockResolvedValue(backendDir)
          vi.mocked(joinPath).mockImplementation(async (parts: string[]) =>
            parts.join('/')
          )
          vi.mocked(fs.existsSync).mockImplementation(
            (path: string) =>
              path === archivePath ||
              path === `${backendDir}/build/bin/llama-server`
          )
          extension['config'] = {} as any
          extension['configureBackends'] = vi.fn().mockResolvedValue(undefined)
          extension['setStoredBackendType'] = vi.fn()
          extension['getSettings'] = vi.fn().mockResolvedValue([])
          extension['updateSettings'] = vi.fn().mockResolvedValue(undefined)

          await expect(extension.installBackend(archivePath)).resolves.toBe(
            `b12244/${backend}`
          )
          expect(getBackendDir).toHaveBeenCalledWith(backend, 'b12244')
        } finally {
          vi.stubGlobal('IS_LINUX', false)
        }
      }
    )

    it('rejects an import when normalization leaves no llama-server binary', async () => {
      const archivePath = '/downloads/llama-b9702-bin-macos-arm64.tar.gz'
      const backendDir = '/data/llamacpp-upstream/backends/b9702/macos-arm64'

      vi.mocked(basename).mockResolvedValue(
        'llama-b9702-bin-macos-arm64.tar.gz'
      )
      vi.mocked(getBackendDir).mockResolvedValue(backendDir)
      vi.mocked(joinPath).mockImplementation(async (parts: string[]) =>
        parts.join('/')
      )
      vi.mocked(fs.existsSync).mockImplementation(
        (path: string) => path === archivePath
      )

      await expect(extension.installBackend(archivePath)).rejects.toThrow(
        'Missing llama-server binary'
      )
      expect(fs.rm).toHaveBeenCalledWith(backendDir)
    })
  })

  describe('backend preference storage', () => {
    it('uses the upstream-specific key', () => {
      vi.mocked(localStorage.getItem).mockReturnValueOnce('win-vulkan-x64')

      expect(extension['getStoredBackendType']()).toBe('win-vulkan-x64')
      expect(localStorage.getItem).toHaveBeenCalledWith(
        'atomic_llamacpp_upstream_backend_type'
      )
    })

    it('migrates a matching legacy upstream preference', () => {
      vi.mocked(localStorage.getItem)
        .mockReturnValueOnce(null)
        .mockReturnValueOnce('win-vulkan-x64')

      expect(extension['getStoredBackendType']()).toBe('win-vulkan-x64')
      expect(localStorage.setItem).toHaveBeenCalledWith(
        'atomic_llamacpp_upstream_backend_type',
        'win-vulkan-x64'
      )
    })

    it('does not import a TurboQuant preference from the shared key', () => {
      vi.mocked(localStorage.getItem)
        .mockReturnValueOnce(null)
        .mockReturnValueOnce('windows-x64-vulkan')

      expect(extension['getStoredBackendType']()).toBeNull()
      expect(localStorage.setItem).not.toHaveBeenCalled()
    })

    it('writes and clears only the upstream-specific key', () => {
      extension['setStoredBackendType']('win-vulkan-x64')
      extension['clearStoredBackendType']()

      expect(localStorage.setItem).toHaveBeenCalledWith(
        'atomic_llamacpp_upstream_backend_type',
        'win-vulkan-x64'
      )
      expect(localStorage.removeItem).toHaveBeenCalledWith(
        'atomic_llamacpp_upstream_backend_type'
      )
    })
  })

  describe('getProviderPath', () => {
    it('should return correct provider path', async () => {
      const { getJanDataFolderPath, joinPath } = await import('@janhq/core')

      vi.mocked(getJanDataFolderPath).mockResolvedValue('/path/to/jan')
      vi.mocked(joinPath).mockResolvedValue('/path/to/jan/llamacpp')

      const result = await extension.getProviderPath()

      expect(result).toBe('/path/to/jan/llamacpp')
    })
  })

  describe('list', () => {
    it('should return empty array when models directory does not exist', async () => {
      const { getJanDataFolderPath, joinPath, fs } = await import('@janhq/core')

      vi.mocked(getJanDataFolderPath).mockResolvedValue('/path/to/jan')
      vi.mocked(joinPath).mockResolvedValue('/path/to/jan/llamacpp/models')
      vi.mocked(fs.existsSync)
        .mockResolvedValueOnce(false) // models directory doesn't exist initially
        .mockResolvedValue(false) // no model.yml files exist
      vi.mocked(fs.mkdir).mockResolvedValue(undefined)
      vi.mocked(fs.readdirSync).mockResolvedValue([]) // empty directory after creation

      const result = await extension.list()

      expect(result).toEqual([])
    })

    it('should return model list when models exist', async () => {
      const { getJanDataFolderPath, joinPath, fs } = await import('@janhq/core')
      const { invoke } = await import('@tauri-apps/api/core')

      // Set up providerPath first
      extension['providerPath'] = '/path/to/jan/llamacpp'

      const modelsDir = '/path/to/jan/llamacpp/models'

      vi.mocked(getJanDataFolderPath).mockResolvedValue('/path/to/jan')

      // Mock joinPath to handle the directory traversal logic
      vi.mocked(joinPath).mockImplementation((paths) => {
        if (paths.length === 1) {
          return Promise.resolve(paths[0])
        }
        return Promise.resolve(paths.join('/'))
      })

      vi.mocked(fs.existsSync).mockImplementation(async (path: string) => {
        if (path === modelsDir) return true
        if (path === `${modelsDir}/test-model/model.yml`) return true
        return false
      })

      vi.mocked(fs.readdirSync).mockResolvedValue(['test-model'])
      vi.mocked(fs.fileStat).mockResolvedValue({
        isDirectory: true,
        size: 1000,
      })

      vi.mocked(invoke).mockResolvedValue({
        model_path: 'test-model/model.gguf',
        name: 'Test Model',
        size_bytes: 1000000,
        embedding: false,
      })

      const result = await extension.list()

      expect(result).toHaveLength(1)
      expect(result[0]).toMatchObject({
        id: 'test-model',
        name: 'Test Model',
        providerId: 'llamacpp-upstream',
        sizeBytes: 1000000,
        embedding: false,
      })
    })

    it('flags a decision GGUF as decision, not embedding, and caches it in model.yml', async () => {
      const { getJanDataFolderPath, joinPath, fs } = await import('@janhq/core')
      const { invoke } = await import('@tauri-apps/api/core')
      extension['providerPath'] = '/path/to/jan/llamacpp'
      const modelsDir = '/path/to/jan/llamacpp/models'
      const id = 'turintech/d1-3B-Artemis-Q4_K_M'
      vi.mocked(getJanDataFolderPath).mockResolvedValue('/path/to/jan')
      vi.mocked(joinPath).mockImplementation((paths) =>
        Promise.resolve(paths.join('/'))
      )
      vi.mocked(fs.existsSync).mockImplementation(
        async (path: string) =>
          path === modelsDir ||
          path === `${modelsDir}/${id}/model.yml` ||
          path === `/path/to/jan/llamacpp/models/${id}/model.gguf`
      )
      vi.mocked(fs.readdirSync).mockImplementation(async (path: string) =>
        path === modelsDir ? ['turintech'] : ['d1-3B-Artemis-Q4_K_M']
      )
      vi.mocked(fs.fileStat).mockResolvedValue({
        isDirectory: true,
        size: 1000,
      })
      // An older build cached `embedding` only; the decision answer is new.
      const yml = {
        model_path: `llamacpp/models/${id}/model.gguf`,
        name: id,
        size_bytes: 1000,
        embedding: false,
      }
      vi.mocked(invoke).mockImplementation(async (command: string) =>
        command === 'read_yaml' ? { ...yml } : undefined
      )
      // An upstream decision GGUF: an lfm2 backbone with a pooling type, which
      // alone would read as an embedding model.
      vi.mocked(readGgufMetadata).mockResolvedValue({
        version: 3,
        tensor_count: 1,
        metadata: {
          'general.architecture': 'lfm2',
          'lfm2.decision.type': 'typed',
          'lfm2.pooling_type': '1',
        },
      } as any)

      const result = await extension.list()

      expect(result).toHaveLength(1)
      expect(result[0]).toMatchObject({ id, embedding: false, decision: true })
      expect(invoke).toHaveBeenCalledWith(
        'write_yaml',
        expect.objectContaining({
          data: expect.objectContaining({ embedding: false, decision: true }),
        })
      )
    })

    it('leaves out a model the core set up for the PrismML engine', async () => {
      const { getJanDataFolderPath, joinPath, fs } = await import('@janhq/core')
      const { invoke } = await import('@tauri-apps/api/core')
      extension['providerPath'] = '/path/to/jan/llamacpp'
      const modelsDir = '/path/to/jan/llamacpp/models'
      vi.mocked(getJanDataFolderPath).mockResolvedValue('/path/to/jan')
      vi.mocked(joinPath).mockImplementation((paths) =>
        Promise.resolve(paths.join('/'))
      )
      vi.mocked(fs.existsSync).mockImplementation(async (path: string) =>
        [
          modelsDir,
          `${modelsDir}/plain/model.yml`,
          `${modelsDir}/bonsai/model.yml`,
        ].includes(path)
      )
      vi.mocked(fs.readdirSync).mockResolvedValue(['plain', 'bonsai'])
      vi.mocked(fs.fileStat).mockResolvedValue({ isDirectory: true, size: 1 })
      vi.mocked(invoke).mockImplementation(async (_command, args) =>
        String((args as { path?: string })?.path).includes('/bonsai/')
          ? {
              model_path: 'bonsai/model.gguf',
              name: 'Bonsai',
              atomic_runtime: { provider: 'atomic-prism' },
            }
          : { model_path: 'plain/model.gguf', name: 'Plain' }
      )

      const result = await extension.list()

      expect(result.map((model) => model.id)).toEqual(['plain'])
    })
  })

  describe('import', () => {
    it('downloads every shard of a multi-part model, under its published name', async () => {
      const { getJanDataFolderPath, joinPath, fs } = await import('@janhq/core')
      const { invoke } = await import('@tauri-apps/api/core')

      const mockDownloadManager = {
        downloadFiles: vi.fn().mockResolvedValue(undefined),
      }
      window.core.extensionManager.getByName = vi
        .fn()
        .mockReturnValue(mockDownloadManager)

      vi.mocked(getJanDataFolderPath).mockResolvedValue('/path/to/jan')
      vi.mocked(joinPath).mockImplementation((paths) =>
        Promise.resolve(paths.join('/'))
      )
      vi.mocked(fs.existsSync).mockResolvedValue(false)
      vi.mocked(fs.fileStat).mockResolvedValue({ size: 1000000 })
      vi.mocked(fs.mkdir).mockResolvedValue(undefined)
      vi.mocked(invoke).mockResolvedValue(undefined)
      // The catalog folds a sharded quant into one entry pointing at shard 1;
      // fetching only that file leaves a model that can never load.
      await extension.import('sharded-model', {
        modelPath:
          'https://huggingface.co/unsloth/M-GGUF/resolve/main/BF16/M-BF16-00001-of-00003.gguf',
      })

      const [items] = mockDownloadManager.downloadFiles.mock.calls[0]
      expect(items.map((i: { url: string }) => i.url)).toEqual([
        'https://huggingface.co/unsloth/M-GGUF/resolve/main/BF16/M-BF16-00001-of-00003.gguf',
        'https://huggingface.co/unsloth/M-GGUF/resolve/main/BF16/M-BF16-00002-of-00003.gguf',
        'https://huggingface.co/unsloth/M-GGUF/resolve/main/BF16/M-BF16-00003-of-00003.gguf',
      ])
      // Saved under the published names so llama.cpp finds the siblings.
      expect(items.map((i: { save_path: string }) => i.save_path)).toEqual([
        'llamacpp/models/sharded-model/M-BF16-00001-of-00003.gguf',
        'llamacpp/models/sharded-model/M-BF16-00002-of-00003.gguf',
        'llamacpp/models/sharded-model/M-BF16-00003-of-00003.gguf',
      ])

      const written = vi
        .mocked(invoke)
        .mock.calls.find(([cmd]) => cmd === 'write_yaml')?.[1] as {
        data: Record<string, unknown>
      }
      expect(written.data.model_path).toBe(
        'llamacpp/models/sharded-model/M-BF16-00001-of-00003.gguf'
      )
      // Whole set, not the header-sized first shard.
      expect(written.data.size_bytes).toBe(3000000)
      // Per-file expectations would describe the download, not shard 1.
      expect(written.data.model_size_bytes).toBeUndefined()
    })

    it('imports all verified RTX Spark files before writing the recipe marker', async () => {
      const { getJanDataFolderPath, joinPath, fs } = await import('@janhq/core')
      const { invoke } = await import('@tauri-apps/api/core')
      const downloadFiles = vi.fn().mockResolvedValue(undefined)
      window.core.extensionManager.getByName = vi
        .fn()
        .mockReturnValue({ downloadFiles })
      vi.mocked(getJanDataFolderPath).mockResolvedValue('/data')
      vi.mocked(joinPath).mockImplementation((paths) =>
        Promise.resolve(paths.join('/'))
      )
      vi.mocked(fs.existsSync).mockResolvedValue(false)
      vi.mocked(fs.fileStat).mockResolvedValue({ size: 100 })
      vi.mocked(fs.mkdir).mockResolvedValue(undefined)
      vi.mocked(invoke).mockResolvedValue(undefined)
      const files = [
        'Q-00001-of-00003.gguf',
        'Q-00002-of-00003.gguf',
        'Q-00003-of-00003.gguf',
        'mmproj.gguf',
        'spark-draft.gguf',
      ].map((name, i) => ({
        url:
          'https://huggingface.co/example/r/resolve/' +
          'a'.repeat(40) +
          '/' +
          name,
        save_path: name,
        purpose: i < 3 ? 'weights' : i === 3 ? 'projector' : 'draft',
        size: 100,
        sha256: String(i).repeat(64),
      }))
      const options = {
        modelPath: files[0].url,
        mmprojPath: files[3].url,
        rtxSpark: { recipe: 'qwen/fixture', files },
      }
      await extension.import('spark', options)
      expect(downloadFiles.mock.calls[0][0]).toMatchObject(
        files.map((f) => ({
          ...f,
          save_path: 'llamacpp/models/spark/' + f.save_path,
        }))
      )
      expect(invoke).toHaveBeenCalledWith(
        'write_yaml',
        expect.objectContaining({
          data: expect.objectContaining({
            rtx_spark_recipe: 'qwen/fixture',
            size_bytes: 500,
          }),
        })
      )
      vi.mocked(invoke).mockClear()
      files[1].sha256 = ''
      await expect(extension.import('broken', options)).rejects.toThrow(
        'Invalid RTX Spark'
      )
      expect(
        vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === 'write_yaml')
      ).toBe(false)
    })

    it('should throw error for invalid modelId', async () => {
      await expect(
        extension.import('invalid/model/../id', { modelPath: '/path/to/model' })
      ).rejects.toThrow('Invalid modelId')
    })

    it('should throw error if model already exists', async () => {
      const { getJanDataFolderPath, joinPath, fs } = await import('@janhq/core')

      vi.mocked(getJanDataFolderPath).mockResolvedValue('/path/to/jan')
      vi.mocked(joinPath).mockResolvedValue(
        '/path/to/jan/llamacpp/models/test-model/model.yml'
      )
      vi.mocked(fs.existsSync).mockResolvedValue(true)

      await expect(
        extension.import('test-model', { modelPath: '/path/to/model' })
      ).rejects.toThrow('Model test-model already exists')
    })

    it('should import model from URL', async () => {
      const { getJanDataFolderPath, joinPath, fs } = await import('@janhq/core')
      const { invoke } = await import('@tauri-apps/api/core')

      const mockDownloadManager = {
        downloadFiles: vi.fn().mockResolvedValue(undefined),
      }

      window.core.extensionManager.getByName = vi
        .fn()
        .mockReturnValue(mockDownloadManager)

      vi.mocked(getJanDataFolderPath).mockResolvedValue('/path/to/jan')
      vi.mocked(joinPath).mockImplementation((paths) =>
        Promise.resolve(paths.join('/'))
      )
      vi.mocked(fs.existsSync).mockResolvedValue(false)
      vi.mocked(fs.fileStat).mockResolvedValue({ size: 1000000 })
      vi.mocked(fs.mkdir).mockResolvedValue(undefined)
      vi.mocked(invoke).mockResolvedValue(undefined)

      await extension.import('test-model', {
        modelPath: 'https://example.com/model.gguf',
      })

      expect(mockDownloadManager.downloadFiles).toHaveBeenCalled()
      expect(fs.mkdir).toHaveBeenCalled()
      expect(invoke).toHaveBeenCalledWith('write_yaml', expect.any(Object))
    })
  })

  describe('load', () => {
    it('requires an RTX Spark capable core before sending a marked load', async () => {
      extension['ensureCoreIsReady'] = vi.fn().mockResolvedValue(undefined)
      const model = 'org/test-model'
      const settings = { rtx_spark_recipe: 'qwen/fixture', rtx_spark: { '--ctx-size': '8192' } }
      const session = { model_id: model, pid: 123, port: 3000, api_key: 'fixture' }
      vi.mocked(invoke).mockResolvedValueOnce({ modelId: model })
      await expect(extension.load(model, settings as never)).rejects.toThrow(/RTX Spark/)
      expect(invoke).toHaveBeenCalledTimes(1)
      vi.mocked(invoke)
        .mockResolvedValueOnce({ modelId: model, rtxSparkRecipe: settings.rtx_spark_recipe })
        .mockResolvedValueOnce({ session, created: true })
      await expect(extension.load(model, settings as never)).resolves.toEqual(session)
      expect(invoke).toHaveBeenCalledWith('atomic_core_call', expect.objectContaining({
        method: 'POST',
        path: '/models/llamacpp-upstream/org/test-model/load',
        body: expect.objectContaining({ overrides: settings }),
      }))
    })

    it('loads through the core with the per-model overrides once the core is ready', async () => {
      const order: string[] = []
      extension['ensureCoreIsReady'] = vi.fn(async () => {
        order.push('ready')
      })
      const session = {
        model_id: 'test-model',
        pid: 123,
        port: 3000,
        api_key: 'test-api-key',
      }
      vi.mocked(invoke).mockImplementation(async (command, args) => {
        order.push(command)
        if (command === 'atomic_core_call') return { session, created: true }
        return undefined
      })

      const result = await extension.load(
        'org/test-model',
        { ctx_size: 4096 } as any,
        false,
        true
      )

      expect(result).toEqual(session)
      // Settings reach the core before the model does: a load that raced the import would use the
      // core's defaults instead of the user's.
      expect(order).toEqual(['ready', 'atomic_core_call'])
      expect(invoke).toHaveBeenCalledWith('atomic_core_call', {
        method: 'POST',
        path: '/models/llamacpp-upstream/org/test-model/load',
        body: {
          overrides: { ctx_size: 4096 },
          isEmbedding: false,
          bypassAutoUnload: true,
        },
      })
    })

    // QA 2.2.25: fit on, the controls said 16K while llama.cpp fitted 128000. The mirror the
    // TurboQuant extension has was lost here when the core took over the load.
    describe('the window the server got', () => {
      const session = { model_id: 'lfm', pid: 1, port: 3507, api_key: 'k' }
      const loadWithProps = async (
        nCtx: number,
        settings: Record<string, unknown> | undefined,
        isEmbedding = false
      ) => {
        extension['ensureCoreIsReady'] = vi.fn().mockResolvedValue(undefined)
        vi.mocked(invoke).mockImplementation(async (command) =>
          command === 'atomic_core_call' ? { session, created: true } : undefined
        )
        global.fetch = vi.fn().mockResolvedValue({
          ok: true,
          json: async () => ({ default_generation_settings: { n_ctx: nCtx } }),
        })
        await extension.load('lfm', settings as any, isEmbedding)
        // The mirror runs behind the load; let it finish.
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      const ctxEvents = () =>
        vi
          .mocked(events.emit)
          .mock.calls.filter(([name]) => name === 'OnAutoIncreasedCtxLen')
          .map(([, payload]) => payload)

      it('puts a window fit chose in the context controls', async () => {
        await loadWithProps(128000, { ctx_size: 16384 })
        expect(fetch).toHaveBeenCalledWith('http://localhost:3507/props', {
          headers: { Authorization: 'Bearer k' },
        })
        expect(ctxEvents()).toEqual([
          { provider: 'llamacpp-upstream', modelId: 'lfm', newCtxLen: 128000 },
        ])
      })

      it('says nothing when the server runs the window the controls show', async () => {
        await loadWithProps(4096, { ctx_size: 4096 })
        expect(ctxEvents()).toEqual([])
      })

      it('does not ask an embedding server', async () => {
        await loadWithProps(512, undefined, true)
        expect(fetch).not.toHaveBeenCalled()
        expect(ctxEvents()).toEqual([])
      })
    })

    it('reports a core refusal as a readable error that keeps its code', async () => {
      extension['ensureCoreIsReady'] = vi.fn().mockResolvedValue(undefined)
      vi.mocked(invoke).mockRejectedValue({
        code: 'MODEL_FILE_NOT_FOUND',
        message: 'The specified model file does not exist',
        details: '/models/m.gguf',
      })

      await expect(extension.load('m')).rejects.toThrow(
        'The specified model file does not exist (/models/m.gguf) [MODEL_FILE_NOT_FOUND]'
      )
    })

    it('does not load when the core is not ready for it', async () => {
      extension['ensureCoreIsReady'] = vi
        .fn()
        .mockRejectedValue(new Error('Atomic core settings conflict: ctx_size'))

      await expect(extension.load('m')).rejects.toThrow('settings conflict')
      expect(invoke).not.toHaveBeenCalledWith('atomic_core_call', expect.anything())
    })

    it('keeps the code on the error, so the web app can tell a cancel from a failure', async () => {
      extension['ensureCoreIsReady'] = vi.fn().mockResolvedValue(undefined)
      vi.mocked(invoke).mockRejectedValue({
        code: 'MODEL_LOAD_CANCELLED',
        message: 'The model load was cancelled.',
      })
      await expect(extension.load('m')).rejects.toMatchObject({
        code: 'MODEL_LOAD_CANCELLED',
        message: 'The model load was cancelled. [MODEL_LOAD_CANCELLED]',
      })
    })

    it('names the stages a watching caller waits on, with the page-cache fraction', async () => {
      extension['ensureCoreIsReady'] = vi.fn().mockResolvedValue(undefined)
      extension['isConfiguredBackendInstalled'] = vi.fn(async () => false)
      extension['modelFilePaths'] = vi.fn(async () => ['/data/llamacpp/models/m/model.gguf'])
      const session = { model_id: 'm', pid: 1, port: 2, api_key: 'k' }
      vi.mocked(invoke).mockImplementation(async (command, args) => {
        if (command === 'get_page_cache_resident_fraction') {
          expect(args).toEqual({ paths: ['/data/llamacpp/models/m/model.gguf'] })
          return 0.25
        }
        if (command === 'atomic_core_call') return { session, created: true }
        return undefined
      })
      const stages: unknown[] = []
      await extension.load('m', undefined, false, false, { onStage: (stage) => stages.push(stage) })
      expect(stages).toEqual([
        { kind: 'installingEngine' },
        { kind: 'loadingWeights', cachedFraction: 0.25 },
      ])

      // An installed engine has no install stage; an unreadable cache is `null`, never a failure.
      stages.length = 0
      extension['isConfiguredBackendInstalled'] = vi.fn(async () => true)
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command === 'get_page_cache_resident_fraction') throw new Error('no probe')
        if (command === 'atomic_core_call') return { session, created: true }
        return undefined
      })
      await extension.load('m', undefined, false, false, { onStage: (stage) => stages.push(stage) })
      expect(stages).toEqual([{ kind: 'loadingWeights', cachedFraction: null }])
    })

    it('cancels a load in flight through the core, and the load rejects as cancelled', async () => {
      extension['ensureCoreIsReady'] = vi.fn().mockResolvedValue(undefined)
      let rejectLoad!: (error: unknown) => void
      vi.mocked(invoke).mockImplementation(async (command, args) => {
        const { path } = args as { path: string }
        if (command === 'atomic_core_call' && path.endsWith('/load/cancel')) {
          rejectLoad({ code: 'MODEL_LOAD_CANCELLED', message: 'The model load was cancelled.' })
          return { cancelled: true }
        }
        if (command === 'atomic_core_call' && path.endsWith('/load'))
          return new Promise((_, reject) => (rejectLoad = reject))
        return undefined
      })
      expect(await extension.cancelLoad('m')).toBe(false)
      const load = extension.load('m')
      load.catch(() => {}) // the rejection lands before the assertion below attaches its handler
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(await extension.cancelLoad('m')).toBe(true)
      expect(invoke).toHaveBeenCalledWith('atomic_core_call', {
        method: 'POST',
        path: '/models/llamacpp-upstream/m/load/cancel',
        body: null,
      })
      await expect(load).rejects.toMatchObject({ code: 'MODEL_LOAD_CANCELLED' })
      expect(await extension.cancelLoad('m')).toBe(false)
    })

    it('unloads a session that came up before the cancel reached the core', async () => {
      extension['ensureCoreIsReady'] = vi.fn().mockResolvedValue(undefined)
      const session = { model_id: 'm', pid: 1, port: 2, api_key: 'k' }
      let resolveLoad!: (value: unknown) => void
      const unloads: string[] = []
      vi.mocked(invoke).mockImplementation(async (command, args) => {
        const { path } = args as { path: string }
        if (command !== 'atomic_core_call') return undefined
        if (path.endsWith('/load/cancel')) return { cancelled: false }
        if (path.endsWith('/unload')) {
          unloads.push(path)
          return { success: true }
        }
        if (path.endsWith('/load')) return new Promise((resolve) => (resolveLoad = resolve))
        return undefined
      })
      const load = extension.load('m')
      load.catch(() => {})
      await new Promise((resolve) => setTimeout(resolve, 0))
      const cancelling = extension.cancelLoad('m')
      await new Promise((resolve) => setTimeout(resolve, 5))
      resolveLoad({ session, created: true })
      expect(await cancelling).toBe(true)
      await expect(load).rejects.toMatchObject({ code: 'MODEL_LOAD_CANCELLED' })
      expect(unloads).toEqual(['/models/llamacpp-upstream/m/unload'])
    })
  })

  describe('unload', () => {
    it('asks the core to unload and returns its answer', async () => {
      vi.mocked(invoke).mockResolvedValue({ success: true })

      await expect(extension.unload('org/test-model')).resolves.toEqual({
        success: true,
      })
      expect(invoke).toHaveBeenCalledWith('atomic_core_call', {
        method: 'POST',
        path: '/models/llamacpp-upstream/org/test-model/unload',
        body: null,
      })
    })

    it('turns a core failure into an unsuccessful result instead of throwing', async () => {
      vi.mocked(invoke).mockRejectedValue({
        code: 'CORE_NOT_RUNNING',
        message: 'core is gone',
      })

      await expect(extension.unload('m')).resolves.toEqual({
        success: false,
        error: 'Failed to unload model: core is gone [CORE_NOT_RUNNING]',
      })
    })
  })

  describe('chat', () => {
    const coreSession = {
      model_id: 'test-model',
      pid: 123,
      port: 3000,
      api_key: 'test-key',
      provider: 'llamacpp-upstream',
    }

    it('should throw error if no active session found', async () => {
      vi.mocked(invoke).mockResolvedValue({ sessions: [] })
      const request = {
        model: 'nonexistent-model',
        messages: [{ role: 'user', content: 'Hello' }],
      }

      await expect(extension.chat(request)).rejects.toThrow(
        'No active session found'
      )
    })

    it('sends a non-streaming request to the port the core reports', async () => {
      vi.mocked(invoke).mockImplementation(async (command, args) =>
        command === 'atomic_core_call' &&
        (args as { path?: string }).path === '/sessions'
          ? { sessions: [coreSession] }
          : undefined
      )

      const mockResponse = {
        id: 'test-id',
        object: 'chat.completion',
        created: Date.now(),
        model: 'test-model',
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: 'Hello!' },
            finish_reason: 'stop',
          },
        ],
      }

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockResponse),
      })

      const request = {
        model: 'test-model',
        messages: [{ role: 'user', content: 'Hello' }],
        stream: false,
      }

      const result = await extension.chat(request)

      expect(result).toEqual(mockResponse)
      expect(fetch).toHaveBeenCalledWith('http://localhost:3000/health')
      expect(fetch).toHaveBeenCalledWith(
        'http://localhost:3000/v1/chat/completions',
        expect.objectContaining({
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer test-key',
          },
        })
      )
      // Liveness is the port answering; the core's pid is not in any table this process can ask.
      expect(
        vi.mocked(invoke).mock.calls.every(([command]) => command === 'atomic_core_call')
      ).toBe(true)
    })

    it('unloads a model whose server no longer answers and says so', async () => {
      vi.mocked(invoke).mockImplementation(async (command, args) =>
        command === 'atomic_core_call' &&
        (args as { path?: string }).path === '/sessions'
          ? { sessions: [coreSession] }
          : { success: true }
      )
      global.fetch = vi.fn().mockRejectedValue(new Error('connection refused'))

      await expect(
        extension.chat({
          model: 'test-model',
          messages: [{ role: 'user', content: 'Hello' }],
        } as any)
      ).rejects.toThrow('Model appears to have crashed')
      expect(invoke).toHaveBeenCalledWith('atomic_core_call', {
        method: 'POST',
        path: '/models/llamacpp-upstream/test-model/unload',
        body: null,
      })
    })
  })

  describe('delete', () => {
    it('should throw error if model does not exist', async () => {
      const { getJanDataFolderPath, joinPath, fs } = await import('@janhq/core')

      vi.mocked(getJanDataFolderPath).mockResolvedValue('/path/to/jan')
      vi.mocked(joinPath).mockImplementation((paths) =>
        Promise.resolve(paths.join('/'))
      )
      vi.mocked(fs.existsSync).mockResolvedValue(false)

      await expect(extension.delete('nonexistent-model')).rejects.toThrow(
        'Model nonexistent-model does not exist'
      )
    })

    it('should delete model successfully', async () => {
      const { getJanDataFolderPath, joinPath, fs } = await import('@janhq/core')

      vi.mocked(getJanDataFolderPath).mockResolvedValue('/path/to/jan')
      vi.mocked(joinPath).mockImplementation((paths) =>
        Promise.resolve(paths.join('/'))
      )
      vi.mocked(fs.existsSync).mockResolvedValue(true)
      vi.mocked(fs.rm).mockResolvedValue(undefined)

      await extension.delete('test-model')

      expect(fs.rm).toHaveBeenCalledWith(
        '/path/to/jan/llamacpp/models/test-model'
      )
    })
  })

  describe('migrateKvCacheDefaults', () => {
    beforeEach(() => {
      vi.mocked(localStorage.getItem).mockReturnValue(null)
    })

    it('should skip migration if already migrated', async () => {
      vi.mocked(localStorage.getItem).mockReturnValue('1')
      extension['config'] = { cache_type_k: 'f16', cache_type_v: 'f16' } as any
      extension['getSettings'] = vi.fn()

      await extension['migrateKvCacheDefaults']()

      expect(extension['getSettings']).not.toHaveBeenCalled()
    })

    it('should set migration key without calling updateSettings when no f16 values', async () => {
      extension['config'] = {
        cache_type_k: 'q8_0',
        cache_type_v: 'q8_0',
      } as any
      extension['getSettings'] = vi.fn()
      extension['updateSettings'] = vi.fn()

      await extension['migrateKvCacheDefaults']()

      expect(extension['getSettings']).not.toHaveBeenCalled()
      expect(extension['updateSettings']).not.toHaveBeenCalled()
      expect(localStorage.setItem).toHaveBeenCalledWith(
        'llamacpp_kv_cache_migrated_v1',
        '1'
      )
    })

    it('should migrate cache_type_k from f16 to q8_0', async () => {
      extension['config'] = { cache_type_k: 'f16', cache_type_v: 'q8_0' } as any
      extension['getSettings'] = vi.fn().mockResolvedValue([
        { key: 'cache_type_k', controllerProps: { value: 'f16' } },
        { key: 'cache_type_v', controllerProps: { value: 'q8_0' } },
      ])
      extension['updateSettings'] = vi.fn().mockResolvedValue(undefined)

      await extension['migrateKvCacheDefaults']()

      const updatedSettings = vi.mocked(extension['updateSettings']).mock
        .calls[0][0]
      expect(
        updatedSettings.find((s: any) => s.key === 'cache_type_k')
          .controllerProps.value
      ).toBe('q8_0')
      expect(
        updatedSettings.find((s: any) => s.key === 'cache_type_v')
          .controllerProps.value
      ).toBe('q8_0')
      expect(extension['config'].cache_type_k).toBe('q8_0')
      expect(localStorage.setItem).toHaveBeenCalledWith(
        'llamacpp_kv_cache_migrated_v1',
        '1'
      )
    })

    it('should migrate cache_type_v from f16 to q8_0', async () => {
      extension['config'] = { cache_type_k: 'q8_0', cache_type_v: 'f16' } as any
      extension['getSettings'] = vi.fn().mockResolvedValue([
        { key: 'cache_type_k', controllerProps: { value: 'q8_0' } },
        { key: 'cache_type_v', controllerProps: { value: 'f16' } },
      ])
      extension['updateSettings'] = vi.fn().mockResolvedValue(undefined)

      await extension['migrateKvCacheDefaults']()

      const updatedSettings = vi.mocked(extension['updateSettings']).mock
        .calls[0][0]
      expect(
        updatedSettings.find((s: any) => s.key === 'cache_type_v')
          .controllerProps.value
      ).toBe('q8_0')
      expect(extension['config'].cache_type_v).toBe('q8_0')
    })

    it('should migrate both cache types when both are f16', async () => {
      extension['config'] = { cache_type_k: 'f16', cache_type_v: 'f16' } as any
      extension['getSettings'] = vi.fn().mockResolvedValue([
        { key: 'cache_type_k', controllerProps: { value: 'f16' } },
        { key: 'cache_type_v', controllerProps: { value: 'f16' } },
      ])
      extension['updateSettings'] = vi.fn().mockResolvedValue(undefined)

      await extension['migrateKvCacheDefaults']()

      expect(extension['config'].cache_type_k).toBe('q8_0')
      expect(extension['config'].cache_type_v).toBe('q8_0')
      expect(localStorage.setItem).toHaveBeenCalledWith(
        'llamacpp_kv_cache_migrated_v1',
        '1'
      )
    })

    it('should not overwrite non-f16 values in settings during migration', async () => {
      extension['config'] = { cache_type_k: 'f16', cache_type_v: 'q4_0' } as any
      extension['getSettings'] = vi.fn().mockResolvedValue([
        { key: 'cache_type_k', controllerProps: { value: 'f16' } },
        { key: 'cache_type_v', controllerProps: { value: 'q4_0' } },
      ])
      extension['updateSettings'] = vi.fn().mockResolvedValue(undefined)

      await extension['migrateKvCacheDefaults']()

      const updatedSettings = vi.mocked(extension['updateSettings']).mock
        .calls[0][0]
      expect(
        updatedSettings.find((s: any) => s.key === 'cache_type_v')
          .controllerProps.value
      ).toBe('q4_0')
    })
  })

  describe('migrateFitDefaultOn', () => {
    const FORCED_OFF_KEY = 'llamacpp_fit_disabled_v1'
    const MIGRATION_KEY = 'llamacpp_fit_enabled_v2'
    const storage = (values: Record<string, string>) =>
      vi
        .mocked(localStorage.getItem)
        .mockImplementation((key: string) => values[key] ?? null)

    beforeEach(() => {
      storage({})
    })

    it('runs once', async () => {
      storage({ [MIGRATION_KEY]: '1', [FORCED_OFF_KEY]: '1' })
      extension['config'] = { fit: false } as any
      extension['getSettings'] = vi.fn()

      await extension['migrateFitDefaultOn']()

      expect(extension['getSettings']).not.toHaveBeenCalled()
    })

    it('leaves a profile alone that the old migration never touched', async () => {
      extension['config'] = { fit: false } as any
      extension['getSettings'] = vi.fn()
      extension['updateSettings'] = vi.fn()

      await extension['migrateFitDefaultOn']()

      expect(extension['updateSettings']).not.toHaveBeenCalled()
      expect(extension['config'].fit).toBe(false)
      expect(localStorage.setItem).toHaveBeenCalledWith(MIGRATION_KEY, '1')
    })

    it('re-enables fit where the old migration forced it off', async () => {
      // Nobody chose `false` on such a profile: the v1 migration wrote it for
      // everyone. Fit is the default again, so the profile follows.
      storage({ [FORCED_OFF_KEY]: '1' })
      extension['config'] = { fit: false, fit_ctx: 4096, fit_target: '1024' } as any
      extension['getSettings'] = vi.fn().mockResolvedValue([
        { key: 'fit', controllerProps: { value: false } },
        { key: 'ctx_size', controllerProps: { value: 2048 } },
      ])
      extension['updateSettings'] = vi.fn().mockResolvedValue(undefined)

      await extension['migrateFitDefaultOn']()

      const updated = vi.mocked(extension['updateSettings']).mock.calls[0][0]
      expect(updated.find((s: any) => s.key === 'fit').controllerProps.value).toBe(
        true
      )
      expect(
        updated.find((s: any) => s.key === 'ctx_size').controllerProps.value
      ).toBe(2048)
      expect(extension['config'].fit).toBe(true)
      expect(localStorage.removeItem).toHaveBeenCalledWith(FORCED_OFF_KEY)
      expect(localStorage.setItem).toHaveBeenCalledWith(MIGRATION_KEY, '1')
    })

    it('respects a user who configured fit themselves', async () => {
      // A non-default floor or target says fit was set up on purpose; their
      // `false` is a choice, not the old migration's leftover.
      storage({ [FORCED_OFF_KEY]: '1' })
      extension['config'] = { fit: false, fit_ctx: 8192, fit_target: '1024' } as any
      extension['getSettings'] = vi.fn()
      extension['updateSettings'] = vi.fn()

      await extension['migrateFitDefaultOn']()

      expect(extension['updateSettings']).not.toHaveBeenCalled()
      expect(extension['config'].fit).toBe(false)
      expect(localStorage.setItem).toHaveBeenCalledWith(MIGRATION_KEY, '1')
    })
  })

  describe('migrateConcurrentModeOff', () => {
    it('switches a stored Concurrent Mode off and leaves the rest alone', async () => {
      // The settings UI no longer shows the toggle, so a profile left with it
      // on would split the context across slots with no way back.
      extension['config'] = {
        concurrent_mode: true,
        concurrent_slots: 8,
      } as any
      extension['getSettings'] = vi.fn().mockResolvedValue([
        { key: 'concurrent_mode', controllerProps: { value: true } },
        { key: 'concurrent_slots', controllerProps: { value: 8 } },
      ])
      extension['updateSettings'] = vi.fn().mockResolvedValue(undefined)

      await extension['migrateConcurrentModeOff']()

      const updated = vi.mocked(extension['updateSettings']).mock.calls[0][0]
      expect(
        updated.find((s: any) => s.key === 'concurrent_mode').controllerProps
          .value
      ).toBe(false)
      expect(
        updated.find((s: any) => s.key === 'concurrent_slots').controllerProps
          .value
      ).toBe(8)
      expect(extension['config'].concurrent_mode).toBe(false)
    })

    it('writes nothing when Concurrent Mode is already off', async () => {
      extension['config'] = { concurrent_mode: false } as any
      extension['getSettings'] = vi.fn()
      extension['updateSettings'] = vi.fn()

      await extension['migrateConcurrentModeOff']()

      expect(extension['getSettings']).not.toHaveBeenCalled()
      expect(extension['updateSettings']).not.toHaveBeenCalled()
    })
  })
  describe('getRuntimeDeviceInfo', () => {
    it('reads the device from the session the core reports', async () => {
      const runtimeDevice = {
        loaded_backends: ['CUDA', 'CPU'],
        primary_device: 'CUDA0',
        gpu_layers_offloaded: 33,
        total_layers: 33,
      }
      vi.mocked(invoke).mockResolvedValue({
        sessions: [
          {
            model_id: 'test-model',
            pid: 7,
            port: 3000,
            provider: 'llamacpp-upstream',
            runtime_device: runtimeDevice,
          },
        ],
      })

      await expect(extension.getRuntimeDeviceInfo('test-model')).resolves.toEqual(
        runtimeDevice
      )
      // The plugin's process table never held a core-owned pid, so it is not asked.
      expect(
        vi.mocked(invoke).mock.calls.map(([command]) => command)
      ).toEqual(['atomic_core_call'])
    })

    it('answers null for a model that is not loaded or has no device yet', async () => {
      vi.mocked(invoke).mockResolvedValue({
        sessions: [{ model_id: 'other', provider: 'llamacpp-upstream' }],
      })
      await expect(extension.getRuntimeDeviceInfo('test-model')).resolves.toBeNull()

      vi.mocked(invoke).mockResolvedValue({
        sessions: [{ model_id: 'test-model', provider: 'llamacpp-upstream' }],
      })
      await expect(extension.getRuntimeDeviceInfo('test-model')).resolves.toBeNull()
    })

    it('never throws, because telemetry must not break a load', async () => {
      vi.mocked(invoke).mockRejectedValue(new Error('core is gone'))

      await expect(extension.getRuntimeDeviceInfo('test-model')).resolves.toBeNull()
    })
  })

  it('preserves the core error when listing loaded models fails', async () => {
    const failure = { code: 'IO_ERROR', message: 'Cannot read sessions' }
    vi.mocked(invoke).mockRejectedValueOnce(failure)
    await expect(extension.getLoadedModels()).rejects.toMatchObject({
      message: 'Cannot read sessions [IO_ERROR]',
      cause: failure,
    })
  })

  describe('getLoadedModels', () => {
    it('returns the models the core serves for this provider', async () => {
      vi.mocked(invoke).mockResolvedValue({
        sessions: [
          { model_id: 'model1', provider: 'llamacpp-upstream' },
          { model_id: 'model2', provider: 'llamacpp-upstream' },
          { model_id: 'tq-model', provider: 'llamacpp' },
        ],
      })

      const result = await extension.getLoadedModels()

      expect(result).toEqual(['model1', 'model2'])
    })
  })

  // Change unify-engine-lifecycle (6.3): the core writes `version_backend` on an update or an
  // activation, from this app or another client. The extension follows it without a restart, and
  // its next load imports nothing older.
  describe('a version_backend the core switched to', () => {
    const OLD = 'b10200/win-vulkan-x64'
    const NEW = 'b10300/win-cuda-13.3-x64'

    const setup = (coreValue = NEW) => {
      let stored = [
        {
          key: 'version_backend',
          controllerProps: { value: OLD, options: [{ value: OLD, name: OLD }] },
        },
      ]
      Object.assign(extension, {
        name: '@janhq/llamacpp-upstream-extension',
        getSettings: vi.fn(async () => structuredClone(stored)),
        updateSettings: vi.fn(async (next: typeof stored) => {
          stored = structuredClone(next)
        }),
      })
      vi.mocked(localStorage.setItem).mockImplementation((key, value) => {
        if (key === '@janhq/llamacpp-upstream-extension') stored = JSON.parse(value)
      })
      let values: Record<string, unknown> = { version_backend: OLD }
      const imports: unknown[] = []
      vi.mocked(invoke).mockImplementation(async (command, args) => {
        if (command === 'atomic_core_status') {
          return { attached: { instance_id: 'i', generation: 1 } }
        }
        const call = args as { method: string; path: string; body?: { values?: unknown } }
        if (call.method === 'POST' && call.path === '/settings/llamacpp-upstream/import') {
          imports.push(call.body?.values)
          return { status: 'imported', applied: [], conflicts: [], revision: 1 }
        }
        if (call.method === 'GET' && call.path === '/settings/llamacpp-upstream') {
          return { provider: 'llamacpp-upstream', revision: 2, values }
        }
        return undefined
      })
      return {
        stored: () => stored,
        imports,
        switchInCore: () => {
          values = { version_backend: coreValue }
        },
      }
    }

    it('shows it in the list, records its type and tells the page', async () => {
      const h = setup()
      h.switchInCore()
      vi.mocked(events.emit).mockClear()

      await extension['enqueueCoreSettingsMirror']()

      const setting = h.stored()[0]
      expect(setting.controllerProps.value).toBe(NEW)
      expect(setting.controllerProps.options).toContainEqual({ value: NEW, name: NEW })
      expect(events.emit).toHaveBeenCalledWith('settingsChanged', {
        key: 'version_backend',
        value: NEW,
      })
    })

    it('does not import the old value on the next load', async () => {
      const h = setup()
      await extension['ensureCoreIsReady']()
      h.switchInCore()

      await extension['enqueueCoreSettingsMirror']()
      await extension['ensureCoreIsReady']()

      expect(h.imports).toEqual([{ version_backend: OLD }])
    })
  })

  describe('configureBackends', () => {
    // Mirrors `settings.json`: `version_backend` ships with an empty options
    // list, so the list this method assembles is the only thing standing
    // between the stored value and core's `options[0]` fallback.
    const settingsSchema = [
      {
        key: 'version_backend',
        title: 'Version & Backend',
        controllerType: 'dropdown',
        controllerProps: { value: 'none', options: [], recommended: '' },
      },
    ]

    /** The stored-type preference as `configureBackends` reads and writes it. */
    const stubStoredType = (initial: string | null) => {
      let stored = initial
      extension['getStoredBackendType'] = vi.fn(() => stored)
      extension['setStoredBackendType'] = vi.fn((value: string) => {
        stored = value
      })
    }

    const registeredOptions = (registerSettings: ReturnType<typeof vi.fn>) => {
      const registered = (
        registerSettings.mock.calls.at(-1)?.[0] as any[]
      )?.find((s) => s.key === 'version_backend')
      return registered.controllerProps as {
        options: Array<{ value: string }>
        value: string
        recommended?: string
      }
    }

    beforeEach(() => {
      vi.stubGlobal('SETTINGS', settingsSchema)
      vi.mocked(mapOldBackendToNew).mockImplementation(async (b: string) => b)
      extension['getSettings'] = vi.fn().mockResolvedValue([])
      extension['updateSettings'] = vi.fn().mockResolvedValue(undefined)
    })

    it('keeps a local build selectable when the catalog has no available releases', async () => {
      vi.stubGlobal('IS_MAC', true)
      vi.stubGlobal('IS_WINDOWS', false)
      vi.stubGlobal('IS_LINUX', false)
      const saved = 'b10344/macos-arm64'
      extension['config'] = { version_backend: saved } as any
      extension['tryInstallBundledBackend'] = vi.fn().mockResolvedValue(null)
      vi.mocked(loadCatalog).mockResolvedValue(catalogOf())
      vi.mocked(getLocalInstalledBackends).mockResolvedValue([
        { version: 'b10344', backend: 'macos-arm64' },
      ])
      vi.mocked(isBackendInstalled).mockResolvedValue(true)
      stubStoredType(null)
      extension['getSetting'] = vi.fn().mockResolvedValue(saved)
      const register = vi.fn()
      extension['registerSettings'] = register
      await extension.configureBackends()
      expect(registeredOptions(register).options).toContainEqual(
        expect.objectContaining({ value: saved })
      )
      expect(extension['config'].version_backend).toBe(saved)
    })

    it('offers the saved release even when neither the manifest nor the disk has it', async () => {
      vi.stubGlobal('IS_MAC', true)
      vi.stubGlobal('IS_WINDOWS', false)
      vi.stubGlobal('IS_LINUX', false)

      const saved = 'b10344/macos-arm64'
      extension['config'] = { version_backend: saved } as any
      extension['tryInstallBundledBackend'] = vi.fn().mockResolvedValue(null)
      // The manifest advertises the newest tag only, and the saved build's
      // directory is gone — pruned by the update that installed b10405.
      vi.mocked(loadCatalog).mockResolvedValue(
        catalogOf({
          os_type: 'macos',
          arch_suffix: 'arm64',
          available: [{ version: 'b10405', backend: 'macos-arm64' }],
          recommended: 'b10405/macos-arm64',
          latest_by_type: { 'macos-arm64': 'b10405/macos-arm64' },
          static_variants: ['macos-arm64'],
        })
      )
      vi.mocked(getLocalInstalledBackends).mockResolvedValue([])
      vi.mocked(isBackendInstalled).mockResolvedValue(false)
      stubStoredType('macos-arm64')
      extension['getSetting'] = vi.fn().mockResolvedValue(saved)
      const registerSettings = vi.fn()
      extension['registerSettings'] = registerSettings

      await extension.configureBackends()

      const offered = registeredOptions(registerSettings).options.map(
        (o) => o.value
      )

      // Dropping the saved value from the list hands it to core's fallback,
      // which replaces it with `options[0]` — the `latest/` sentinel that
      // `reconcileBackendReleaseTag` cannot act on, leaving the provider with
      // no version check at all.
      expect(offered).toContain(saved)
      expect(offered).toContain('latest/macos-arm64')
    })

    it('marks the build the core recommends and reads the catalog once, with the app version', async () => {
      vi.stubGlobal('IS_MAC', false)
      vi.stubGlobal('IS_WINDOWS', true)
      vi.stubGlobal('IS_LINUX', false)

      const bundled = 'b10205/win-cpu-x64'
      extension['config'] = { version_backend: bundled } as any
      extension['tryInstallBundledBackend'] = vi.fn().mockResolvedValue(bundled)
      vi.mocked(loadCatalog).mockResolvedValue(
        catalogOf({
          available: [
            { version: 'b10205', backend: 'win-cpu-x64' },
            { version: 'b10205', backend: 'win-cuda-13.3-x64' },
          ],
          recommended: 'b10205/win-cuda-13.3-x64',
          latest_by_type: {
            'win-cpu-x64': bundled,
            'win-cuda-13.3-x64': 'b10205/win-cuda-13.3-x64',
          },
          static_variants: ['win-cpu-x64', 'win-cuda-13-x64', 'win-vulkan-x64'],
        })
      )
      vi.mocked(getLocalInstalledBackends).mockResolvedValue([
        { version: 'b10205', backend: 'win-cpu-x64' },
      ] as any)
      vi.mocked(isBackendInstalled).mockResolvedValue(true)
      stubStoredType(null)
      extension['getSetting'] = vi.fn().mockResolvedValue('none')
      const registerSettings = vi.fn()
      extension['registerSettings'] = registerSettings

      await extension.configureBackends()

      expect(loadCatalog).toHaveBeenCalledTimes(1)
      expect(loadCatalog).toHaveBeenCalledWith({ refresh: true, appVersion: '1.0.0' })
      const props = registeredOptions(registerSettings)
      // The recommendation is the core's; the dropdown marks it and can offer it.
      expect(props.recommended).toBe('b10205/win-cuda-13.3-x64')
      expect(props.options.map((o) => o.value)).toEqual(
        expect.arrayContaining([
          'latest/win-cuda-13-x64',
          'b10205/win-cuda-13.3-x64',
          bundled,
        ])
      )
      // The static sentinels come from the core's list, not the compile-time copy.
      expect(props.options.map((o) => o.value)).not.toContain(
        'latest/win-rocm-x64'
      )
    })

    it('recovers the installed build the core ranks best when the saved setting was lost', async () => {
      vi.stubGlobal('IS_MAC', false)
      vi.stubGlobal('IS_WINDOWS', true)
      vi.stubGlobal('IS_LINUX', false)

      const bundled = 'b10205/win-cpu-x64'
      const onDisk = 'b10205/win-cuda-13.3-x64'
      // WebView storage was wiped: no version_backend, no stored type.
      extension['config'] = { version_backend: '' } as any
      extension['tryInstallBundledBackend'] = vi.fn().mockResolvedValue(bundled)
      vi.mocked(loadCatalog).mockResolvedValue(
        catalogOf({
          available: [
            { version: 'b10205', backend: 'win-cpu-x64' },
            { version: 'b10205', backend: 'win-cuda-13.3-x64' },
          ],
          recommended: onDisk,
          recommended_installed: onDisk,
          latest_by_type: { 'win-cpu-x64': bundled, 'win-cuda-13.3-x64': onDisk },
          static_variants: ['win-cpu-x64', 'win-cuda-13-x64'],
        })
      )
      vi.mocked(getLocalInstalledBackends).mockResolvedValue([
        { version: 'b10205', backend: 'win-cpu-x64' },
        { version: 'b10205', backend: 'win-cuda-13.3-x64' },
      ] as any)
      vi.mocked(isBackendInstalled).mockResolvedValue(true)
      stubStoredType(null)
      extension['getSetting'] = vi.fn().mockResolvedValue('none')
      extension['getSettings'] = vi
        .fn()
        .mockResolvedValue([{ key: 'version_backend', controllerProps: { value: bundled } }])
      extension['updateSettings'] = vi.fn().mockResolvedValue(undefined)
      extension['registerSettings'] = vi.fn()

      await extension.configureBackends()

      // Without this the next branch would silently re-pin the bundled CPU
      // build and the user would lose their GPU backend on every restart.
      expect(extension['config'].version_backend).toBe(onDisk)
      expect(extension['setStoredBackendType']).toHaveBeenCalledWith(
        'win-cuda-13.3-x64'
      )
      // The bundled build was registered (and possibly mirrored to the core) before the catalog
      // answered, so the recovered value must be persisted too, not only held in memory.
      const persisted = vi
        .mocked(extension['updateSettings'])
        .mock.calls.flatMap(([settings]) => settings as Array<{ key: string; controllerProps: { value?: unknown } }>)
        .filter((item) => item.key === 'version_backend')
        .map((item) => item.controllerProps.value)
      expect(persisted).toContain(onDisk)
    })

    it('keeps the dropdown usable from the bundled build when the core cannot be reached', async () => {
      vi.stubGlobal('IS_MAC', false)
      vi.stubGlobal('IS_WINDOWS', true)
      vi.stubGlobal('IS_LINUX', false)

      const bundled = 'b10205/win-cpu-x64'
      extension['config'] = { version_backend: '' } as any
      extension['tryInstallBundledBackend'] = vi.fn().mockResolvedValue(bundled)
      vi.mocked(loadCatalog).mockRejectedValue(new Error('core unreachable'))
      vi.mocked(getLocalInstalledBackends).mockResolvedValue([])
      vi.mocked(isBackendInstalled).mockResolvedValue(true)
      stubStoredType(null)
      extension['getSetting'] = vi.fn().mockResolvedValue('none')
      const registerSettings = vi.fn()
      extension['registerSettings'] = registerSettings

      await expect(extension.configureBackends()).resolves.toBeUndefined()

      const props = registeredOptions(registerSettings)
      // The compile-time sentinels stand in for the core's `static_variants`,
      // and the bundled build is both the only candidate and the pick.
      expect(props.options.map((o) => o.value)).toEqual(
        expect.arrayContaining(['latest/win-cuda-13-x64', 'latest/win-rocm-x64', bundled])
      )
      expect(props.recommended).toBe(bundled)
      expect(props.value).toBe(bundled)
      expect(extension['config'].version_backend).toBe(bundled)
    })
  })

  describe('backend replacement', () => {
    const RECOMMENDED = 'b10205/win-cuda-13.3-x64'

    beforeEach(() => {
      vi.stubGlobal('IS_MAC', false)
      vi.stubGlobal('IS_WINDOWS', false)
      vi.mocked(localStorage.getItem).mockReset()
      vi.mocked(localStorage.setItem).mockReset()
      vi.mocked(localStorage.removeItem).mockReset()
      // The core commits an optimal-backend record before the UI copy is written; accept every
      // write at the next revision so the tests below see the copy follow the commit.
      vi.mocked(invoke).mockImplementation(async (command, args) => {
        const call = args as
          | { method?: string; path?: string; body?: { optimal?: unknown } }
          | undefined
        if (
          command === 'atomic_core_call' &&
          call?.method === 'PUT' &&
          call.path === '/backends/llamacpp-upstream/optimal'
        ) {
          return {
            status: 'updated',
            current: { revision: 1, optimal: call.body?.optimal ?? null },
          }
        }
        return undefined
      })
      extension['config'] = {
        version_backend: 'b9800/win-cpu-x64',
        device: '',
      } as any
    })

    afterEach(() => {
      delete (window as any).dispatchEvent
    })

    describe('resolveParkedBackendSentinel', () => {
      beforeEach(() => {
        vi.mocked(mapOldBackendToNew).mockImplementation(async (b: string) => b)
        ;(window as any).dispatchEvent = vi.fn()
      })

      it('publishes no update offer: the core’s versions answer is the only source', async () => {
        extension['config'] = {
          version_backend: 'b9937/win-cuda-13.3-x64',
        } as any
        extension.checkBackendForUpdates = vi.fn()

        await extension['resolveParkedBackendSentinel']()

        expect(extension.checkBackendForUpdates).not.toHaveBeenCalled()
        expect(coreRuntime.updateEngine).not.toHaveBeenCalled()
        expect(
          vi
            .mocked(localStorage.setItem)
            .mock.calls.filter(([key]) =>
              String(key).startsWith('atomic_engine_update_offer_')
            )
        ).toEqual([])
        expect((window as any).dispatchEvent).not.toHaveBeenCalled()
      })

      it('resolves a sentinel parked in the config through the core instead of skipping it', async () => {
        // A `latest/<variant>` value here is not a fresh install: it is what
        // core's `registerSettings()` leaves behind when the stored concrete
        // tag falls out of the options list. The core switches to the newest
        // build of that variant, downloading it only if it is not on disk.
        extension['config'] = {
          version_backend: 'latest/macos-arm64',
        } as any
        extension.checkBackendForUpdates = vi.fn()
        extension['resolveLatestBackendString'] = vi
          .fn()
          .mockResolvedValue('b11500/macos-arm64')
        vi.mocked(coreRuntime.updateEngine).mockResolvedValue({
          updated: true,
          active: { version: 'b11500', variant: 'macos-arm64' },
          retired: [],
          kept_in_use: [],
        })

        await extension['resolveParkedBackendSentinel']()

        // The pick is resolved here (a family id like `win-cuda-12-x64` has
        // no exact build); the core gets the concrete build and the task is
        // named after the pick the dialog opened on.
        expect(coreRuntime.updateEngine).toHaveBeenCalledWith({
          task_id: 'engine-update-llamacpp-upstream-latest_macos-arm64',
          target: { version: 'b11500', variant: 'macos-arm64' },
        })
        expect(extension.checkBackendForUpdates).not.toHaveBeenCalled()
        // The extension wrote nothing: the value comes back from the core.
        expect(extension['config'].version_backend).toBe('latest/macos-arm64')
      })

      it('keeps the working backend when the core cannot switch', async () => {
        const current = 'latest/win-vulkan-x64'
        extension['config'] = { version_backend: current } as any
        extension['resolveLatestBackendString'] = vi
          .fn()
          .mockResolvedValue('b11500/win-vulkan-x64')
        vi.mocked(coreRuntime.updateEngine).mockRejectedValue({
          code: 'BACKEND_TAG_UNRESOLVED',
          message: 'asset unavailable',
        })

        await expect(
          extension['resolveParkedBackendSentinel']()
        ).resolves.toBeUndefined()
        expect(extension['config'].version_backend).toBe(current)
      })
    })

    describe('resolveBackendSelection', () => {
      it('passes a concrete pick through', async () => {
        await expect(
          extension.resolveBackendSelection('b11400/win-vulkan-x64')
        ).resolves.toBe('b11400/win-vulkan-x64')
      })

      it('resolves a family pick to the newest concrete build, offline to the newest installed one', async () => {
        extension['resolveLatestBackendString'] = vi
          .fn()
          .mockResolvedValueOnce('b11500/win-cuda-12.4-x64')
          .mockResolvedValueOnce(null)
        extension['newestInstalledOfFamily'] = vi
          .fn()
          .mockResolvedValue('b11300/win-cuda-12.4-x64')

        await expect(
          extension.resolveBackendSelection('latest/win-cuda-12-x64')
        ).resolves.toBe('b11500/win-cuda-12.4-x64')
        await expect(
          extension.resolveBackendSelection('latest/win-cuda-12-x64')
        ).resolves.toBe('b11300/win-cuda-12.4-x64')
      })

      it('says what to do when the pick can be neither resolved nor found on disk', async () => {
        extension['resolveLatestBackendString'] = vi.fn().mockResolvedValue(null)
        extension['newestInstalledOfFamily'] = vi.fn().mockResolvedValue(null)

        await expect(
          extension.resolveBackendSelection('latest/win-rocm-x64')
        ).rejects.toThrow(/Install backend from file/)
      })
    })

    describe('recheckOptimalBackend', () => {
      const gpuRecord = {
        schemaVersion: 1,
        provider: 'llamacpp-upstream',
        detectedAt: 1_777_777_777_777,
        detectionKind: 'gpu',
        currentBackend: 'b9800/win-cpu-x64',
        idealBackendId: 'win-cuda-13.3-x64',
        recommendedBackend: RECOMMENDED,
        recommendedCategory: 'CUDA 13',
      }
      const cpuRecord = {
        schemaVersion: 1,
        provider: 'llamacpp-upstream',
        detectedAt: 1_888_888_888_888,
        detectionKind: 'cpu-optimal',
        currentBackend: 'b9800/win-cpu-x64',
        recommendedCategory: 'CPU',
      }
      const recommendation = {
        currentBackend: 'b9800/win-cpu-x64',
        recommendedBackend: RECOMMENDED,
        recommendedCategory: 'CUDA 13',
        provider: 'llamacpp-upstream',
        version: 'b10205',
        backendId: 'win-cuda-13.3-x64',
      }

      const coreAnswers = (
        over: Parameters<typeof recommendationOf>[0]
      ) =>
        vi
          .mocked(coreRuntime.recommendBackend)
          .mockResolvedValue(recommendationOf(over))

      const putCalls = () =>
        vi
          .mocked(invoke)
          .mock.calls.filter(
            ([command, args]) =>
              command === 'atomic_core_call' &&
              (args as { method?: string } | undefined)?.method === 'PUT'
          )

      it('surfaces the recommendation the core made, once, and mirrors the record it stored', async () => {
        coreAnswers({
          outcome: 'recommend',
          detection: { kind: 'gpu', backend: 'win-cuda-13.3-x64' },
          record: gpuRecord,
          revision: 4,
          optimal: gpuRecord,
          recommendation,
        })

        const result = await extension.recheckOptimalBackend()

        // A recheck is the user asking: the core refreshes the catalog and
        // detects under its own guard; the extension sends the facts it holds.
        expect(coreRuntime.recommendBackend).toHaveBeenCalledTimes(1)
        expect(coreRuntime.recommendBackend).toHaveBeenCalledWith(
          expect.objectContaining({
            mode: 'recheck',
            current_backend: 'b9800/win-cpu-x64',
            app_version: '1.0.0',
          })
        )
        expect(result).toEqual(recommendation)
        expect(localStorage.setItem).toHaveBeenCalledWith(
          'llama_cpp_better_backend_recommendation',
          JSON.stringify(result)
        )
        // The record is the core's, already committed at revision 4; the UI
        // copy follows it and nothing is written back.
        expect(localStorage.setItem).toHaveBeenCalledWith(
          OPTIMAL_BACKEND_CACHE_KEY,
          JSON.stringify(gpuRecord)
        )
        expect(extension['optimalRevision']).toBe(4)
        expect(putCalls()).toEqual([])

        // Emitted once, from the response. The core's own
        // `backend:better-detected` is deliberately not relayed, or the dialog
        // would open twice.
        const { events, AppEvent } = await import('@janhq/core')
        const emitted = vi
          .mocked(events.emit)
          .mock.calls.filter(([name]) => name === AppEvent.onBetterBackendDetected)
        expect(emitted).toEqual([[AppEvent.onBetterBackendDetected, result]])
        // A recommendation was produced, so there is no "why nothing" to give.
        expect(extension.getLastRecheckOutcome()).toBeNull()
      })

      it('stamps its own provider id on the payload', async () => {
        coreAnswers({
          outcome: 'recommend',
          record: gpuRecord,
          revision: 2,
          optimal: gpuRecord,
          recommendation: { ...recommendation, provider: 'somebody-else' },
        })

        const result = await extension.recheckOptimalBackend()

        expect(result?.provider).toBe('llamacpp-upstream')
      })

      it.each([
        ['cpu_optimal', cpuRecord],
        ['already_optimal', { ...gpuRecord, currentBackend: RECOMMENDED }],
        ['no_catalog_entry', null],
      ] as const)(
        'returns nothing, records the outcome %s and forgets any stale recommendation',
        async (outcome, record) => {
          coreAnswers({ outcome, record, revision: 3, optimal: record })

          await expect(extension.recheckOptimalBackend()).resolves.toBeNull()

          // The core's outcome strings are the telemetry vocabulary, verbatim.
          expect(extension.getLastRecheckOutcome()).toBe(outcome)
          expect(localStorage.removeItem).toHaveBeenCalledWith(
            'llama_cpp_better_backend_recommendation'
          )
          expect(localStorage.setItem).not.toHaveBeenCalledWith(
            'llama_cpp_better_backend_recommendation',
            expect.anything()
          )
          // The mirror follows whatever the core stored — a record, or the
          // cleared slot a `no_catalog_entry` recheck leaves behind.
          if (record) {
            expect(localStorage.setItem).toHaveBeenCalledWith(
              OPTIMAL_BACKEND_CACHE_KEY,
              JSON.stringify(record)
            )
          } else {
            expect(localStorage.removeItem).toHaveBeenCalledWith(
              OPTIMAL_BACKEND_CACHE_KEY
            )
          }
          expect(extension['optimalRevision']).toBe(3)
          expect(putCalls()).toEqual([])

          const { events, AppEvent } = await import('@janhq/core')
          expect(events.emit).not.toHaveBeenCalledWith(
            AppEvent.onBetterBackendDetected,
            expect.anything()
          )
        }
      )

      it('raises a distinct signal when the core could not complete detection', async () => {
        coreAnswers({
          outcome: 'detection_failed',
          detection: { kind: 'detection-failed' },
          revision: 7,
          optimal: cpuRecord,
        })

        await expect(extension.recheckOptimalBackend()).rejects.toThrow(
          'BACKEND_DETECTION_FAILED'
        )

        // The current backend, the mirror and any earlier recommendation stay
        // untouched — the store was not written, so neither is its copy.
        expect(localStorage.setItem).not.toHaveBeenCalled()
        expect(localStorage.removeItem).not.toHaveBeenCalled()
        expect(extension['optimalRevision']).toBe(0)
      })

      it('treats a core that does not answer as a detection failure', async () => {
        vi.mocked(coreRuntime.recommendBackend).mockRejectedValue(
          new Error('core unreachable')
        )

        await expect(extension.recheckOptimalBackend()).rejects.toThrow(
          BACKEND_DETECTION_FAILED
        )
        expect(localStorage.setItem).not.toHaveBeenCalled()
      })

      it('makes no core call on macOS', async () => {
        vi.stubGlobal('IS_MAC', true)

        await expect(extension.recheckOptimalBackend()).resolves.toBeNull()

        expect(coreRuntime.recommendBackend).not.toHaveBeenCalled()
        expect(extension.getLastRecheckOutcome()).toBe('mac')
      })

      it('does not mirror a record that arrives after the attachment changed', async () => {
        vi.mocked(coreRuntime.recommendBackend).mockImplementation(async () => {
          // A snapshot from a new attachment generation lands mid-call.
          extension['optimalEpoch']++
          return recommendationOf({
            outcome: 'cpu_optimal',
            record: cpuRecord,
            revision: 9,
            optimal: cpuRecord,
          })
        })

        await expect(extension.recheckOptimalBackend()).resolves.toBeNull()

        expect(localStorage.setItem).not.toHaveBeenCalledWith(
          OPTIMAL_BACKEND_CACHE_KEY,
          expect.anything()
        )
        expect(extension['optimalRevision']).toBe(0)
        // The outcome is still the core's; only the stale mirror is skipped.
        expect(extension.getLastRecheckOutcome()).toBe('cpu_optimal')
      })
    })

    describe('optimal backend cache', () => {
      const gpuRecord = {
        schemaVersion: 1,
        provider: 'llamacpp-upstream',
        detectedAt: 1_777_777_777_777,
        detectionKind: 'gpu',
        currentBackend: 'b9800/win-cpu-x64',
        idealBackendId: 'win-cuda-13.3-x64',
        recommendedBackend: RECOMMENDED,
        recommendedCategory: 'CUDA 13',
      }
      const cpuRecord = {
        schemaVersion: 1,
        provider: 'llamacpp-upstream',
        detectedAt: 1_888_888_888_888,
        detectionKind: 'cpu-optimal',
        currentBackend: 'b9800/win-cpu-x64',
        recommendedCategory: 'CPU',
      }

      it('mirrors the record the core stored on a silent refresh, without recommendation side effects', async () => {
        vi.mocked(coreRuntime.recommendBackend).mockResolvedValue(
          recommendationOf({
            mode: 'refresh',
            outcome: 'recommend',
            detection: { kind: 'gpu', backend: 'win-cuda-13.3-x64' },
            record: gpuRecord,
            revision: 3,
            optimal: gpuRecord,
            recommendation: {
              currentBackend: 'b9800/win-cpu-x64',
              recommendedBackend: RECOMMENDED,
              recommendedCategory: 'CUDA 13',
              provider: 'llamacpp-upstream',
              version: 'b10205',
              backendId: 'win-cuda-13.3-x64',
            },
          })
        )

        const result = await extension.refreshOptimalBackendCache()

        expect(coreRuntime.recommendBackend).toHaveBeenCalledWith(
          expect.objectContaining({
            mode: 'refresh',
            current_backend: 'b9800/win-cpu-x64',
            assume_no_gpu: false,
          })
        )
        expect(result).toEqual(gpuRecord)
        expect(localStorage.setItem).toHaveBeenCalledTimes(1)
        expect(localStorage.setItem).toHaveBeenCalledWith(
          OPTIMAL_BACKEND_CACHE_KEY,
          JSON.stringify(gpuRecord)
        )
        expect(localStorage.removeItem).not.toHaveBeenCalled()
        expect(extension['optimalRevision']).toBe(3)

        const { events, AppEvent } = await import('@janhq/core')
        expect(events.emit).not.toHaveBeenCalledWith(
          AppEvent.onBetterBackendDetected,
          expect.anything()
        )
      })

      it('hands the confirmed CPU-only fast path to the core as assume_no_gpu', async () => {
        vi.mocked(coreRuntime.recommendBackend).mockResolvedValue(
          recommendationOf({
            mode: 'refresh',
            outcome: 'cpu_optimal',
            record: cpuRecord,
            revision: 2,
            optimal: cpuRecord,
          })
        )

        const result = await extension.refreshOptimalBackendCache({
          hardwareHasNoGpu: true,
        })

        expect(coreRuntime.recommendBackend).toHaveBeenCalledWith(
          expect.objectContaining({ mode: 'refresh', assume_no_gpu: true })
        )
        expect(result).toEqual(cpuRecord)
        expect(localStorage.setItem).toHaveBeenCalledWith(
          OPTIMAL_BACKEND_CACHE_KEY,
          JSON.stringify(cpuRecord)
        )
      })

      it('preserves a successful cache when detection fails', async () => {
        const previous = {
          schemaVersion: 1,
          provider: 'llamacpp-upstream',
          detectedAt: 1_700_000_000_000,
          detectionKind: 'cpu-optimal',
          currentBackend: 'b9800/win-cpu-x64',
          recommendedCategory: 'CPU',
        }
        vi.mocked(localStorage.getItem).mockImplementation((key: string) =>
          key === OPTIMAL_BACKEND_CACHE_KEY ? JSON.stringify(previous) : null
        )
        vi.mocked(coreRuntime.recommendBackend).mockResolvedValue(
          recommendationOf({
            mode: 'refresh',
            outcome: 'detection_failed',
            detection: { kind: 'detection-failed' },
            revision: 5,
            optimal: previous,
          })
        )

        await expect(extension.refreshOptimalBackendCache()).rejects.toThrow(
          BACKEND_DETECTION_FAILED
        )

        expect(localStorage.setItem).not.toHaveBeenCalled()
        expect(localStorage.removeItem).not.toHaveBeenCalled()
        expect(extension.getCachedOptimalBackend()).toEqual(previous)
      })

      it('makes no core call on macOS', async () => {
        vi.stubGlobal('IS_MAC', true)

        await expect(extension.refreshOptimalBackendCache()).resolves.toBeNull()

        expect(coreRuntime.recommendBackend).not.toHaveBeenCalled()
      })

      it('returns only validated cached records', () => {
        vi.mocked(localStorage.getItem).mockReturnValue(
          JSON.stringify({
            schemaVersion: 1,
            provider: 'llamacpp-upstream',
            detectedAt: 1_700_000_000_000,
            detectionKind: 'gpu',
            currentBackend: 'b9800/win-cpu-x64',
            idealBackendId: 'win-cuda-13.3-x64',
            recommendedBackend: 'latest/win-cuda-13.3-x64',
            recommendedCategory: 'CUDA 13',
          })
        )

        expect(extension.getCachedOptimalBackend()).toBeNull()
      })
    })
  })
})

describe('transcription model compatibility', () => {
  const CANONICAL_ID = 'ggml-org/Voxtral-Mini-3B-2507-Q4_K_M'
  const IMPORTED_ID =
    'ggml-org/Voxtral-Mini-3B-2507-GGUF/Voxtral-Mini-3B-2507-Q4_K_M'
  const WEIGHTS_PATH =
    'E:/huggingface/hub/models--ggml-org--Voxtral-Mini-3B-2507-GGUF/snapshots/abc/Voxtral-Mini-3B-2507-Q4_K_M.gguf'
  const voiceModel = (
    id: string,
    overrides: Partial<TranscriptionModelLike> = {}
  ) => ({
    id,
    name: id,
    providerId: 'llamacpp-upstream',
    port: 0,
    sizeBytes: 3_188_716_000,
    capabilities: ['audio_to_text'],
    missing: false,
    path: WEIGHTS_PATH,
    ...overrides,
  })
  const imported = voiceModel(IMPORTED_ID)
  const session = {
    port: 8081,
    api_key: 'local-key',
    model_id: IMPORTED_ID,
  } as SessionInfo

  let extension: llamacpp_extension
  beforeEach(() => {
    vi.clearAllMocks()
    extension = new llamacpp_extension()
  })
  afterEach(() => vi.restoreAllMocks())

  it('recognizes the canonical entry and imported copies of the same weights', () => {
    expect(isTranscriptionModel(voiceModel(CANONICAL_ID))).toBe(true)
    expect(isTranscriptionModel(imported)).toBe(true)
    const q8Id = IMPORTED_ID.replace('Q4_K_M', 'Q8_0')
    expect(
      isTranscriptionModel(
        voiceModel(q8Id, { path: 'E:/models/Voxtral-Mini-3B-2507-Q8_0.gguf' })
      )
    ).toBe(false)
    expect(isTranscriptionModel({ ...imported, capabilities: ['vision'] })).toBe(false)
    expect(isTranscriptionModel({ ...imported, path: 'E:/models/other.gguf' })).toBe(false)
    expect(isTranscriptionModel({ ...imported, missing: true })).toBe(false)
    expect(findTranscriptionModel([imported, voiceModel(CANONICAL_ID)])?.id).toBe(CANONICAL_ID)
    expect(findTranscriptionModel([imported])?.id).toBe(IMPORTED_ID)
  })

  it('loads and releases an imported voice model under its own id', async () => {
    vi.spyOn(extension, 'list').mockResolvedValue([imported])
    const resolveSession = vi.spyOn(extension as any, 'resolveSession').mockResolvedValue(undefined)
    const load = vi.spyOn(extension, 'load').mockResolvedValue(session)
    const unload = vi.spyOn(extension, 'unload').mockResolvedValue({ success: true })
    vi.mocked(global.fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ modalities: { audio: true } }),
    } as Response)
    try {
      await expect(extension.ensureTranscriptionModel()).resolves.toBe(session)
      expect(resolveSession).toHaveBeenNthCalledWith(1, CANONICAL_ID)
      expect(resolveSession).toHaveBeenNthCalledWith(2, IMPORTED_ID)
      expect(load).toHaveBeenCalledWith(IMPORTED_ID, expect.any(Object), false, true)
    } finally {
      await extension.releaseTranscriptionModel()
    }
    expect(unload).toHaveBeenCalledWith(IMPORTED_ID)
  })

  it('reuses a live imported session without loading it again', async () => {
    vi.spyOn(extension, 'list').mockResolvedValue([imported])
    vi.spyOn(extension as any, 'resolveSession').mockImplementation(async (id: string) =>
      id === IMPORTED_ID ? session : undefined
    )
    const load = vi.spyOn(extension, 'load')
    const unload = vi.spyOn(extension, 'unload').mockResolvedValue({ success: true })
    try {
      await expect(extension.ensureTranscriptionModel()).resolves.toBe(session)
      expect(load).not.toHaveBeenCalled()
    } finally {
      await extension.releaseTranscriptionModel()
    }
    expect(unload).toHaveBeenCalledWith(IMPORTED_ID)
  })
})
