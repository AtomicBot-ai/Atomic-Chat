import type { EngineBuildKey } from '@/services/engines/types'

// Core exposes the active tag and target before any weights are installed.
// At load time the extension checks the actual runtime on the selected model.
export function supportsMayaSettings(build?: EngineBuildKey | null) {
  return (
    !!build &&
    /^(windows|linux)-x86_64-cuda13$/.test(build.variant) &&
    /^atomic-v\d+\.\d+\.\d+-r\d+$/.test(build.version) &&
    build.version.localeCompare('atomic-v0.1.66-r7', 'en', { numeric: true }) >=
      0
  )
}

export function showMayaSetting(
  key: string,
  supported: boolean,
  settings: ProviderSetting[]
) {
  if (!key.startsWith('maya_')) return true
  if (!supported) return false
  if (key === 'maya_dspark_conf' || key === 'maya_dspark_vram')
    return settings.some(
      (s) => s.key === 'maya_dspark' && s.controller_props.value === true
    )
  return true
}
