import type { EngineBuildKey } from '@/services/engines/types'
import type { AtomicEngineModelCheck } from '@/lib/atomic-engine-check'
import { findAtomicModel, hasR2, isDeepSeek1214, requiresR2 } from '@/lib/atomic-engine-model-id'

export function deepSeekControls(ids: string[], models: AtomicEngineModelCheck[]) {
  const checked = ids.flatMap((id) => findAtomicModel(models, id) ?? [])
  const active = checked.find((model) => activeDeepSeekRuntime(model))
  const visible = active ? [active] : checked
  return {
    active,
    maya: visible.some((m) => isDeepSeek1214(m.id) && m.runtime === 'maya-ds4' && !requiresR2(m.id)),
    r2: visible.some(hasR2),
  }
}

export function activeDeepSeekRuntime(model?: AtomicEngineModelCheck) {
  if (!model?.activeContextLength || !isDeepSeek1214(model.id)) return
  if (hasR2(model)) return 'R2'
  if (model.runtime === 'maya-ds4' && !requiresR2(model.id)) return 'Maya'
}

// Show the confirmed allocation only after the worker reports READY.
export function activeR2Window(model?: AtomicEngineModelCheck) {
  if (activeDeepSeekRuntime(model) === 'R2') return model?.r2ContextLength
}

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
  settings: ProviderSetting[],
  r2Available = false
) {
  if (!key.startsWith('maya_')) return true
  if (key === 'maya_prefer_r2') return false
  if (key === 'maya_download_dspark') return r2Available
  if (!supported) return false
  if (key === 'maya_dspark_conf' || key === 'maya_dspark_vram')
    return settings.some(
      (s) => s.key === 'maya_dspark' && s.controller_props.value === true
    )
  return true
}
