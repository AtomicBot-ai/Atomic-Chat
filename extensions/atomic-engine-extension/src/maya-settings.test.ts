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

const r2Id = 'AtomicChat/DeepSeek-V4.1-Flash-1214-GSQ-RCO-IQ2_XXS'
const uncensoredId = 'AtomicChat/DeepSeek-V4.1-Flash-1214-Uncensored-GSQ-RCO-IQ2_XXS'

const additionalIds = [
  r2Id.replace('IQ2_XXS', 'IQ1_M'),
  r2Id.replace('IQ2_XXS', 'IQ2_XS'),
  r2Id.replace('IQ2_XXS', 'Q2_K-Fast'),
  uncensoredId.replace('IQ2_XXS', 'IQ1_M'),
  uncensoredId.replace('IQ2_XXS', 'v2-IQ2_XS'),
  uncensoredId.replace('IQ2_XXS', 'v2-Q2_K-Fast'),
]

const common = {
  context_length: 4096,
  timeout: 1800,
  mtp: true,
  download_dflash2: true,
}

function setup(preferences: Record<string, unknown>, draft = true, probeFailed = false) {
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
  const rows: { id: string; runtime?: string; r2Available?: boolean; capabilities?: { vision: boolean } }[] = []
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
      if (rows.length) return { models: rows }
      if (id === 'lookup-failure' || id.includes('V4_1'))
        throw new Error('check unavailable')
      return {
        models:
          id === r2Id || id === uncensoredId
            ? [{
                id,
                runtime: probeFailed ? 'maya-ds4' : 'ds41-r2',
                r2Available: !probeFailed,
                capabilities: { dspark: draft },
              }]
            : id === 'deepseek' || id.includes('Flash-1214')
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
  return { engine, loads, imports, checks, patches, values, persisted, rows }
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
        { overrides: { context_length: 2048, download_dflash2: false, r2_offline: true } },
      ])
      expect(imports).toEqual([{ values: common }])
    } finally {
      localStorage.removeItem(key)
    }
  })
})

describe('Maya load preferences', () => {
  it.each([r2Id, uncensoredId])('isolates R2 from stale Maya preferences for %s', async (id) => {
    const { engine, loads, imports } = setup({
      maya_prefer_r2: false,
      maya_cpu_threads: '8',
      maya_download_dspark: true,
    }, false)
    await engine.load(id)
    await engine.load(id, { download_dspark: false })
    await engine.load(id.replace('IQ2_XXS', 'IQ1_M'))
    await engine.load('qwen')
    expect(imports).toEqual([{ values: common }])
    expect(loads).toEqual([
      { overrides: { download_dspark: true } },
      { overrides: { download_dspark: false } },
      { overrides: { cpu_threads: '8' } },
      {},
    ])
  })

  it.each(additionalIds)('uses the checked DeepSeek route for %s and its alias', async (id) => {
    const { engine, loads, checks, rows } = setup({
      maya_download_dspark: true,
      maya_cpu_threads: '8',
      maya_dspark: true,
      maya_experts: '4',
    })
    const alias = id.split('/')[1].replace('4.1', '4_1')
    const row = { id, runtime: 'maya-ds4', r2Available: false, capabilities: { vision: true } }
    rows.push({ id: r2Id, runtime: 'ds41-r2', r2Available: true }, row)
    expect((await engine.get(alias))?.capabilities).toContain('vision')
    await engine.load(alias)
    Object.assign(row, { runtime: 'ds41-r2', r2Available: true })
    expect((await engine.get(alias))?.capabilities).not.toContain('vision')
    await engine.load(alias)
    await engine.load(id, { download_dspark: false, context_length: 8192 })
    expect(checks).toEqual([alias, alias, alias, alias, id])
    expect(loads).toEqual([
      { overrides: { cpu_threads: '8', experts: '4' } },
      { overrides: { download_dspark: true } },
      { overrides: { download_dspark: false, context_length: 8192 } },
    ])
  })

  it('does not authorize DSpark through a fuzzy DeepSeek quant spelling', async () => {
    const { engine, loads, rows } = setup({ maya_download_dspark: true })
    rows.push({ id: r2Id, runtime: 'ds41-r2', r2Available: true })
    await engine.load(r2Id.replace('IQ2_XXS', 'IQ2.XXS'))
    expect(loads).toEqual([{}])
  })

  it('blocks unconfirmed DeepSeek routes and never borrows another checkpoint', async () => {
    const { engine, loads, rows } = setup({ maya_download_dspark: true })
    const id = additionalIds[4]
    rows.push({ id: additionalIds[1], runtime: 'ds41-r2', r2Available: true })
    await expect(engine.load(id)).rejects.toThrow('Cannot confirm')
    rows.push({ id, runtime: 'ds41-r2', r2Available: false })
    await expect(engine.load(id)).rejects.toThrow('Cannot confirm')
    expect(loads).toEqual([])
  })

  it('requires R2 at defaults without opting into downloads', async () => {
    const { engine, loads, checks, rows } = setup({})
    await engine.load(r2Id)
    await engine.load(uncensoredId)
    const id = additionalIds[5]
    rows.push({ id, runtime: 'ds41-r2', r2Available: true })
    await engine.load(id)
    expect(checks).toEqual([r2Id, uncensoredId, id])
    expect(loads).toEqual([{}, {}, {}])
  })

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

  it('blocks IQ2_XXS on a Maya-only Core or failed R2 probe', async () => {
    const { engine, loads } = setup({ maya_download_dspark: true }, true, true)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      for (const id of [r2Id, uncensoredId, uncensoredId.replace('4.1', '4_1')])
        await expect(engine.load(id)).rejects.toThrow('requires R2')
      expect(loads).toEqual([])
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
