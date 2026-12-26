import { afterEach, describe, expect, it, vi } from 'vitest'

import { drawOutpaint, loadImage } from '../canvas'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('loadImage', () => {
  it('waits for decoding and propagates a decode error', async () => {
    const decode = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Invalid PNG'))
    vi.stubGlobal(
      'Image',
      class {
        decode = decode
      }
    )

    await expect(loadImage('blob:photo')).resolves.toMatchObject({
      src: 'blob:photo',
    })
    await expect(loadImage('blob:bad')).rejects.toThrow('Invalid PNG')
  })
})

describe('drawOutpaint', () => {
  it('extends the nearest source pixels through all four corners and masks only the keep rectangle in black', () => {
    const width = 5
    const height = 4
    const pixels = new Uint8ClampedArray(width * height * 4)
    const a = [230, 15, 17, 255]
    const b = [12, 72, 81, 128]
    const c = [31, 33, 99, 255]
    const d = [11, 22, 33, 44]
    const black = [0, 0, 0, 255]
    const white = [255, 255, 255, 255]
    const image = new Image()

    // jsdom has no canvas rasterizer. Supply a decoded 2x2 image and
    // snapshot the RGBA bytes at the point each PNG would be encoded.
    const context = {
      drawImage: vi.fn((_: HTMLImageElement, x: number, y: number) => {
        pixels.set([...a, ...b], 4 * (y * width + x))
        pixels.set([...c, ...d], 4 * ((y + 1) * width + x))
      }),
      getImageData: () => ({ data: pixels.slice() }),
      putImageData: ({ data }: ImageData) => pixels.set(data),
      fillStyle: '',
      fillRect(x: number, y: number, w: number, h: number) {
        const color = this.fillStyle === 'black' ? black : white
        for (let row = y; row < y + h; row++) {
          for (let col = x; col < x + w; col++) {
            pixels.set(color, 4 * (row * width + col))
          }
        }
      },
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as never
    )
    const frames: number[][] = []
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(
      (type) => {
        expect(type).toBe('image/png')
        frames.push(Array.from(pixels))
        return `frame-${frames.length}`
      }
    )

    expect(
      drawOutpaint(image, {
        width,
        height,
        offsetX: 2,
        offsetY: 1,
        drawWidth: 2,
        drawHeight: 2,
        keep: { x: 2, y: 1, width: 1, height: 2 },
      })
    ).toEqual({ initBase64: 'frame-1', maskBase64: 'frame-2' })
    expect(context.drawImage).toHaveBeenCalledWith(image, 2, 1, 2, 2)
    const upper = [a, a, a, b, b]
    const lower = [c, c, c, d, d]
    expect(frames[0]).toEqual([upper, upper, lower, lower].flat(2))
    const margin = Array(width).fill(white)
    const middle = [white, white, black, white, white]
    expect(frames[1]).toEqual([margin, middle, middle, margin].flat(2))
  })
})
