const MESH_LAYER_NAMES = ['bone', 'metal', 'airway', 'mandible', 'teeth'] as const

export type MeshLayerName = typeof MESH_LAYER_NAMES[number]

export interface SerializedMeshLayer {
  pointsBuffer: ArrayBuffer
  polysBuffer: ArrayBuffer
  pointCount: number
  triangleCount: number
  bounds?: number[] | null
}

export interface PackedMeshLayerMeta {
  pointsOffset: number
  pointsLen: number
  polysOffset: number
  polysLen: number
  pointCount: number
  triangleCount: number
  bounds?: number[] | null
  kind?: string
  color?: number[]
  opacity?: number
}

function cloneArrayBuffer(buffer: ArrayBufferLike): ArrayBuffer {
  const src = new Uint8Array(buffer as ArrayBuffer)
  const out = new Uint8Array(src.byteLength)
  out.set(src)
  return out.buffer
}

function typedArrayBuffer(view: ArrayBufferView | ArrayBuffer | undefined): ArrayBuffer | null {
  if (!view) return null
  if (view instanceof ArrayBuffer) return cloneArrayBuffer(view)
  return cloneArrayBuffer(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength))
}

function byteView(view: ArrayBufferView | ArrayBuffer | undefined): Uint8Array | null {
  if (!view) return null
  if (view instanceof ArrayBuffer) return new Uint8Array(view)
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength)
}

function countTrianglesFromPolys(polys: ArrayLike<number>): number {
  let triangles = 0
  let i = 0
  while (i < polys.length) {
    const n = Number(polys[i])
    if (n >= 3 && i + n < polys.length) triangles += Math.max(1, n - 2)
    i += Number.isFinite(n) && n > 0 ? n + 1 : 3
  }
  return triangles
}

export function polyDataToNativeMeshLayer(polyData: any): SerializedMeshLayer | null {
  const points = polyData?.getPoints?.()?.getData?.()
  const polys = polyData?.getPolys?.()?.getData?.()
  const pointsBuffer = typedArrayBuffer(points)
  const polysBuffer = typedArrayBuffer(polys)
  if (!pointsBuffer || !polysBuffer || pointsBuffer.byteLength === 0 || polysBuffer.byteLength === 0) return null
  const pointCount = Math.floor(pointsBuffer.byteLength / Float32Array.BYTES_PER_ELEMENT / 3)
  const triCount = polyData?.getPolys?.()?.getNumberOfCells?.() ?? polyData?.getNumberOfCells?.() ?? countTrianglesFromPolys(new Int32Array(polysBuffer))
  return {
    pointsBuffer,
    polysBuffer,
    pointCount,
    triangleCount: Number(triCount || 0),
    bounds: polyData?.getBounds?.() ? Array.from(polyData.getBounds()) : null,
  }
}

export function normalizeNativeMeshResult(nativeResult: any): any | null {
  if (!nativeResult) return null
  if (nativeResult.bone?.pointsBuffer && nativeResult.bone?.polysBuffer) return nativeResult
  const pointsBuffer = typedArrayBuffer(nativeResult.points)
  const polysBuffer = typedArrayBuffer(nativeResult.polys)
  if (!pointsBuffer || !polysBuffer) return null
  return {
    bone: {
      pointsBuffer,
      polysBuffer,
      pointCount: Math.floor(pointsBuffer.byteLength / Float32Array.BYTES_PER_ELEMENT / 3),
      triangleCount: countTrianglesFromPolys(new Int32Array(polysBuffer)),
      bounds: nativeResult.bounds ?? null,
    },
    metrics: nativeResult.metrics ?? {},
  }
}

export function packMeshLayers(nativeResult: any, roiLocalLayers: Record<string, any>[] = []) {
  const parts: Uint8Array[] = []
  let offset = 0
  const layers: Record<string, PackedMeshLayerMeta> = {}
  const addLayer = (name: string, layer: any, extras: Record<string, any> = {}) => {
    const pointsBytes = byteView(layer?.pointsBuffer)
    const polysBytes = byteView(layer?.polysBuffer)
    if (!pointsBytes || !polysBytes || pointsBytes.byteLength === 0 || polysBytes.byteLength === 0) return
    layers[name] = {
      pointsOffset: offset,
      pointsLen: pointsBytes.byteLength,
      polysOffset: offset + pointsBytes.byteLength,
      polysLen: polysBytes.byteLength,
      pointCount: layer.pointCount ?? Math.floor(pointsBytes.byteLength / Float32Array.BYTES_PER_ELEMENT / 3),
      triangleCount: layer.triangleCount ?? countTrianglesFromPolys(new Int32Array(polysBytes.buffer, polysBytes.byteOffset, Math.floor(polysBytes.byteLength / Int32Array.BYTES_PER_ELEMENT))),
      bounds: layer.bounds ?? null,
      ...extras,
    }
    parts.push(pointsBytes, polysBytes)
    offset += pointsBytes.byteLength + polysBytes.byteLength
  }
  for (const name of MESH_LAYER_NAMES) addLayer(name, nativeResult?.[name])
  roiLocalLayers.forEach((layer, index) => {
    addLayer(`roiLocal:${layer.kind || 'layer'}:${index}`, layer, {
      kind: layer.kind,
      color: layer.color,
      opacity: layer.opacity,
    })
  })
  const blob = new Uint8Array(offset)
  let cursor = 0
  for (const part of parts) {
    blob.set(part, cursor)
    cursor += part.byteLength
  }
  return { layers, buffer: blob.buffer, byteLength: offset }
}

export function unpackMeshLayers(meta: any, buffer: ArrayBuffer): { nativeResult: any; roiLocalLayers: any[] } {
  const nativeResult: any = { metrics: meta?.metrics ?? {} }
  const roiLocalLayers: any[] = []
  for (const [name, layer] of Object.entries<PackedMeshLayerMeta>(meta?.layers || {})) {
    const decoded = {
      pointsBuffer: buffer.slice(layer.pointsOffset, layer.pointsOffset + layer.pointsLen),
      polysBuffer: buffer.slice(layer.polysOffset, layer.polysOffset + layer.polysLen),
      pointCount: layer.pointCount,
      triangleCount: layer.triangleCount,
      bounds: layer.bounds ?? null,
    }
    if (name.startsWith('roiLocal:')) {
      roiLocalLayers.push({
        ...decoded,
        id: name,
        kind: layer.kind || 'local-tooth-root',
        color: layer.color,
        opacity: layer.opacity,
      })
    } else {
      nativeResult[name] = decoded
    }
  }
  return { nativeResult, roiLocalLayers }
}

function normal(ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
  const nx = ay * bz - az * by
  const ny = az * bx - ax * bz
  const nz = ax * by - ay * bx
  const len = Math.hypot(nx, ny, nz) || 1
  return [nx / len, ny / len, nz / len]
}

function countLayerTriangles(layer: SerializedMeshLayer | any): number {
  if (Number.isFinite(Number(layer?.triangleCount)) && Number(layer.triangleCount) > 0) {
    return Number(layer.triangleCount)
  }
  return countTrianglesFromPolys(new Int32Array(layer.polysBuffer))
}

export function meshLayersToBinaryStl(parts: Array<{ name: string; layer: SerializedMeshLayer | any }>, solidName = 'hhoyu_mesh'): { buffer: ArrayBuffer; triangleCount: number } {
  const triangleCount = parts.reduce((sum, part) => sum + countLayerTriangles(part.layer), 0)
  if (!triangleCount) return { buffer: new ArrayBuffer(84), triangleCount: 0 }
  if (triangleCount > 0xffffffff) throw new Error('STL 三角面数量超过 binary STL 上限')

  const buffer = new ArrayBuffer(84 + triangleCount * 50)
  const bytes = new Uint8Array(buffer)
  const header = new TextEncoder().encode(`HHOYU binary STL ${solidName}`.slice(0, 80))
  bytes.set(header, 0)
  const view = new DataView(buffer)
  view.setUint32(80, triangleCount, true)
  let offset = 84

  for (const part of parts) {
    const points = new Float32Array(part.layer.pointsBuffer)
    const polys = new Int32Array(part.layer.polysBuffer)
    let i = 0
    while (i < polys.length) {
      const n = polys[i]
      if (n >= 3 && i + n < polys.length) {
        const base = polys[i + 1]
        for (let k = 1; k < n - 1; k++) {
          const ia = base * 3
          const ib = polys[i + 1 + k] * 3
          const ic = polys[i + 2 + k] * 3
          const ax = points[ia], ay = points[ia + 1], az = points[ia + 2]
          const bx = points[ib], by = points[ib + 1], bz = points[ib + 2]
          const cx = points[ic], cy = points[ic + 1], cz = points[ic + 2]
          const [nx, ny, nz] = normal(bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az)
          view.setFloat32(offset, nx, true); offset += 4
          view.setFloat32(offset, ny, true); offset += 4
          view.setFloat32(offset, nz, true); offset += 4
          view.setFloat32(offset, ax, true); offset += 4
          view.setFloat32(offset, ay, true); offset += 4
          view.setFloat32(offset, az, true); offset += 4
          view.setFloat32(offset, bx, true); offset += 4
          view.setFloat32(offset, by, true); offset += 4
          view.setFloat32(offset, bz, true); offset += 4
          view.setFloat32(offset, cx, true); offset += 4
          view.setFloat32(offset, cy, true); offset += 4
          view.setFloat32(offset, cz, true); offset += 4
          view.setUint16(offset, 0, true); offset += 2
        }
      }
      i += Number.isFinite(n) && n > 0 ? n + 1 : 3
    }
  }
  return { buffer, triangleCount }
}
