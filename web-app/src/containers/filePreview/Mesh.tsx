import { useEffect, useRef, useState } from 'react'
import { ZoomIn, ZoomOut, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/i18n/react-i18next-compat'

const vertex = `#version 300 es
in vec3 position;
out vec3 surface;
uniform vec2 angles, scale;
void main(){
  vec2 c=cos(angles), s=sin(angles);
  vec3 p=position;
  p.xz=mat2(c.x,s.x,-s.x,c.x)*p.xz;
  p.yz=mat2(c.y,s.y,-s.y,c.y)*p.yz;
  surface=p;
  gl_Position=vec4(p.xy*scale,-p.z*0.9,1.);
}`
const fragment = `#version 300 es
precision highp float;
in vec3 surface;
out vec4 color;
void main(){
  vec3 normal=normalize(cross(dFdx(surface),dFdy(surface)));
  float light=0.36+0.64*max(0.,dot(normal,normalize(vec3(-0.4,0.65,0.8))));
  color=vec4(light*vec3(0.52,0.74,0.97),1.);
}`

export function Mesh({ vertices }: { vertices: Float32Array }) {
  const { t } = useTranslation('chat')
  const canvas = useRef<HTMLCanvasElement>(null)
  const [failed, setFailed] = useState(false)
  const camera = useRef({ x: 0.4, y: -0.35, zoom: 1, draw: () => {} })
  useEffect(() => {
    const el = canvas.current!
    const gl = el.getContext('webgl2', { antialias: true })
    if (!gl) {
      setFailed(true)
      return
    }
    const program = gl.createProgram()!
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, src)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program)
      setFailed(true)
      return
    }
    gl.useProgram(program)
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)
    const attr = gl.getAttribLocation(program, 'position')
    gl.enableVertexAttribArray(attr)
    gl.vertexAttribPointer(attr, 3, gl.FLOAT, false, 0, 0)
    gl.enable(gl.DEPTH_TEST)
    const angles = gl.getUniformLocation(program, 'angles'),
      scale = gl.getUniformLocation(program, 'scale')
    const view = camera.current
    let frame = 0
    view.draw = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const w = el.width,
          h = el.height
        if (!w || !h) return
        gl.viewport(0, 0, w, h)
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
        gl.uniform2f(angles, view.x, view.y)
        const size = Math.min(w, h) * view.zoom
        gl.uniform2f(scale, size / w, size / h)
        gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 3)
      })
    }
    const observer = new ResizeObserver(() => {
      el.width = el.clientWidth * Math.min(devicePixelRatio, 2)
      el.height = el.clientHeight * Math.min(devicePixelRatio, 2)
      view.draw()
    })
    observer.observe(el)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
    }
  }, [vertices])
  const view = camera.current
  const zoom = (factor: number) => {
    view.zoom = Math.min(8, Math.max(0.2, view.zoom * factor))
    view.draw()
  }
  if (failed) return <p className="p-4">{t('attachmentPreview.failed')}</p>
  return (
    <div className="flex h-full flex-col bg-muted/20">
      <div className="flex items-center justify-center gap-1 border-b p-1">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('settings:shortcuts.zoomOut')}
          onClick={() => zoom(0.8)}
        >
          <ZoomOut />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('common:reset')}
          onClick={() => {
            view.x = 0.4
            view.y = -0.35
            view.zoom = 1
            view.draw()
          }}
        >
          <RotateCcw />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('settings:shortcuts.zoomIn')}
          onClick={() => zoom(1.25)}
        >
          <ZoomIn />
        </Button>
      </div>
      <canvas
        ref={canvas}
        tabIndex={0}
        aria-label="3D"
        className="min-h-0 w-full flex-1 cursor-grab touch-none active:cursor-grabbing"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            view.x -= e.movementX / 100
            view.y += e.movementY / 100
            view.draw()
          }
        }}
        onKeyDown={(e) => {
          if (
            ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
          ) {
            e.preventDefault()
            view.x +=
              e.key === 'ArrowLeft' ? 0.1 : e.key === 'ArrowRight' ? -0.1 : 0
            view.y +=
              e.key === 'ArrowDown' ? 0.1 : e.key === 'ArrowUp' ? -0.1 : 0
            view.draw()
          }
        }}
      />
    </div>
  )
}
