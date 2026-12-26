// Static triangle geometry only. No material scripts, sibling files, textures,
// network requests or animation data are needed for a local model preview.
const MAX_FLOATS = 9 * 250000
const decoder = new TextDecoder()
function invalid(): never {
  throw Error('Unsupported or invalid mesh')
}

function stl(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = bytes.length >= 84 ? view.getUint32(80, true) : 0
  if (count * 50 + 84 === bytes.length) {
    if (count * 9 > MAX_FLOATS) invalid()
    const vertices = new Float32Array(count * 9)
    for (let i = 0; i < count; i++)
      for (let j = 0; j < 9; j++)
        vertices[i * 9 + j] = view.getFloat32(96 + i * 50 + j * 4, true)
    return vertices
  }
  const vertices: number[] = []
  for (const match of decoder
    .decode(bytes)
    .matchAll(/\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/gi)) {
    vertices.push(+match[1], +match[2], +match[3])
    if (vertices.length > MAX_FLOATS) invalid()
  }
  return Float32Array.from(vertices)
}

function obj(bytes: Uint8Array) {
  const positions: number[][] = [],
    vertices: number[] = []
  for (const [line] of decoder
    .decode(bytes)
    .matchAll(/^[ \t]*[vf][ \t]+[^\r\n#]*/gm)) {
    if (line.length > 64000) invalid()
    const [type, ...fields] = line.trim().split(/\s+/)
    if (type === 'v') positions.push(fields.slice(0, 3).map(Number))
    if (type === 'f') {
      const points = fields.map((f) => {
        const i = Number(f.split('/')[0])
        const v = positions[i < 0 ? positions.length + i : i - 1]
        if (v?.length !== 3) invalid()
        return v
      })
      for (let j = 2; j < points.length; j++)
        vertices.push(...points[0], ...points[j - 1], ...points[j])
    }
    if (vertices.length > MAX_FLOATS || positions.length > MAX_FLOATS / 3)
      invalid()
  }
  return Float32Array.from(vertices)
}

type GltfNode = {
  mesh?: number
  children?: number[]
  matrix?: number[]
  rotation?: number[]
  translation?: number[]
  scale?: number[]
}
function transform(node: GltfNode) {
  if (node.matrix) return new DOMMatrix(node.matrix)
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1]
  const [a, b, c] = node.translation ?? [0, 0, 0]
  const [sx, sy, sz] = node.scale ?? [1, 1, 1]
  return new DOMMatrix([
    1 - 2 * (y * y + z * z),
    2 * (x * y + z * w),
    2 * (x * z - y * w),
    0,
    2 * (x * y - z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z + x * w),
    0,
    2 * (x * z + y * w),
    2 * (y * z - x * w),
    1 - 2 * (x * x + y * y),
    0,
    a,
    b,
    c,
    1,
  ]).scale(sx, sy, sz)
}

function gltf(bytes: Uint8Array, binary: boolean) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (
    binary &&
    (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2)
  )
    invalid()
  const end = binary ? 20 + view.getUint32(12, true) : bytes.length
  const scene = JSON.parse(decoder.decode(bytes.subarray(binary ? 20 : 0, end)))
  const buffers: DataView[] = scene.buffers.map(
    ({ uri }: { uri?: string }, i: number) => {
      if (!uri && binary && i === 0)
        return new DataView(
          bytes.buffer,
          bytes.byteOffset + end + 8,
          bytes.length - end - 8
        )
      if (
        !uri ||
        !/^data:application\/(octet-stream|gltf-buffer);base64,/i.test(uri)
      )
        invalid()
      return new DataView(
        Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1)), (c) =>
          c.charCodeAt(0)
        ).buffer
      )
    }
  )
  function accessor(id: number, index = false) {
    const a = scene.accessors[id],
      b = scene.bufferViews[a.bufferView]
    const buf = buffers[b.buffer],
      type = a.componentType
    if (
      a.sparse ||
      !Number.isSafeInteger(a.count) ||
      a.count < 1 ||
      a.count > MAX_FLOATS / 3
    )
      invalid()
    if (
      index
        ? a.type !== 'SCALAR' || ![5121, 5123, 5125].includes(type)
        : a.type !== 'VEC3' || type !== 5126
    )
      invalid()
    const size = index ? (type === 5121 ? 1 : type === 5123 ? 2 : 4) : 12
    const stride = b.byteStride ?? size,
      start = (b.byteOffset ?? 0) + (a.byteOffset ?? 0)
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(stride) ||
      stride < size ||
      start < 0 ||
      start + stride * (a.count - 1) + size > buf.byteLength
    )
      invalid()
    return {
      count: a.count,
      read: (i: number, k = 0): number => {
        if (i >= a.count) invalid()
        const offset = start + i * stride
        if (!index) return buf.getFloat32(offset + 4 * k, true)
        return size === 1
          ? buf.getUint8(offset)
          : size === 2
            ? buf.getUint16(offset, true)
            : buf.getUint32(offset, true)
      },
    }
  }
  const vertices: number[] = []
  const visited = new Set<number>()
  function visit(id: number, parent: DOMMatrix, depth: number) {
    if (depth > 100 || visited.has(id) || visited.size > 10000) invalid()
    visited.add(id)
    const node: GltfNode = scene.nodes[id]
    const m = parent.multiply(transform(node))
    for (const child of node.children ?? []) visit(child, m, depth + 1)
    if (node.mesh === undefined) return
    for (const primitive of scene.meshes[node.mesh].primitives) {
      if ((primitive.mode ?? 4) !== 4) continue
      const positions = accessor(primitive.attributes.POSITION)
      const idx =
        primitive.indices === undefined
          ? null
          : accessor(primitive.indices, true)
      const count = idx?.count ?? positions.count
      if (count % 3 || vertices.length + count * 3 > MAX_FLOATS) invalid()
      for (let k = 0; k < count; k++) {
        const i = idx ? idx.read(k) : k
        const x = positions.read(i),
          y = positions.read(i, 1),
          z = positions.read(i, 2)
        vertices.push(
          m.m11 * x + m.m21 * y + m.m31 * z + m.m41,
          m.m12 * x + m.m22 * y + m.m32 * z + m.m42,
          m.m13 * x + m.m23 * y + m.m33 * z + m.m43
        )
      }
    }
  }
  for (const id of scene.scenes[scene.scene ?? 0].nodes)
    visit(id, new DOMMatrix(), 0)
  return Float32Array.from(vertices)
}

export function geometry(bytes: Uint8Array, ext: string) {
  const values =
    ext === 'stl'
      ? stl(bytes)
      : ext === 'obj'
        ? obj(bytes)
        : gltf(bytes, ext === 'glb')
  if (!values.length || values.length % 9) invalid()
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) invalid()
    min[i % 3] = Math.min(min[i % 3], values[i])
    max[i % 3] = Math.max(max[i % 3], values[i])
  }
  const radius = Math.hypot(...max.map((v, i) => v - min[i])) / 2
  if (!radius) invalid()
  for (let i = 0; i < values.length; i++)
    values[i] = (values[i] - (min[i % 3] + max[i % 3]) / 2) / radius
  return values
}
