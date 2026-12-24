import { useLayoutEffect, useRef, type PointerEvent } from 'react'

import { cn } from '@/lib/utils'

type ImageMaskCanvasProps = {
  src: string
  width: number
  height: number
  brushPercent: number
  resetKey: number
  disabled?: boolean
  className?: string
  onMaskChange: (maskBase64: string | null) => void
}

type BrushEvent = PointerEvent<HTMLCanvasElement>
type Stroke = { pointerId: number; x: number; y: number }

function sample({ currentTarget, clientX, clientY, pointerId }: BrushEvent) {
  const box = currentTarget.getBoundingClientRect()
  if (!box.width || !box.height) return null
  return {
    pointerId,
    x: ((clientX - box.left) * currentTarget.width) / box.width,
    y: ((clientY - box.top) * currentTarget.height) / box.height,
  }
}

// Convert the preview's alpha channel to a grayscale mask only at export.
// Source-in retains antialiasing at the edge of each stroke.
function encodeMask(preview: HTMLCanvasElement) {
  const output = document.createElement('canvas')
  output.width = preview.width
  output.height = preview.height
  const context = output.getContext('2d')
  if (!context) throw new Error('Cannot create a mask canvas.')
  context.drawImage(preview, 0, 0)
  context.globalCompositeOperation = 'source-in'
  context.fillStyle = 'white'
  context.fillRect(0, 0, output.width, output.height)
  context.globalCompositeOperation = 'destination-over'
  context.fillStyle = 'black'
  context.fillRect(0, 0, output.width, output.height)
  const png = output.toDataURL('image/png')
  output.width = 0
  return png
}

export function ImageMaskCanvas({
  src,
  width,
  height,
  brushPercent,
  resetKey,
  disabled,
  className,
  onMaskChange,
}: ImageMaskCanvasProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const stroke = useRef<Stroke | null>(null)

  useLayoutEffect(() => {
    const target = canvas.current
    if (!target) return
    const active = stroke.current
    stroke.current = null
    if (active && target.hasPointerCapture(active.pointerId)) {
      target.releasePointerCapture(active.pointerId)
    }
    target.getContext('2d')?.clearRect(0, 0, width, height)
  }, [src, width, height, resetKey])

  function start(event: BrushEvent) {
    if (disabled || stroke.current || event.button !== 0) return
    const point = sample(event)
    const context = event.currentTarget.getContext('2d')
    if (!point || !context) return

    event.currentTarget.setPointerCapture(event.pointerId)
    stroke.current = point
    const radius = Math.max(2, (Math.min(width, height) * brushPercent) / 100)
    context.fillStyle = context.strokeStyle = '#ff523d'
    context.lineCap = 'round'
    context.lineWidth = 2 * radius
    context.beginPath()
    context.arc(point.x, point.y, radius, 0, 2 * Math.PI)
    context.fill()
  }

  function move(event: BrushEvent) {
    const from = stroke.current
    if (disabled || from?.pointerId !== event.pointerId) return
    const to = sample(event)
    const context = event.currentTarget.getContext('2d')
    if (!to || !context) return
    context.beginPath()
    context.moveTo(from.x, from.y)
    context.lineTo(to.x, to.y)
    context.stroke()
    stroke.current = to
  }

  function finish(event: BrushEvent) {
    if (stroke.current?.pointerId !== event.pointerId) return
    stroke.current = null
    const target = event.currentTarget
    if (target.hasPointerCapture(event.pointerId)) {
      target.releasePointerCapture(event.pointerId)
    }
    if (!disabled) onMaskChange(encodeMask(target))
  }

  return (
    <div
      className={cn(
        'relative w-full overflow-hidden rounded-2xl border border-border bg-secondary/40 select-none',
        className
      )}
      style={{ aspectRatio: `${width} / ${height}` }}
    >
      <img
        src={src}
        width={width}
        height={height}
        alt=""
        draggable={false}
        className="block size-full"
      />
      <canvas
        ref={canvas}
        data-testid="image-mask-canvas"
        width={width}
        height={height}
        className={cn(
          'absolute inset-0 size-full touch-none opacity-65',
          disabled ? 'cursor-not-allowed' : 'cursor-crosshair'
        )}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
      />
    </div>
  )
}

export default ImageMaskCanvas
