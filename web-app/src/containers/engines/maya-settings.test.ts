import { describe, expect, it } from 'vitest'
import atomicSettings from '../../../../extensions/atomic-engine-extension/settings.json'
import { activeDeepSeekRuntime, activeR2Window, deepSeekControls, showMayaSetting, supportsMayaSettings } from './maya-settings'
import {
  customEngineSettingKeys,
  withDefaultEngineSettings,
} from '@/lib/engine-settings-defaults'

it('shows one DFlash2 download checkbox independently of Maya and resets it to on', () => {
  const key = 'download_dflash2'
  const controls = atomicSettings.filter((setting) => setting.key === key)
  expect(controls).toHaveLength(1)
  expect(controls[0]).toMatchObject({
    controllerType: 'checkbox',
    controllerProps: { value: true },
  })
  const disabled = [{ key, controller_props: { value: false } }] as ProviderSetting[]
  expect(showMayaSetting(key, false, disabled)).toBe(true)
  expect(showMayaSetting(key, true, disabled)).toBe(true)
  expect(customEngineSettingKeys('atomic-engine', disabled)).toEqual([key])
  expect(withDefaultEngineSettings('atomic-engine', disabled)[0].controller_props.value).toBe(true)
})

describe('Atomic Engine Maya controls', () => {
  it('shows the DSpark opt-in only for R2 and hides the retired switch', () => {
    const key = 'maya_download_dspark'
    const settings = [{ key, controller_props: { value: true } }] as ProviderSetting[]
    expect(withDefaultEngineSettings('atomic-engine', settings)[0].controller_props.value).toBe(false)
    expect(showMayaSetting(key, true, settings)).toBe(false)
    expect(showMayaSetting(key, false, settings, true)).toBe(true)
    expect(showMayaSetting('maya_prefer_r2', true, settings, true)).toBe(false)
    expect(showMayaSetting('maya_cpu_threads', false, settings, true)).toBe(false)
  })

  const standard = 'AtomicChat/DeepSeek-V4.1-Flash-1214-GSQ-RCO-IQ2_XS'
  const uncensored = 'AtomicChat/DeepSeek-V4.1-Flash-1214-Uncensored-GSQ-RCO-v2-IQ2_XS'

  it('keeps the R2 opt-in available in a mixed DeepSeek library and scopes controls to the active model', () => {
    const ids = [standard, uncensored]
    const maya = { id: standard, runtime: 'maya-ds4' }
    const r2 = { id: uncensored.split('/')[1].replace('4.1', '4_1'), runtime: 'ds41-r2', r2Available: true }
    expect(deepSeekControls(ids, [maya, r2])).toEqual({ maya: true, r2: true, active: undefined })
    expect(deepSeekControls([standard], [r2])).toMatchObject({ maya: false, r2: false })
    expect(deepSeekControls(ids, [{ ...maya, activeContextLength: 8192 }, r2]))
      .toMatchObject({ maya: true, r2: false, active: { id: standard } })
    expect(deepSeekControls(ids, [maya, { ...r2, activeContextLength: 4096 }]))
      .toMatchObject({ maya: false, r2: true, active: { id: r2.id } })
  })

  it('shows only the confirmed R2 allocation, separately from the DeepSeek session limit', () => {
    const model = { id: uncensored, runtime: 'ds41-r2', r2Available: true, activeContextLength: 1048576 }
    expect(activeR2Window(model)).toBeUndefined()
    const ready = { ...model, r2ContextLength: 65536 }
    expect(activeR2Window(ready)).toBe(65536)
    expect(activeR2Window({ ...ready, runtime: 'maya-ds4' })).toBeUndefined()
    expect(activeR2Window({ ...ready, activeContextLength: undefined })).toBeUndefined()
  })

  it('displays the active DeepSeek runtime only when confirmed by Core', () => {
    const model = { id: standard, runtime: 'maya-ds4', r2Available: true }
    expect(activeDeepSeekRuntime(model)).toBeUndefined()
    const active = { ...model, activeContextLength: 4096 }
    expect(activeDeepSeekRuntime(active)).toBe('Maya')
    expect(activeDeepSeekRuntime({ ...active, runtime: 'ds41-r2', r2Available: false })).toBeUndefined()
    expect(activeDeepSeekRuntime({ ...active, id: standard.replace('IQ2_XS', 'IQ2_XXS') })).toBeUndefined()
    expect(activeDeepSeekRuntime({ ...active, runtime: 'ds41-r2' })).toBe('R2')
    expect(activeDeepSeekRuntime({ ...active, runtime: undefined })).toBeUndefined()
  })

  it.each([
    ['windows-x86_64-cuda13', 'atomic-v0.1.66-r7', true],
    ['linux-x86_64-cuda13', 'atomic-v0.1.66-r10', true],
    ['linux-x86_64-cuda13', 'atomic-v0.1.67-r1', true],
    ['macos-arm64-metal', 'atomic-v0.1.66-r7', false],
    ['linux-x86_64-cuda12', 'atomic-v0.1.66-r7', false],
    ['windows-x86_64-cuda13', 'atomic-v0.1.66-r5', false],
  ] as const)('checks %s on %s', (variant, version, supported) => {
    expect(supportsMayaSettings({ variant, version })).toBe(supported)
    expect(showMayaSetting('maya_ssd_cache', supported, [])).toBe(supported)
    expect(showMayaSetting('mtp', supported, [])).toBe(true)
  })

  it('resets lossy settings, DSpark and vision and hides inactive draft tuning', () => {
    const settings = Object.entries({
      maya_experts: '3',
      maya_disk_skip_w: '0.1',
      maya_ram_skip_w: '0.1',
      maya_disk_skip_auto: 'on',
      maya_dspark: true,
      maya_vision: false,
      maya_ssd_cache: 'auto',
      mtp: false,
    }).map(([key, value]) => ({
      key,
      controller_props: { value },
    })) as ProviderSetting[]
    expect(supportsMayaSettings(null)).toBe(false)
    expect(showMayaSetting('maya_dspark_conf', true, settings)).toBe(true)
    const reset = withDefaultEngineSettings('atomic-engine', settings)
    expect(reset.map((s) => s.controller_props.value)).toEqual([
      '',
      '',
      '',
      '',
      false,
      true,
      '',
      true,
    ])
    expect(showMayaSetting('maya_dspark_vram', true, reset)).toBe(false)
    expect(customEngineSettingKeys('atomic-engine', reset)).toEqual([])
  })
})
