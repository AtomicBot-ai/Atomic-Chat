import { describe, expect, it } from 'vitest'
import atomicSettings from '../../../../extensions/atomic-engine-extension/settings.json'
import { showMayaSetting, supportsMayaSettings } from './maya-settings'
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
