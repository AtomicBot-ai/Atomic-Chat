/**
 * Opt-in CLI flag helpers for runtime projective decensoring (`--decensor`).
 *
 * Uses zero-weight-edit orthogonal subspace projection at inference time on
 * `freeweights`-enabled / `llamAmpere` `llama-server` builds.
 * See: https://github.com/JakeATX/freeweights
 *
 * Strictly opt-in: `decensor_mode === 'off'` (the default) emits zero flags so
 * stock `llama-server` binaries never receive unknown arguments.
 */

export type DecensorMode = 'off' | 'auto' | 'pull' | 'custom'

export const DECENSOR_STRENGTH_MIN = 0.0
export const DECENSOR_STRENGTH_MAX = 2.0
export const DECENSOR_STRENGTH_DEFAULT = 1.0

export interface DecensorSettingsInput {
  decensor_mode?: string
  decensor_strength?: number | string
  decensor_map_path?: string
}

/**
 * Normalize a raw `decensor_mode` setting into one of the four supported modes.
 * Unknown, empty, or missing values fail closed to `'off'`.
 */
export function normalizeDecensorMode(raw: unknown): DecensorMode {
  if (typeof raw !== 'string') return 'off'
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'auto' || normalized === 'pull' || normalized === 'custom') {
    return normalized
  }
  return 'off'
}

/**
 * Parse and clamp `decensor_strength` to `[0.0, 2.0]`.
 * Non-finite, empty, or unparseable values fall back to the default `1.0`.
 */
export function normalizeDecensorStrength(raw: unknown): number {
  let parsed: number
  if (typeof raw === 'number') {
    parsed = raw
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (trimmed === '') return DECENSOR_STRENGTH_DEFAULT
    parsed = Number(trimmed)
  } else {
    return DECENSOR_STRENGTH_DEFAULT
  }

  if (!Number.isFinite(parsed)) return DECENSOR_STRENGTH_DEFAULT
  const clamped = Math.min(
    DECENSOR_STRENGTH_MAX,
    Math.max(DECENSOR_STRENGTH_MIN, parsed)
  )
  return Number(clamped.toFixed(4))
}

/**
 * Format a normalized strength scalar cleanly (e.g. `0.65`, `0.85`, `0`, `2`).
 */
export function formatDecensorStrength(strength: number): string {
  return String(Number(strength.toFixed(4)))
}

/**
 * Build the `llama-server` argv tokens for runtime projective decensoring.
 *
 * Returns an empty array when disabled, when `isEmbedding` is true, or when
 * `decensor_mode === 'custom'` has an empty/whitespace-only or control-char path.
 * `--decensor-strength` is emitted only when enabled and different from the
 * backend default (`1.0`).
 */
export function buildDecensorArgs(
  input: DecensorSettingsInput | undefined | null,
  options?: { isEmbedding?: boolean }
): string[] {
  if (!input || options?.isEmbedding) return []

  const mode = normalizeDecensorMode(input.decensor_mode)
  if (mode === 'off') return []

  const args: string[] = []
  if (mode === 'auto' || mode === 'pull') {
    args.push('--decensor', mode)
  } else {
    const rawPath =
      typeof input.decensor_map_path === 'string'
        ? input.decensor_map_path.trim()
        : ''
    if (!rawPath || /[\r\n\0]/.test(rawPath)) return []
    args.push('--decensor', rawPath)
  }

  const strength = normalizeDecensorStrength(input.decensor_strength)
  if (Math.abs(strength - DECENSOR_STRENGTH_DEFAULT) > 1e-6) {
    args.push('--decensor-strength', formatDecensorStrength(strength))
  }

  return args
}

/**
 * Quote a single argv token so `atomic-chat-core`'s `parseExtraArgs()` decodes
 * the exact original string on Linux, macOS, and Windows (including spaces and
 * backslashes).
 */
export function formatExtraArgToken(token: string): string {
  if (/^[^\s"'\\]+$/.test(token)) return token
  return `"${token.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/**
 * Prepend managed decensor flags before user-supplied `extra_args`.
 *
 * Placing managed flags first lets explicit flags in the user's `extra_args`
 * take precedence when `llama-server` accepts repeated options, matching the
 * existing argument-builder convention. Returns `existingExtraArgs` unchanged
 * when `decensorArgs` is empty.
 */
export function mergeDecensorIntoExtraArgs(
  existingExtraArgs: unknown,
  decensorArgs: readonly string[]
): string {
  const existing =
    typeof existingExtraArgs === 'string' ? existingExtraArgs : ''
  if (decensorArgs.length === 0) return existing

  const prefix = decensorArgs.map(formatExtraArgToken).join(' ')
  const trimmedExisting = existing.trim()
  return trimmedExisting ? `${prefix} ${trimmedExisting}` : prefix
}

export interface DecensorLoadConfig extends DecensorSettingsInput {
  extra_args?: string
}

/**
 * Compute per-load `overrideSettings` with decensor CLI flags applied, without
 * mutating the caller's global config or persisted `extra_args`.
 *
 * Returns the original `overrideSettings` reference untouched when decensoring
 * is off, suppressed for embedding models, or misconfigured (`custom` with an
 * empty/invalid path).
 */
export function resolveDecensorLoadOverrides<
  T extends Partial<DecensorLoadConfig>,
>(
  baseConfig: Partial<DecensorLoadConfig> | undefined | null,
  overrideSettings: T | undefined,
  options?: { isEmbedding?: boolean }
): {
  overrides: (T & { extra_args?: string }) | T | undefined
  warnCustomEmptyPath: boolean
} {
  const isEmbedding = options?.isEmbedding === true
  const mergedConfig: Partial<DecensorLoadConfig> = {
    ...(baseConfig ?? {}),
    ...(overrideSettings ?? {}),
  }
  const decensorArgs = buildDecensorArgs(mergedConfig, { isEmbedding })
  const warnCustomEmptyPath =
    !isEmbedding &&
    normalizeDecensorMode(mergedConfig.decensor_mode) === 'custom' &&
    decensorArgs.length === 0

  if (decensorArgs.length === 0) {
    return { overrides: overrideSettings, warnCustomEmptyPath }
  }

  return {
    overrides: {
      ...(overrideSettings ?? ({} as T)),
      extra_args: mergeDecensorIntoExtraArgs(
        mergedConfig.extra_args,
        decensorArgs
      ),
    },
    warnCustomEmptyPath: false,
  }
}
