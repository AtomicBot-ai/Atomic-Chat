import { act, render, screen, waitFor } from '@testing-library/react'
import { page } from '@vitest/browser/context'
import { expect, it } from 'vitest'
import {
  DEFAULT_FONT_SIZE,
  XL_FONT_SIZE,
  setFontSize,
  setTheme,
  settle,
  withTranslations,
} from '@/test/layout'
import { TextPreview } from './TextPreview'
import { geometry } from './geometry'
import { Mesh } from './Mesh'
import { seedServiceHub } from '@/test/service-hub'

it.each([
  [1024, 260, XL_FONT_SIZE, 'dark'],
  [1280, 540, DEFAULT_FONT_SIZE, 'light'],
] as const)(
  'contains wide tables and controls at %i px',
  async (width, panel, font, theme) => {
    await page.viewport(width, 720)
    setTheme(theme)
    setFontSize(font)
    const { container } = render(
      withTranslations(
        <div style={{ width: panel, height: 400 }} className="flex flex-col">
          <TextPreview
            ext="csv"
            markdown={false}
            text={
              'Checkpoint,Quantization,Context,Size,Progress\n' +
              'checkpoint-'.repeat(60) +
              ',Q4_K_M,131072,24 GB,100%'
            }
          />
        </div>
      )
    )
    await act(settle)
    const bounds = container.firstElementChild!.getBoundingClientRect()
    for (const button of screen
      .getAllByRole('button')
      .filter((el) => !el.closest('table'))) {
      const box = button.getBoundingClientRect()
      expect(box.left).toBeGreaterThanOrEqual(bounds.left - 1)
      expect(box.right).toBeLessThanOrEqual(bounds.right + 1)
    }
    expect(container.firstElementChild!.scrollWidth).toBeLessThanOrEqual(
      panel + 1
    )
    expect(
      screen.getByRole('table').getBoundingClientRect().width
    ).toBeGreaterThan(panel)
  }
)

it('reads embedded glTF positions and applies node scale', () => {
  const points = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
  const file = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, scale: [2, 1, 1] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [
      {
        byteLength: 36,
        uri:
          'data:application/octet-stream;base64,' +
          btoa(String.fromCharCode(...new Uint8Array(points.buffer))),
      },
    ],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [{ componentType: 5126, count: 3, type: 'VEC3', bufferView: 0 }],
  }
  const vertices = geometry(
    new TextEncoder().encode(JSON.stringify(file)),
    'gltf'
  )
  expect(vertices[3]).toBeCloseTo(2 * vertices[7])
  expect(vertices[3]).toBeCloseTo(2 / Math.sqrt(5))
})

it('renders a standalone Mermaid graph as a diagram', async () => {
  seedServiceHub()
  const { container } = render(
    withTranslations(
      <div style={{ width: 360, height: 320 }} className="flex flex-col">
        <TextPreview
          ext="mmd"
          text="graph LR; Start-->Finish"
          markdown={false}
        />
      </div>
    )
  )
  await waitFor(
    () => expect(container.querySelector('svg .node')).toBeTruthy(),
    { timeout: 5000 }
  )
  expect(
    container.querySelector('svg .node')?.getBoundingClientRect().width
  ).toBeGreaterThan(0)
})

it('compiles the geometry shaders and sizes a 3D canvas to the panel', async () => {
  const supported = !!document.createElement('canvas').getContext('webgl2')
  const { container } = render(
    withTranslations(
      <div style={{ width: 300, height: 360 }}>
        <Mesh vertices={new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0])} />
      </div>
    )
  )
  await act(settle)
  if (!supported) {
    expect(container.querySelector('canvas')).toBeNull()
    expect(container.textContent).toBeTruthy()
    return
  }
  const canvas = container.querySelector('canvas')!
  expect(canvas.clientWidth).toBe(300)
  expect(canvas.clientHeight).toBeGreaterThan(250)
  const gl = canvas.getContext('webgl2')!
  expect(gl.getParameter(gl.CURRENT_PROGRAM)).toBeTruthy()
  expect(gl.getError()).toBe(gl.NO_ERROR)
})
