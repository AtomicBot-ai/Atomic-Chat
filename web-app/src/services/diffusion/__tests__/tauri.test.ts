import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockIPC } from '@tauri-apps/api/mocks'
import type { InvokeArgs } from '@tauri-apps/api/core'

// The official IPC mock swallows `plugin:event|unlisten`, so the detach path
// can only be observed by stubbing the event module itself.
const listen = vi.fn()
vi.mock('@tauri-apps/api/event', () => ({
  listen: (...args: unknown[]) => listen(...args),
}))

const { TauriDiffusionService, EVENT_MAP, RESET_EVENT } = await import('../tauri')
type DiffusionEvent = import('../types').DiffusionEvent
type DiffusionStatus = import('../types').DiffusionStatus

const status: DiffusionStatus = {
  configured: true,
  install: { state: 'not-installed' },
  model: { state: 'unloaded', loaded: null },
  activeJob: null,
  activeVideoJob: null,
  outputDir: '/data/images',
  videoOutputDir: '/data/videos',
  idleUnloadSecs: 600,
}

type Call = { method: string; path: string; body: unknown }

const ESTIMATE = {
  memory: {
    requiredBytes: 9e9,
    budgetBytes: 14.6e9,
    pool: 'unified',
    verdict: 'fits',
  },
  seconds: { low: 160, high: 640 },
  basis: 'heuristic',
}

describe('TauriDiffusionService.coreInstance', () => {
  it('reads the attached instance from the core snapshot, and null when it cannot', async () => {
    mockIPC((command: string) => {
      expect(command).toBe('atomic_core_snapshot')
      return { generation: 2, snapshot: { instance_id: 'instance-a' } }
    })
    expect(await new TauriDiffusionService().coreInstance()).toBe('instance-a')

    mockIPC(() => {
      throw { code: 'CORE_UNREACHABLE', message: 'no core' }
    })
    expect(await new TauriDiffusionService().coreInstance()).toBeNull()
  })
})

describe('TauriDiffusionService commands', () => {
  let calls: Call[]
  let service: InstanceType<typeof TauriDiffusionService>

  beforeEach(() => {
    calls = []
    mockIPC((command: string, args?: InvokeArgs) => {
      expect(command).toBe('atomic_core_call')
      const call = args as Call
      calls.push(call)
      const route = `${call.method} ${call.path.split('?')[0]}`
      switch (route) {
        case 'PUT /diffusion/config':
        case 'GET /diffusion/status':
        case 'PUT /diffusion/output-dir':
          return status
        case 'POST /diffusion/jobs':
          return { jobId: 'job-1' }
        case 'GET /diffusion/jobs/job-1':
          return { job: null }
        case 'POST /diffusion/jobs/job-1/cancel':
          return { cancelled: true, serverStopped: false }
        case 'GET /diffusion/model-files':
          return { files: [{ relativePath: 'z-image/x.gguf' }] }
        case 'GET /diffusion/gallery':
          return { items: [], hasMore: false, total: 0 }
        case 'GET /diffusion/gallery/job-1-00':
          return { item: { id: 'job-1-00' } }
        case 'GET /diffusion/magi2':
        case 'POST /diffusion/magi2/install':
        case 'POST /diffusion/magi2/cancel':
          return { state: 'hidden' }
        case 'POST /diffusion/video/jobs':
          return { jobId: 'vjob-1' }
        case 'GET /diffusion/video/jobs/vjob-1':
          return { job: { id: 'vjob-1', state: 'queued' } }
        case 'POST /diffusion/video/jobs/vjob-1/cancel':
          return { cancelled: true, serverStopped: false }
        case 'GET /diffusion/video/gallery':
          return { items: [], hasMore: false, total: 0 }
        case 'GET /diffusion/video/gallery/vjob-1':
          return { item: { id: 'vjob-1' } }
        case 'PUT /diffusion/video/gallery/vjob-1/poster':
          return { id: 'vjob-1', posterPath: '/data/videos/vjob-1.thumb.png' }
        case 'POST /diffusion/video/estimate':
          if ((call.body as { width: number }).width === 404)
            throw { code: 'HTTP_404', message: 'Not found' }
          return { estimate: ESTIMATE }
        default:
          return {}
      }
    })
    service = new TauriDiffusionService()
  })

  it('is the supported implementation', () => {
    expect(service.isSupported()).toBe(true)
  })

  it('calls one core route per operation, with the interface parameters as the body', async () => {
    await service.configure({ dataFolder: '/data', idleUnloadSecs: 600 })
    await service.getStatus()
    await service.listModelFiles()
    await service.deleteModelFile('/data/diffusion/models/z-image/x.gguf')
    await service.unloadModel()
    await service.touchIdle()
    await service.getJob('job-1')
    await service.cancelJob('job-1')
    await service.listGallery({ offset: 0, limit: 60 })
    await service.listGallery({ offset: 60, limit: 60, includeArchived: true })
    await service.getGalleryItem('job-1-00')
    await service.deleteGalleryItems(['job-1-00', 'job-1-01'])
    await service.setGalleryFlags('job-1-00', { pinned: true })
    await service.exportGalleryItem('job-1-00', '/tmp/out.png')
    await service.setOutputDir('/elsewhere')

    expect(calls).toEqual([
      { method: 'PUT', path: '/diffusion/config', body: { dataFolder: '/data', idleUnloadSecs: 600 } },
      { method: 'GET', path: '/diffusion/status', body: null },
      { method: 'GET', path: '/diffusion/model-files', body: null },
      {
        method: 'POST',
        path: '/diffusion/model-files/delete',
        body: { path: '/data/diffusion/models/z-image/x.gguf' },
      },
      { method: 'POST', path: '/diffusion/model/unload', body: null },
      { method: 'POST', path: '/diffusion/idle/touch', body: null },
      { method: 'GET', path: '/diffusion/jobs/job-1', body: null },
      { method: 'POST', path: '/diffusion/jobs/job-1/cancel', body: null },
      { method: 'GET', path: '/diffusion/gallery?offset=0&limit=60', body: null },
      { method: 'GET', path: '/diffusion/gallery?offset=60&limit=60&includeArchived=true', body: null },
      { method: 'GET', path: '/diffusion/gallery/job-1-00', body: null },
      { method: 'POST', path: '/diffusion/gallery/delete', body: { ids: ['job-1-00', 'job-1-01'] } },
      { method: 'PATCH', path: '/diffusion/gallery/job-1-00/flags', body: { pinned: true } },
      { method: 'POST', path: '/diffusion/gallery/job-1-00/export', body: { targetPath: '/tmp/out.png' } },
      { method: 'PUT', path: '/diffusion/output-dir', body: { path: '/elsewhere' } },
    ])
  })

  it('sends only the offered version to the Mini installer over the desktop relay', async () => {
    const version = 'master-1360-cf692c3'
    expect(await service.miniSetup('status')).toEqual({ state: 'hidden' })
    expect(await service.miniSetup('install', version)).toEqual({ state: 'hidden' })
    expect(await service.miniSetup('cancel', version)).toEqual({ state: 'hidden' })
    expect(calls).toEqual([
      { method: 'GET', path: '/diffusion/magi2', body: null },
      { method: 'POST', path: '/diffusion/magi2/install', body: { version } },
      { method: 'POST', path: '/diffusion/magi2/cancel', body: null },
    ])
  })

  it('calls one core route per video operation, unwrapping the lookups', async () => {
    await service.getVideoCapabilities()
    const started = await service.generateVideo({
      prompt: 'a cat walking',
      width: 768,
      height: 512,
      frames: 25,
      steps: 8,
      cfgScale: 1,
    })
    expect(started).toEqual({ jobId: 'vjob-1' })
    expect(await service.getVideoJob('vjob-1')).toEqual({ id: 'vjob-1', state: 'queued' })
    expect(await service.getVideoJob('nope')).toBeUndefined()
    await service.cancelVideoJob('vjob-1')
    await service.listVideoGallery({ offset: 0, limit: 60 })
    await service.listVideoGallery({ offset: 60, limit: 60, includeArchived: true })
    expect(await service.getVideoGalleryItem('vjob-1')).toEqual({ id: 'vjob-1' })
    await service.deleteVideoGalleryItems(['vjob-1'])
    await service.setVideoGalleryFlags('vjob-1', { archived: true })
    await service.exportVideoGalleryItem('vjob-1', '/tmp/out.webm')
    const poster = await service.setVideoPoster('vjob-1', 'data:image/png;base64,iVBORw0KGgo=')
    expect(poster.posterPath).toBe('/data/videos/vjob-1.thumb.png')

    expect(calls).toEqual([
      { method: 'GET', path: '/diffusion/video/capabilities', body: null },
      {
        method: 'POST',
        path: '/diffusion/video/jobs',
        body: { prompt: 'a cat walking', width: 768, height: 512, frames: 25, steps: 8, cfgScale: 1 },
      },
      { method: 'GET', path: '/diffusion/video/jobs/vjob-1', body: null },
      { method: 'GET', path: '/diffusion/video/jobs/nope', body: null },
      { method: 'POST', path: '/diffusion/video/jobs/vjob-1/cancel', body: null },
      { method: 'GET', path: '/diffusion/video/gallery?offset=0&limit=60', body: null },
      { method: 'GET', path: '/diffusion/video/gallery?offset=60&limit=60&includeArchived=true', body: null },
      { method: 'GET', path: '/diffusion/video/gallery/vjob-1', body: null },
      { method: 'POST', path: '/diffusion/video/gallery/delete', body: { ids: ['vjob-1'] } },
      { method: 'PATCH', path: '/diffusion/video/gallery/vjob-1/flags', body: { archived: true } },
      { method: 'POST', path: '/diffusion/video/gallery/vjob-1/export', body: { targetPath: '/tmp/out.webm' } },
      {
        method: 'PUT',
        path: '/diffusion/video/gallery/vjob-1/poster',
        body: { png: 'data:image/png;base64,iVBORw0KGgo=' },
      },
    ])
  })

  it('reaches the core\'s sd.cpp engine builds under /engine-builds/sd-cpp, snake_case bodies', async () => {
    await service.engineCatalog()
    await service.engineCatalog({ force: true })
    await service.checkEngineUpdate({ force: true })
    await service.installEngine({ task_id: 'diffusion-backend-master-900-abc-macos-arm64' })
    await service.installEngine({ task_id: 't', force: true })
    await service.removeEngineBuild('master-900/abc', 'macos-arm64')

    expect(calls).toEqual([
      { method: 'POST', path: '/engine-builds/sd-cpp/catalog', body: {} },
      { method: 'POST', path: '/engine-builds/sd-cpp/catalog', body: { force: true } },
      { method: 'POST', path: '/engine-builds/sd-cpp/updates', body: { force: true } },
      {
        method: 'POST',
        path: '/engine-builds/sd-cpp/install',
        body: { task_id: 'diffusion-backend-master-900-abc-macos-arm64' },
      },
      { method: 'POST', path: '/engine-builds/sd-cpp/install', body: { task_id: 't', force: true } },
      { method: 'DELETE', path: '/engine-builds/sd-cpp/master-900%2Fabc/macos-arm64', body: null },
    ])
  })

  it('returns the core\'s engine-build answers as they are', async () => {
    const catalog = {
      engine: 'sd-cpp',
      manifest: null,
      manifest_error: 'offline',
      host_backend_id: null,
      host_reason: 'Intel Macs are not supported.',
      installed: [],
      active: null,
    }
    mockIPC((_command: string, args?: InvokeArgs) => {
      const call = args as Call
      if (call.path === '/engine-builds/sd-cpp/catalog') return catalog
      if (call.path === '/engine-builds/sd-cpp/updates')
        return { update_needed: false, current: null, target: null }
      throw { code: 'ENGINE_INSTALL_IN_PROGRESS', message: 'busy' }
    })
    await expect(service.engineCatalog()).resolves.toEqual(catalog)
    await expect(service.checkEngineUpdate()).resolves.toEqual({
      update_needed: false,
      current: null,
      target: null,
    })
    await expect(service.installEngine({ task_id: 't' })).rejects.toEqual({
      code: 'ENGINE_INSTALL_IN_PROGRESS',
      message: 'busy',
    })
  })

  it('asks the core for a video estimate, and reads any refusal as no estimate', async () => {
    const request = {
      prompt: 'a cat walking',
      width: 768,
      height: 512,
      frames: 121,
      steps: 8,
      cfgScale: 1,
    }
    expect(await service.estimateVideo(request)).toEqual(ESTIMATE)
    expect(calls).toEqual([
      { method: 'POST', path: '/diffusion/video/estimate', body: request },
    ])
    // An older core has no such route: the relay rejects with its 404.
    expect(await service.estimateVideo({ ...request, width: 404 })).toBeNull()
  })

  it('passes the load and generate requests through unchanged', async () => {
    const load = {
      modelId: 'z-image:q4_k_m',
      family: 'z-image' as const,
      modality: 'image' as const,
      displayName: 'Z-Image Turbo Q4_K_M',
      files: { diffusionModel: '/m.gguf', vae: '/ae.safetensors', llm: '/qwen.safetensors' },
      defaults: { steps: 8, cfgScale: 1, width: 1024, height: 1024 },
      ranges: { steps: [1, 50] as [number, number], dims: [256, 2048] as [number, number], dimMultiple: 16 },
      offload: 'group' as const,
    }
    await service.loadModel(load)
    const generate = {
      prompt: 'a cat',
      width: 1024,
      height: 1024,
      steps: 8,
      cfgScale: 1,
      batchSize: 2,
      seed: 42,
    }
    await expect(service.generate(generate)).resolves.toEqual({ jobId: 'job-1' })
    await service.getCapabilities()

    expect(calls).toEqual([
      { method: 'POST', path: '/diffusion/model/load', body: load },
      { method: 'POST', path: '/diffusion/jobs', body: generate },
      { method: 'GET', path: '/diffusion/capabilities', body: null },
    ])
  })

  it('returns what the core answers, unwrapping the envelopes', async () => {
    await expect(service.getStatus()).resolves.toEqual(status)
    await expect(service.cancelJob('job-1')).resolves.toEqual({
      cancelled: true,
      serverStopped: false,
    })
    await expect(service.getJob('job-1')).resolves.toBeNull()
    await expect(service.listModelFiles()).resolves.toEqual([{ relativePath: 'z-image/x.gguf' }])
    await expect(service.getGalleryItem('job-1-00')).resolves.toEqual({ id: 'job-1-00' })
  })

  it('escapes ids in paths', async () => {
    await service.getJob('a/b c')
    expect(calls[0]?.path).toBe('/diffusion/jobs/a%2Fb%20c')
  })

  it('passes a core refusal through, so the banner can route on its code', async () => {
    mockIPC(() => {
      throw { code: 'JOB_BUSY', message: 'An image is already being generated.', details: 'job-1' }
    })
    await expect(service.generate({ prompt: 'x', width: 512, height: 512, steps: 4, cfgScale: 1, batchSize: 1 })).rejects.toEqual({
      code: 'JOB_BUSY',
      message: 'An image is already being generated.',
      details: 'job-1',
    })
  })
})

describe('TauriDiffusionService.subscribe', () => {
  beforeEach(() => {
    // A bare `listen.mockReset()` would return the mock, which Vitest runs as
    // a cleanup callback — and a pending `listen()` promise then hangs the hook.
    listen.mockReset()
  })

  it('listens on the six relayed core events and stamps the discriminant', async () => {
    const handlers = new Map<string, (event: { payload: unknown }) => void>()
    listen.mockImplementation(async (name: string, handler: (event: { payload: unknown }) => void) => {
      handlers.set(name, handler)
      return () => {}
    })
    const received: DiffusionEvent[] = []
    new TauriDiffusionService().subscribe((event) => received.push(event))
    await Promise.resolve()

    expect([...handlers.keys()]).toEqual([...Object.keys(EVENT_MAP), RESET_EVENT])
    handlers.get('atomic-core://diffusion:progress')!({
      payload: { jobId: 'job-1', progress: { phase: 'sampling', step: 3, totalSteps: 8 } },
    })
    handlers.get('atomic-core://diffusion:error')!({
      payload: { code: 'OUT_OF_MEMORY', message: 'boom' },
    })
    // A new core generation attached: the store has to configure it again,
    // and the instance behind it says whether running jobs survived.
    handlers.get(RESET_EVENT)!({ payload: { generation: 3, snapshot: {} } })
    handlers.get(RESET_EVENT)!({ payload: {} })
    handlers.get(RESET_EVENT)!({
      payload: { generation: 4, snapshot: { instance_id: 'instance-b' } },
    })
    expect(received).toEqual([
      {
        type: 'progress',
        jobId: 'job-1',
        progress: { phase: 'sampling', step: 3, totalSteps: 8 },
      },
      { type: 'error', code: 'OUT_OF_MEMORY', message: 'boom' },
      { type: 'reset', generation: 3, instanceId: null },
      { type: 'reset', generation: null, instanceId: null },
      { type: 'reset', generation: 4, instanceId: 'instance-b' },
    ])
  })

  it('detaches each listener once, even when unsubscribed twice', async () => {
    const unlistens = [...Object.keys(EVENT_MAP), RESET_EVENT].map(() => vi.fn())
    let index = 0
    listen.mockImplementation(async () => unlistens[index++])

    const unsubscribe = new TauriDiffusionService().subscribe(() => {})
    expect(unsubscribe()).toBeUndefined()
    expect(unsubscribe()).toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(unlistens.map((fn) => fn.mock.calls.length)).toEqual(unlistens.map(() => 1))
  })

  it('still detaches listeners whose registration finishes after unsubscribe', async () => {
    const resolvers: Array<(fn: () => void) => void> = []
    listen.mockImplementation(
      () =>
        new Promise<() => void>((resolve) => {
          resolvers.push(resolve)
        })
    )

    const unsubscribe = new TauriDiffusionService().subscribe(() => {})
    unsubscribe()
    const unlistens = resolvers.map(() => vi.fn())
    resolvers.forEach((resolve, i) => resolve(unlistens[i]))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(unlistens.map((fn) => fn.mock.calls.length)).toEqual(unlistens.map(() => 1))
  })
})
