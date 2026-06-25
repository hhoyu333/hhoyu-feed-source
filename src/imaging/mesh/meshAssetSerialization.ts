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
  const parts: ArrayBuffer[] = []
  let offset = 0
  const layers: Record<string, PackedMeshLayerMeta> = {}
  const addLayer = (name: string, layer: any, extras: Record<string, any> = {}) => {
    const pointsBuffer = typedArrayBuffer(layer?.pointsBuffer)
    const polysBuffer = typedArrayBuffer(layer?.polysBuffer)
    if (!pointsBuffer || !polysBuffer || pointsBuffer.byteLength === 0 || polysBuffer.byteLength === 0) return
    layers[name] = {
      pointsOffset: offset,
      pointsLen: pointsBuffer.byteLength,
      polysOffset: offset + pointsBuffer.byteLength,
      polysLen: polysBuffer.byteLength,
      pointCount: layer.pointCount ?? Math.floor(pointsBuffer.byteLength / Float32Array.BYTES_PER_ELEMENT / 3),
      triangleCount: layer.triangleCount ?? countTrianglesFromPolys(new Int32Array(polysBuffer)),
      bounds: layer.bounds ?? null,
      ...extras,
    }
    parts.push(pointsBuffer, polysBuffer)
    offset += pointsBuffer.byteLength + polysBuffer.byteLength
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
    blob.set(new Uint8Array(part), cursor)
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

export function meshLayersToAsciiStl(parts: Array<{ name: string; layer: SerializedMeshLayer | any }>, solidName = 'hhoyu_mesh'): string {
  const out: string[] = [`solid ${solidName}`]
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
          out.push(`  facet normal ${nx} ${ny} ${nz}`)
          out.push('    outer loop')
          out.push(`      vertex ${ax} ${ay} ${az}`)
          out.push(`      vertex ${bx} ${by} ${bz}`)
          out.push(`      vertex ${cx} ${cy} ${cz}`)
          out.push('    endloop')
          out.push('  endfacet')
        }
      }
      i += Number.isFinite(n) && n > 0 ? n + 1 : 3
    }
  }
  out.push(`endsolid ${solidName}`)
  return out.join('\n')
}

export function textToArrayBuffer(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer
}
