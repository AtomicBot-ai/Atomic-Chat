import { describe, expect, it, vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import AtomicEngine from './index'
import settings from '../settings.json'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@janhq/core', () => ({ AIEngine: class {} }))

const common = { context_length: 4096, timeout: 1800, mtp: true }

function setup(preferences: Record<string, unknown>, draft = true) {
  const values: Record<string, unknown> = { ...common, ...preferences }
  const engine = new AtomicEngine('', 'atomic-engine')
  Object.assign(engine, {
    getSettings: async () =>
      settings.map(({ key, controllerProps }) => ({
        key,
        controllerProps: { value: values[key] ?? controllerProps.value },
      })),
    updateSettings: vi.fn(),
  })
  const loads: unknown[] = []
  const imports: unknown[] = []
  const checks: string[] = []
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'atomic_core_status')
      return { attached: { instance_id: 'owner', generation: 1 } }
    const { path, body } = args as { path: string; body: { model_id: string } }
    if (path === '/settings/atomic-engine/import') {
      imports.push(body)
      return { status: 'applied' }
    }
    if (path === '/settings/atomic-engine')
      return { values: common, revision: 1 }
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
  return { engine, loads, imports, checks }
}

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
