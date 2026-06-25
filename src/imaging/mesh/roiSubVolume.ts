// ── ROI Local High-Quality Mesh · Sub-Volume Extraction (Phase 4) ──
// Pure data module: extracts an axis-aligned ROI sub-volume from a volume's
// scalarData, with per-quality size caps + stride down-sampling.
// NO vtk.js / React / Electron / MeshLifecycle / native imports.
//
// NOTE: the world AABB is computed inline (equivalent to roiWorldBounds() in
// roi-transparency.ts) ON PURPOSE — importing roiWorldBounds would transitively
// pull vtk.js (that module imports vtkPlane), which this phase forbids.

import type { RoiLocalMeshQuality, NormalizedROI } from './roi-local-mesh'

export interface RoiSubVolumeInput {
  roi: NormalizedROI
  scalarData: Int16Array | Uint16Array | Float32Array
  dimensions: [number, number, number]
  spacing: [number, number, number]
  origin: [number, number, number]
  direction?: number[] | Float32Array | Float64Array
  quality: RoiLocalMeshQuality
}

export interface RoiSubVolume {
  roi: NormalizedROI
  dims: [number, number, number]
  spacing: [number, number, number]
  originWorld: [number, number, number]
  direction?: number[]
  scalarData: Int16Array | Uint16Array | Float32Array
  stats: {
    min: number
    max: number
    mean?: number
    voxelCount: number
    durationMs: number
    originalAabbDims: [number, number, number]
    sampledEvery: [number, number, number]
  }
  warnings: string[]
}

const QUALITY_LIMIT: Record<RoiLocalMeshQuality, number> = {
  fast: 128,
  balanced: 192,
  clinical: 256,
}

type TypedScalar = Int16Array | Uint16Array | Float32Array

function makeLike(arr: TypedScalar, length: number): TypedScalar {
  if (arr instanceof Int16Array) return new Int16Array(length)
  if (arr instanceof Uint16Array) return new Uint16Array(length)
  return new Float32Array(length)
}

function nowMs(): number {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()
}

function isNearIdentity(direction?: number[] | Float32Array | Float64Array): boolean {
  if (!direction) return true
  const d = Array.from(direction as ArrayLike<number>)
  if (d.length < 9) return true
  const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  return identity.every((v, i) => Math.abs((d[i] ?? v) - v) < 1e-3)
}

/** World-space AABB of the (possibly oriented) ROI. Equivalent to roiWorldBounds. */
function roiWorldAabb(roi: NormalizedROI): [number, number, number, number, number, number] {
  const c = roi.centerWorld
  const h = roi.halfSizeWorld
  const ax = (roi.axesWorld ?? [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) as number[][]
  const xs: number[] = []; const ys: number[] = []; const zs: number[] = []
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    xs.push(c[0] + ax[0][0] * sx * h[0] + ax[1][0] * sy * h[1] + ax[2][0] * sz * h[2])
    ys.push(c[1] + ax[0][1] * sx * h[0] + ax[1][1] * sy * h[1] + ax[2][1] * sz * h[2])
    zs.push(c[2] + ax[0][2] * sx * h[0] + ax[1][2] * sy * h[1] + ax[2][2] * sz * h[2])
  }
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), Math.min(...zs), Math.max(...zs)]
}

/** Overlap of [w0,w1] world range with [0,dim-1] voxel range (origin/spacing fallback). */
function axisRange(w0: number, w1: number, origin: number, spacing: number, dim: number): { start: number; span: number } | null {
  const toIdx = (w: number) => (spacing !== 0 ? (w - origin) / spacing : 0)
  let lo = Math.floor(Math.min(toIdx(w0), toIdx(w1)))
  let hi = Math.ceil(Math.max(toIdx(w0), toIdx(w1)))
  if (hi < 0 || lo > dim - 1) return null
  lo = Math.max(0, lo)
  hi = Math.min(dim - 1, hi)
  return { start: lo, span: hi - lo + 1 }
}

export function extractRoiSubVolume(input: RoiSubVolumeInput): RoiSubVolume {
  const t0 = nowMs()
  const warnings: string[] = []
  const { roi, scalarData, dimensions, spacing, origin, direction, quality } = input
  const [dimX, dimY, dimZ] = dimensions
  const [spX, spY, spZ] = spacing
  const [oX, oY, oZ] = origin

  if (!isNearIdentity(direction)) {
    warnings.push('Oriented ROI/direction fallback to axis-aligned sampling')
  }
  // Phase 4: direction matrix not fully applied; using AABB fallback.
  warnings.push('Direction matrix not fully applied in Phase 4; using AABB fallback.')

  const [minX, maxX, minY, maxY, minZ, maxZ] = roiWorldAabb(roi)
  const rx = axisRange(minX, maxX, oX, spX, dimX)
  const ry = axisRange(minY, maxY, oY, spY, dimY)
  const rz = axisRange(minZ, maxZ, oZ, spZ, dimZ)
  const dirOut = direction ? Array.from(direction as ArrayLike<number>) : undefined

  if (!rx || !ry || !rz) {
    warnings.push('ROI AABB is outside volume bounds')
    return {
      roi, dims: [0, 0, 0], spacing: [spX, spY, spZ], originWorld: [oX, oY, oZ], direction: dirOut,
      scalarData: makeLike(scalarData, 0),
      stats: { min: 0, max: 0, mean: 0, voxelCount: 0, durationMs: nowMs() - t0, originalAabbDims: [0, 0, 0], sampledEvery: [1, 1, 1] },
      warnings,
    }
  }

  const originalAabbDims: [number, number, number] = [rx.span, ry.span, rz.span]
  const limit = QUALITY_LIMIT[quality] ?? 192
  const strideX = Math.max(1, Math.ceil(rx.span / limit))
  const strideY = Math.max(1, Math.ceil(ry.span / limit))
  const strideZ = Math.max(1, Math.ceil(rz.span / limit))
  const outX = Math.floor((rx.span - 1) / strideX) + 1
  const outY = Math.floor((ry.span - 1) / strideY) + 1
  const outZ = Math.floor((rz.span - 1) / strideZ) + 1
  const voxelCount = outX * outY * outZ
  const out = makeLike(scalarData, voxelCount)

  let min = Infinity; let max = -Infinity; let sum = 0; let dst = 0
  for (let zz = 0; zz < outZ; zz++) {
    const sz = rz.start + zz * strideZ
    for (let yy = 0; yy < outY; yy++) {
      const sy = ry.start + yy * strideY
      const rowBase = (sz * dimY + sy) * dimX
      for (let xx = 0; xx < outX; xx++) {
        const v = scalarData[rowBase + rx.start + xx * strideX] as number
        out[dst++] = v
        if (v < min) min = v
        if (v > max) max = v
        sum += v
      }
    }
  }
  const mean = voxelCount ? sum / voxelCount : 0

  return {
    roi,
    dims: [outX, outY, outZ],
    spacing: [spX * strideX, spY * strideY, spZ * strideZ],
    originWorld: [oX + rx.start * spX, oY + ry.start * spY, oZ + rz.start * spZ],
    direction: dirOut,
    scalarData: out,
    stats: { min, max, mean, voxelCount, durationMs: nowMs() - t0, originalAabbDims, sampledEvery: [strideX, strideY, strideZ] },
    warnings,
  }
}
