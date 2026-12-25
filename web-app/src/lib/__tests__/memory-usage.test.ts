import { describe, expect, it } from 'vitest'
import { memoryUsageInMiB } from '../memory-usage'

describe('Resource monitor memory readings', () => {
  function reading(total: number, used: number, capacity = 16384) {
    return memoryUsageInMiB(capacity, {
      cpu: 0,
      total_memory: total,
      used_memory: used,
      gpus: [],
    })
  }

  it('uses the same MiB scale for byte and MiB samples', () => {
    const expected = { total: 16384, used: 4096 }
    expect(reading(16384, 4096)).toEqual(expected)
    expect(reading(16 * 1024 ** 3, 4 * 1024 ** 3)).toEqual(expected)
  })

  it('distinguishes idle and full memory from an unavailable sample', () => {
    expect(reading(1024, 0)?.used).toBe(0)
    expect(reading(1024, 1024)?.used).toBe(16384)
    expect(reading(0, 0)).toBeNull()
    expect(reading(1024, 1025)).toBeNull()
    expect(reading(1024, -1)).toBeNull()
    expect(reading(1024, NaN)).toBeNull()
    expect(reading(1024, 512, 0)).toBeNull()
  })
})
