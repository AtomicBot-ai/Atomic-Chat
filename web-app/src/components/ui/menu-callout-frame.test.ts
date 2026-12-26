import { describe, expect, it } from 'vitest'
import { calloutPath } from './menu-callout-frame'

describe('menu pointer symmetry', () => {
  for (const side of ['top', 'bottom', 'left', 'right'] as const) {
    it.each([24, 30, 120, 210, 216])(
      'keeps ' + side + ' centred on %i',
      (anchor) => {
        const curve = calloutPath(240, 240, side, anchor).match(
          /L[^A-Z]+C[^A-Z]+Q[^A-Z]+C[^A-Z]+/
        )![0]
        const values = curve.match(/-?[\d.]+/g)!.map(Number)
        const points = Array.from({ length: values.length / 2 }, (_, i) =>
          values.slice(i * 2, i * 2 + 2)
        )
        const [along, across] =
          side === 'top' || side === 'bottom' ? [0, 1] : [1, 0]
        expect(points.length).toBe(9)
        expect(Math.abs(points[0][along] - points[8][along])).toBeCloseTo(28)
        for (let i = 0; i <= 4; i++) {
          expect((points[i][along] + points[8 - i][along]) / 2).toBeCloseTo(
            anchor
          )
          expect(points[i][across]).toBeCloseTo(points[8 - i][across])
        }
      }
    )
  }
})
