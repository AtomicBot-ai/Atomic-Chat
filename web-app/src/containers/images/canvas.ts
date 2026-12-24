import type { OutpaintGeometry } from '@/lib/diffusion/outpaint'

export type OutpaintCanvases = {
  initBase64: string
  maskBase64: string
}

export async function loadImage(url: string): Promise<HTMLImageElement> {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

// Copy complete RGBA pixels without depending on the machine's byte order.
// Extend rows first so the top and bottom copies also cover the corners.
function extendBorders(
  data: Uint8ClampedArray,
  { width, height, offsetX, offsetY, drawWidth, drawHeight }: OutpaintGeometry
) {
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4)
  const first = offsetY * width
  const last = first + (drawHeight - 1) * width
  for (let row = first; row <= last; row += width) {
    const left = row + offsetX
    const right = left + drawWidth
    pixels.fill(pixels[left], row, left)
    pixels.fill(pixels[right - 1], right, row + width)
  }
  for (let row = 0; row < first; row += width) {
    pixels.copyWithin(row, first, first + width)
  }
  for (let row = last + width; row < height * width; row += width) {
    pixels.copyWithin(row, last, last + width)
  }
}

export function drawOutpaint(
  image: HTMLImageElement,
  geometry: OutpaintGeometry
): OutpaintCanvases {
  const { width, height, offsetX, offsetY, drawWidth, drawHeight, keep } =
    geometry
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Cannot create an image canvas.')

  context.drawImage(image, offsetX, offsetY, drawWidth, drawHeight)
  const frame = context.getImageData(0, 0, width, height)
  extendBorders(frame.data, geometry)
  context.putImageData(frame, 0, 0)
  const initBase64 = canvas.toDataURL('image/png')

  // The initializer is encoded, so its canvas can now hold the mask.
  context.fillStyle = 'white'
  context.fillRect(0, 0, width, height)
  context.fillStyle = 'black'
  context.fillRect(keep.x, keep.y, keep.width, keep.height)
  return { initBase64, maskBase64: canvas.toDataURL('image/png') }
}
