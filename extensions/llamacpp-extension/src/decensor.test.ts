import { describe, expect, it } from 'vitest'
import {
  buildDecensorArgs,
  formatDecensorStrength,
  formatExtraArgToken,
  mergeDecensorIntoExtraArgs,
  normalizeDecensorMode,
  normalizeDecensorStrength,
  resolveDecensorLoadOverrides,
} from './decensor'
import settingsJson from '../settings.json'

describe('decensor settings schema', () => {
  it('defaults decensor_mode strictly to off', () => {
    const mode = settingsJson.find((item) => item.key === 'decensor_mode')
    expect(mode).toBeDefined()
    expect(mode?.controllerType).toBe('dropdown')
    expect(mode?.controllerProps.value).toBe('off')
    const optionValues = (
      mode?.controllerProps as { options?: Array<{ value: string }> }
    ).options?.map((o) => o.value)
    expect(optionValues).toEqual(['off', 'auto', 'pull', 'custom'])
  })

  it('defines decensor_strength and decensor_map_path with expected defaults', () => {
    const strength = settingsJson.find((item) => item.key === 'decensor_strength')
    expect(strength).toBeDefined()
    expect(strength?.controllerType).toBe('input')
    expect(strength?.controllerProps.value).toBe(1.0)

    const mapPath = settingsJson.find((item) => item.key === 'decensor_map_path')
    expect(mapPath).toBeDefined()
    expect(mapPath?.controllerType).toBe('input')
    expect(mapPath?.controllerProps.value).toBe('')
  })
})

describe('normalizeDecensorMode', () => {
  it('accepts supported modes case-insensitively and trims whitespace', () => {
    expect(normalizeDecensorMode('off')).toBe('off')
    expect(normalizeDecensorMode(' AUTO ')).toBe('auto')
    expect(normalizeDecensorMode('Pull')).toBe('pull')
    expect(normalizeDecensorMode('custom')).toBe('custom')
  })

  it('fails closed to off for missing, empty, or unknown values', () => {
    expect(normalizeDecensorMode(undefined)).toBe('off')
    expect(normalizeDecensorMode(null)).toBe('off')
    expect(normalizeDecensorMode('')).toBe('off')
    expect(normalizeDecensorMode('invalid')).toBe('off')
    expect(normalizeDecensorMode(42)).toBe('off')
  })
})

describe('normalizeDecensorStrength', () => {
  it('handles valid numeric and string values', () => {
    expect(normalizeDecensorStrength(0.65)).toBe(0.65)
    expect(normalizeDecensorStrength('0.85')).toBe(0.85)
    expect(normalizeDecensorStrength(1.0)).toBe(1.0)
    expect(normalizeDecensorStrength('1.5')).toBe(1.5)
    expect(normalizeDecensorStrength(0)).toBe(0)
    expect(normalizeDecensorStrength(2)).toBe(2)
  })

  it('clamps out-of-range values to [0.0, 2.0]', () => {
    expect(normalizeDecensorStrength(-0.5)).toBe(0)
    expect(normalizeDecensorStrength('-10')).toBe(0)
    expect(normalizeDecensorStrength(2.5)).toBe(2)
    expect(normalizeDecensorStrength('99')).toBe(2)
  })

  it('falls back to 1.0 for empty or non-finite values', () => {
    expect(normalizeDecensorStrength(undefined)).toBe(1.0)
    expect(normalizeDecensorStrength(null)).toBe(1.0)
    expect(normalizeDecensorStrength('')).toBe(1.0)
    expect(normalizeDecensorStrength('   ')).toBe(1.0)
    expect(normalizeDecensorStrength('not-a-number')).toBe(1.0)
    expect(normalizeDecensorStrength(Number.NaN)).toBe(1.0)
    expect(normalizeDecensorStrength(Number.POSITIVE_INFINITY)).toBe(1.0)
  })

  it('formats strength cleanly without trailing floating-point noise', () => {
    expect(formatDecensorStrength(0.65)).toBe('0.65')
    expect(formatDecensorStrength(0.85)).toBe('0.85')
    expect(formatDecensorStrength(0.15 + 0.7)).toBe('0.85')
    expect(formatDecensorStrength(0)).toBe('0')
    expect(formatDecensorStrength(2)).toBe('2')
  })
})

describe('buildDecensorArgs', () => {
  it('emits zero flags when off, unset, or unknown', () => {
    expect(buildDecensorArgs(undefined)).toEqual([])
    expect(buildDecensorArgs(null)).toEqual([])
    expect(buildDecensorArgs({})).toEqual([])
    expect(buildDecensorArgs({ decensor_mode: 'off' })).toEqual([])
    expect(
      buildDecensorArgs({
        decensor_mode: 'off',
        decensor_strength: 0.65,
        decensor_map_path: '/tmp/map.gguf',
      })
    ).toEqual([])
    expect(buildDecensorArgs({ decensor_mode: 'bogus', decensor_strength: 0.5 })).toEqual([])
  })

  it('emits zero flags for embedding models even when enabled', () => {
    expect(
      buildDecensorArgs(
        { decensor_mode: 'auto', decensor_strength: 0.85 },
        { isEmbedding: true }
      )
    ).toEqual([])
  })

  it('emits --decensor auto and omits default strength 1.0', () => {
    expect(buildDecensorArgs({ decensor_mode: 'auto' })).toEqual(['--decensor', 'auto'])
    expect(
      buildDecensorArgs({ decensor_mode: 'auto', decensor_strength: 1.0 })
    ).toEqual(['--decensor', 'auto'])
    expect(
      buildDecensorArgs({ decensor_mode: 'auto', decensor_strength: 'invalid' })
    ).toEqual(['--decensor', 'auto'])
  })

  it('emits --decensor pull and non-default strengths', () => {
    expect(
      buildDecensorArgs({ decensor_mode: 'pull', decensor_strength: 0.65 })
    ).toEqual(['--decensor', 'pull', '--decensor-strength', '0.65'])
    expect(
      buildDecensorArgs({ decensor_mode: 'pull', decensor_strength: '0.85' })
    ).toEqual(['--decensor', 'pull', '--decensor-strength', '0.85'])
    expect(
      buildDecensorArgs({ decensor_mode: 'pull', decensor_strength: 3.5 })
    ).toEqual(['--decensor', 'pull', '--decensor-strength', '2'])
    expect(
      buildDecensorArgs({ decensor_mode: 'pull', decensor_strength: -0.2 })
    ).toEqual(['--decensor', 'pull', '--decensor-strength', '0'])
  })

  it('handles custom mode with valid path and ignores empty or unsafe paths', () => {
    expect(
      buildDecensorArgs({
        decensor_mode: 'custom',
        decensor_map_path: '  /models/decensor/qwen.gguf  ',
        decensor_strength: 0.85,
      })
    ).toEqual([
      '--decensor',
      '/models/decensor/qwen.gguf',
      '--decensor-strength',
      '0.85',
    ])

    expect(
      buildDecensorArgs({
        decensor_mode: 'custom',
        decensor_map_path: '   ',
        decensor_strength: 0.65,
      })
    ).toEqual([])
    expect(
      buildDecensorArgs({
        decensor_mode: 'custom',
        decensor_map_path: '/models/a\n--evil.gguf',
      })
    ).toEqual([])
    expect(
      buildDecensorArgs({
        decensor_mode: 'custom',
        decensor_map_path: '/models/a\0b.gguf',
      })
    ).toEqual([])
  })
})

describe('formatExtraArgToken and mergeDecensorIntoExtraArgs', () => {
  it('leaves simple tokens bare and quotes paths with spaces or backslashes', () => {
    expect(formatExtraArgToken('--decensor')).toBe('--decensor')
    expect(formatExtraArgToken('auto')).toBe('auto')
    expect(formatExtraArgToken('/models/qwen.gguf')).toBe('/models/qwen.gguf')
    expect(formatExtraArgToken('/models/my maps/qwen.gguf')).toBe(
      '"/models/my maps/qwen.gguf"'
    )
    expect(formatExtraArgToken('C:\\Users\\Alice\\My Maps\\qwen.gguf')).toBe(
      '"C:\\\\Users\\\\Alice\\\\My Maps\\\\qwen.gguf"'
    )
    expect(formatExtraArgToken('/models/a"b.gguf')).toBe('"/models/a\\"b.gguf"')
  })

  it('leaves existing extra_args untouched when decensorArgs is empty', () => {
    expect(mergeDecensorIntoExtraArgs('--reasoning-budget 4096', [])).toBe(
      '--reasoning-budget 4096'
    )
    expect(mergeDecensorIntoExtraArgs('', [])).toBe('')
    expect(mergeDecensorIntoExtraArgs(undefined, [])).toBe('')
  })

  it('prepends managed decensor flags before user extra_args for override precedence', () => {
    expect(mergeDecensorIntoExtraArgs('', ['--decensor', 'auto'])).toBe(
      '--decensor auto'
    )
    expect(
      mergeDecensorIntoExtraArgs('--reasoning-budget 4096', [
        '--decensor',
        'pull',
        '--decensor-strength',
        '0.85',
      ])
    ).toBe('--decensor pull --decensor-strength 0.85 --reasoning-budget 4096')
    expect(
      mergeDecensorIntoExtraArgs('--decensor /override.gguf', [
        '--decensor',
        'C:\\Users\\Alice\\My Maps\\qwen.gguf',
      ])
    ).toBe(
      '--decensor "C:\\\\Users\\\\Alice\\\\My Maps\\\\qwen.gguf" --decensor /override.gguf'
    )
  })
})

describe('resolveDecensorLoadOverrides', () => {
  it('returns the exact overrideSettings reference untouched when off', () => {
    const overrides = { extra_args: '--no-warmup' }
    const result = resolveDecensorLoadOverrides(
      { decensor_mode: 'off', extra_args: '--reasoning-budget 4096' },
      overrides
    )
    expect(result.overrides).toBe(overrides)
    expect(result.warnCustomEmptyPath).toBe(false)
  })

  it('merges decensor flags without mutating baseConfig or caller overrides', () => {
    const baseConfig = {
      decensor_mode: 'pull',
      decensor_strength: 0.85,
      extra_args: '--reasoning-budget 4096',
    }
    const overrides = { ctx_size: 8192 } as {
      ctx_size: number
      extra_args?: string
    }
    const result = resolveDecensorLoadOverrides(baseConfig, overrides)
    expect(result.warnCustomEmptyPath).toBe(false)
    expect(result.overrides).toEqual({
      ctx_size: 8192,
      extra_args: '--decensor pull --decensor-strength 0.85 --reasoning-budget 4096',
    })
    expect(baseConfig.extra_args).toBe('--reasoning-budget 4096')
    expect(overrides.extra_args).toBeUndefined()
  })

  it('lets per-load overrides disable decensoring or override mode', () => {
    const result = resolveDecensorLoadOverrides(
      { decensor_mode: 'auto', decensor_strength: 0.65 },
      { decensor_mode: 'off' }
    )
    expect(result.overrides).toEqual({ decensor_mode: 'off' })
    expect(result.warnCustomEmptyPath).toBe(false)
  })

  it('warns and emits zero flags when custom mode has an empty path', () => {
    const result = resolveDecensorLoadOverrides(
      { decensor_mode: 'custom', decensor_map_path: '   ' },
      undefined
    )
    expect(result.overrides).toBeUndefined()
    expect(result.warnCustomEmptyPath).toBe(true)
  })

  it('suppresses flags and warnings for embedding models', () => {
    const overrides = { extra_args: '--no-warmup' }
    const result = resolveDecensorLoadOverrides(
      { decensor_mode: 'custom', decensor_map_path: '' },
      overrides,
      { isEmbedding: true }
    )
    expect(result.overrides).toBe(overrides)
    expect(result.warnCustomEmptyPath).toBe(false)
  })
})
