import { describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import AtomicEngine from './index'
import settings from '../settings.json'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@janhq/core', () => ({
  AIEngine: class {
    persisted: Record<string, unknown> = {}
    async updateSettings(changes: typeof settings) {
      for (const { key, controllerProps } of changes)
        this.persisted[key] = controllerProps.value
    }
  },
}))

const common = {
  context_length: 4096,
  timeout: 1800,
  mtp: true,
  download_dflash2: true,
}

function setup(preferences: Record<string, unknown>, draft = true) {
  const values: Record<string, unknown> = { ...common, ...preferences }
  const persisted = { ...values }
  const engine = new AtomicEngine('', 'atomic-engine')
  Object.assign(engine, {
    persisted,
    getSettings: async () =>
      settings.map(({ key, controllerProps }) => ({
        key,
        controllerProps: { value: persisted[key] ?? controllerProps.value },
      })),
  })
  const loads: unknown[] = []
  const imports: unknown[] = []
  const patches: unknown[] = []
  const checks: string[] = []
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'atomic_core_status')
      return { attached: { instance_id: 'owner', generation: 1 } }
    const { method, path, body } = args as {
      method: string
      path: string
      body: { model_id: string; values: Record<string, unknown> }
    }
    if (path === '/settings/atomic-engine/import') {
      imports.push(body)
      Object.assign(values, body.values)
      return { status: 'applied' }
    }
    if (path === '/settings/atomic-engine' && method === 'PATCH') {
      patches.push(body)
      Object.assign(values, body.values)
      return { revision: 1 }
    }
    if (path === '/settings/atomic-engine')
      return { values, revision: 1 }
    if (path === '/settings/atomic-engine/acknowledge') return
    if (path === '/models/atomic-engine/check') {
      const id = body.model_id
      checks.push(id)
      if (id === 'lookup-failure') throw new Error('check unavailable')
      return {
        models:
          id === 'deepseek'
            ? [{ id, runtime: 'maya-ds4', capabilities: { dspark: draft } }]
            : [{ id, capabilities: { mtp: true } }],
      }
    }
    if (path.endsWith('/load')) {
      loads.push(body)
      return { session: { model_id: 'model', port: 1234 } }
    }
    throw new Error('Unexpected request ' + path)
  })
  return { engine, loads, imports, checks, patches, values, persisted }
}

it('syncs DFlash2 opt-out and reset before any direct API load without reimporting mirrors', async () => {
  const { engine, imports, loads, patches, values, persisted } = setup({})
  for (const value of [false, true]) {
    await engine.updateSettings([{ key: 'download_dflash2', controllerProps: { value } }])
    expect(patches.at(-1)).toEqual({ values: { download_dflash2: value } })
    expect(values.download_dflash2).toBe(value)
    expect(persisted.download_dflash2).toBe(value)
  }
  expect(patches).toHaveLength(2)
  expect(imports).toHaveLength(1)
  expect(loads).toEqual([])
})

it('writes an explicit opt-out even when it matches the old baseline after a CLI change', async () => {
  const { engine, imports, patches, values, persisted } = setup({ download_dflash2: false })
  await engine.syncSettings()
  values.download_dflash2 = true
  values.context_length = 8192
  await engine['coreSettings'].mirror()
  expect(persisted.download_dflash2).toBe(true)
  await engine.updateSettings([{ key: 'download_dflash2', controllerProps: { value: false } }])
  expect(patches).toEqual([{ values: { download_dflash2: false } }])
  expect(values.download_dflash2).toBe(false)
  expect(persisted.download_dflash2).toBe(false)
  expect(values.context_length).toBe(8192)
  expect(imports).toHaveLength(1)
})

it('imports the DFlash2 download preference independently of Maya overrides', async () => {
  const { engine, imports, loads } = setup({ download_dflash2: false })
  await engine.load('muse')
  expect(imports).toEqual([{ values: { ...common, download_dflash2: false } }])
  expect(loads).toEqual([{}])
})

describe('DFlash2 load proxy', () => {
  const key = 'setting-proxy-config'
  const save = (state: Record<string, unknown>) =>
    localStorage.setItem(key, JSON.stringify({ state }))

  it('keeps credentials in this load body only and reads changes on the next load', async () => {
    const { engine, imports, loads } = setup({})
    const overrides = { context_length: 2048 }
    try {
      save({
        proxyEnabled: true,
        proxyUrl: 'socks5://proxy.example:1080',
        proxyUsername: 'user',
        proxyPassword: 'test-password',
        noProxy: ' localhost, , *.example.org ',
        proxyIgnoreSSL: true,
      })
      await engine.load('nano', overrides)
      expect(invoke).toHaveBeenLastCalledWith('atomic_core_call', {
        method: 'POST',
        path: '/models/atomic-engine/nano/load',
        body: {
          overrides: { context_length: 2048 },
          proxy: {
            url: 'socks5://proxy.example:1080',
            username: 'user',
            password: 'test-password',
            no_proxy: ['localhost', '*.example.org'],
            ignore_ssl: true,
          },
        },
      })
      save({ proxyEnabled: false, proxyUrl: 'http://proxy.example' })
      await engine.load('muse')
      expect(loads[1]).toEqual({})
      expect(imports).toEqual([{ values: common }])
      expect(overrides).toEqual({ context_length: 2048 })
    } finally {
      localStorage.removeItem(key)
    }
  })

  it('separates URL credentials and skips downloads on an invalid policy', async () => {
    const { engine, loads, imports } = setup({})
    try {
      save({
        proxyEnabled: true,
        proxyUrl: 'http://user:p%40ss@proxy.example:3128',
      })
      await engine.load('muse')
      save({ proxyEnabled: true, proxyUrl: 'invalid proxy' })
      await engine.load('nano', { context_length: 2048 })
      expect(loads).toEqual([
        {
          proxy: {
            url: 'http://proxy.example:3128',
            username: 'user',
            password: 'p@ss',
            ignore_ssl: false,
          },
        },
        { overrides: { context_length: 2048, download_dflash2: false } },
      ])
      expect(imports).toEqual([{ values: common }])
    } finally {
      localStorage.removeItem(key)
    }
  })
})

describe('Maya load preferences', () => {
  it('keeps the original load request and skips model lookup at defaults', async () => {
    const { engine, loads, checks } = setup({})
    await engine.load('qwen')
    await engine.load('deepseek')
    expect(checks).toEqual([])
    expect(loads).toEqual([{}, {}])
  })

  it('isolates every Maya control from the shared import and the following Qwen4 load', async () => {
    const prefs = {
      ssd_cache: 'auto',
      ssd_policy: 'lfu',
      ssd_preload: 'off',
      cpu_threads: '8',
      prefill_chunk: '256',
      dspark: true,
      dspark_vram: '2,3,4',
      dspark_conf: '0.5',
      vision: false,
      disk_skip_w: '0.01',
      disk_skip_auto: 'on',
      ram_skip_w: '0.02',
      experts: '4',
    }
    const { engine, loads, imports } = setup(
      Object.fromEntries(
        Object.entries(prefs).map(([k, v]) => ['maya_' + k, v])
      )
    )
    await engine.load('deepseek', { cpu_threads: 12 })
    await engine.load('qwen', { mtp: false }, false, true)
    expect(imports).toEqual([{ values: common }])
    expect(loads).toEqual([
      { overrides: { ...prefs, cpu_threads: 12 } },
      { overrides: { mtp: false }, bypassAutoUnload: true },
    ])
  })

  it.each([
    [false, true],
    [true, false],
  ])(
    'omits draft parameters when DSpark is enabled=%s and installed=%s',
    async (enabled, installed) => {
      const { engine, loads } = setup(
        {
          maya_dspark: enabled,
          maya_dspark_vram: '5',
          maya_dspark_conf: '0.7',
          maya_ssd_cache: ' auto ',
          maya_cpu_threads: '  ',
        },
        installed
      )
      await engine.load('deepseek')
      expect(loads).toEqual([{ overrides: { ssd_cache: 'auto' } }])
    }
  )

  it('preserves the original load when the optional runtime lookup fails', async () => {
    const { engine, loads } = setup({ maya_dspark: true, maya_experts: '3' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await engine.load('lookup-failure', { context_length: 8192 })
      expect(loads).toEqual([{ overrides: { context_length: 8192 } }])
      expect(warn).toHaveBeenCalledOnce()
    } finally {
      warn.mockRestore()
    }
  })

  it('keeps an incomplete Maya edit out of the Qwen4 request', async () => {
    const { engine, loads, imports } = setup({ maya_ram_skip_w: '0.' })
    await engine.load('qwen')
    expect(imports).toEqual([{ values: common }])
    expect(loads).toEqual([{}])
  })
})
