import { fitWithin, type DimConstraints } from './size'

export type OutpaintSides = Record<'left' | 'right' | 'top' | 'bottom', boolean>

export const ALL_SIDES: OutpaintSides = {
  left: true,
  right: true,
  top: true,
  bottom: true,
}

export const SEAM_OVERLAP = 0.02

export function anySide(sides: OutpaintSides): boolean {
  return sides.left || sides.right || sides.top || sides.bottom
}

export type OutpaintGeometry = {
  width: number
  height: number
  offsetX: number
  offsetY: number
  drawWidth: number
  drawHeight: number
  keep: { x: number; y: number; width: number; height: number }
}

type OutpaintOptions = {
  width: number
  height: number
  expandPercent: number
  sides: OutpaintSides
  constraints: DimConstraints
}

export function outpaintGeometry({
  width,
  height,
  expandPercent,
  sides,
  constraints,
}: OutpaintOptions): OutpaintGeometry {
  const margin = Math.max(0, expandPercent) / 100
  const across = 1 + margin * (Number(sides.left) + Number(sides.right))
  const down = 1 + margin * (Number(sides.top) + Number(sides.bottom))
  const limit = constraints.maxDim
  const output = fitWithin(
    width * across,
    height * down,
    limit,
    limit,
    constraints
  )

  // Split the final grid-aligned size in the requested proportions. A single
  // selected edge gets all spare pixels, even after rounding or resizing.
  function partition(
    span: number,
    factor: number,
    start: boolean,
    end: boolean
  ) {
    const draw = Math.max(1, Math.round(span / factor))
    const extra = span - draw
    const offset = end ? (start ? Math.floor(extra / 2) : 0) : extra
    const blend = Math.round(draw * SEAM_OVERLAP)
    const inset = offset > 0 ? blend : 0
    const outset = extra > offset ? blend : 0
    return {
      draw,
      offset,
      keepStart: offset + inset,
      keepSize: draw - inset - outset,
    }
  }

  const x = partition(output.width, across, sides.left, sides.right)
  const y = partition(output.height, down, sides.top, sides.bottom)
  return {
    ...output,
    offsetX: x.offset,
    offsetY: y.offset,
    drawWidth: x.draw,
    drawHeight: y.draw,
    keep: {
      x: x.keepStart,
      y: y.keepStart,
      width: x.keepSize,
      height: y.keepSize,
    },
  }
}
