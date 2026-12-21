import { LEGACY_SAMPLING_KEYS } from './model-settings-defaults'
import { CTX_LEN_USER_SET_KEY } from './planned-context-window'

/** Visible load options shared by the model sheet and the assistant settings menu. */
export function getModelSettingEntries(
  model: Model,
  provider: string,
  excludeKeys: readonly string[] = []
) {
  const excluded = new Set(excludeKeys)
  return Object.entries(model.settings || {})
    .reduce<[string, unknown][]>((acc, entry) => {
      if (entry[0] === 'auto_increase_ctx_len') return acc
      if (entry[0] === 'ctx_len') {
        const autoIncrease = Object.entries(model.settings || {}).find(
          ([k]) => k === 'auto_increase_ctx_len'
        )
        if (autoIncrease) acc.push(autoIncrease)
      }
      acc.push(entry)
      return acc
    }, [])
    .filter(([key]) => {
      if (excluded.has(key)) return false
      // Bookkeeping, not a control.
      if (key === CTX_LEN_USER_SET_KEY) return false
      // Sampling lives solely in the Run settings panel. Hide the legacy
      // load-time sampling controls here so there is exactly one place
      // to tune sampling. The persisted `model.settings.*` values are
      // left untouched on disk.
      if (LEGACY_SAMPLING_KEYS.has(key)) return false
      // MLX loads with a context size and honours the auto-increase
      // ladder; nothing else in a model's settings reaches it. The
      // ladder's checkbox used to be filtered out here, so an MLX user
      // could not turn it off (ATO-466).
      if (provider === 'mlx') {
        return key === 'ctx_len' || key === 'auto_increase_ctx_len'
      }
      return true
    })
}
