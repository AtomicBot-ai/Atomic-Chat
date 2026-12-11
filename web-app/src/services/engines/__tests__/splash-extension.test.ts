import { beforeEach, describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import SplashExtension from '../../../../../extensions/splash-extension/src/index'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }))
vi.mock('@janhq/core', () => ({ AIEngine: class {} }))

const active = {
  tag: 'splash-1.8.0-r1',
  backend_id: 'macos-arm64-metal',
  origin: 'downloaded',
  active: true,
}

beforeEach(() => {
  vi.mocked(invoke).mockReset()
})

describe('Splash extension availability', () => {
  it('hides Splash when core rejects the host', async () => {
    vi.mocked(invoke).mockResolvedValue({
      active: null,
      host_backend_id: null,
      host_reason: 'Splash requires an Apple M3 or later.',
    })
    const extension = new SplashExtension()
    expect(await extension.refreshVisibility()).toBe(false)
    expect(extension.isHidden()).toBe(true)
    expect(extension.visibilityReason()).toBe(
      'Splash requires an Apple M3 or later.'
    )
  })

  it('explains why an older core cannot offer Splash', async () => {
    vi.mocked(invoke).mockRejectedValue({
      code: 'INVALID_ARGUMENT',
      message: 'Unknown engine',
    })
    const extension = new SplashExtension()
    expect(await extension.refreshVisibility()).toBe(false)
    expect(extension.visibilityKnown()).toBe(true)
    expect(extension.visibilityReason()).toBe(
      'Update Atomic Chat to use Splash.'
    )
  })

  it('keeps the active build available when an update fails and the manifest is unavailable', async () => {
    vi.mocked(invoke).mockResolvedValueOnce({
      active: null,
      host_backend_id: active.backend_id,
      manifest: { tag: active.tag },
    })
    const extension = new SplashExtension()
    expect(await extension.refreshVisibility()).toBe(true)
    expect(invoke).toHaveBeenLastCalledWith('atomic_core_call', {
      method: 'POST',
      path: '/engine-builds/splash/catalog',
      body: {},
    })

    vi.mocked(invoke).mockResolvedValueOnce({
      active,
      host_backend_id: null,
      manifest_error: 'Manifest unavailable',
    })
    expect(await extension.refreshVisibility()).toBe(true)
    expect(extension.isHidden()).toBe(false)
    expect(extension.visibilityReason()).toBeNull()
  })
})

it('lists and reads capabilities by exact Splash launch ID for equal public model IDs', async () => {
  const first = {
    model_id: 'owner/model', variant_id: 'q4', launch_id: 'splash-binding:' + 'a'.repeat(64),
    owner: { provider: 'splash', model_id: 'first' },
  }
  const second = {
    ...first, launch_id: 'splash-binding:' + 'b'.repeat(64),
    owner: { provider: 'external', model_id: 'second' },
  }
  vi.mocked(invoke).mockImplementation(async (_command, args) => {
    if (args?.path === '/snapshot') return { splash_bindings: [first, second] }
    if (args?.path === `/models/splash/${encodeURIComponent(first.launch_id)}/capabilities`) return { vision: true }
    if (args?.path === `/models/splash/${encodeURIComponent(second.launch_id)}/capabilities`) return { tools: true }
    throw new Error('Unexpected request')
  })
  const extension = new SplashExtension()
  expect(await extension.list()).toMatchObject([
    { id: first.launch_id, capabilities: ['vision'] },
    { id: second.launch_id, capabilities: ['tools'] },
  ])
  expect(await extension.get(first.model_id)).toBeUndefined()
  expect(await extension.get(second.launch_id)).toMatchObject({ splash: second })
})
