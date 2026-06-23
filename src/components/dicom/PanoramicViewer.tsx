import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { loadCprCaseState, saveCprCaseState } from '../../services/dicom/cprCaseState'
import {
  createNerveCanalCaseIdentity,
  loadNerveCanalCaseState,
  saveNerveCanalCaseState,
} from '../../services/dicom/nerveCanalCaseState'
import { setCprSelection } from '../../imaging/state/clinicalState'
import { loadImplantPlanCaseState, saveImplantPlanCaseState } from '../../services/dicom/implantPlanCaseState'
import { applyCbctRenderingStyle, resetCbctCameraToFront } from './cbctVolumeRendering'
import { CORNERSTONE_JAW_CAMERAS, JAW_VIEW_BUTTONS, type JawViewPreset } from './jawViewPresets'
import {
  canvasXToCurveIndex,
  canvasHitTolerance,
  curveIndexToCanvasX,
  curveCanvasX,
  curveLengthMm,
  imageToScreenPoint,
  screenToImagePoint,
} from './panoramicGeometry'
import {
  createNerveCanalTube,
  deleteNerveCanalTube,
  type NerveCanalTube,
} from './nerveCanalVtkOverlay'
import {
  createVolumeGeometry,
  patientToVoxel as enginePatientToVoxel,
  voxelToPatient as engineVoxelToPatient,
} from '../../imaging/core/imagingCoordinateService'
import { createWadoImageIds, getCornerstoneRuntime } from '../../imaging/core/dicomDataService'
import '../../imaging/camera/cpr-verify' // CPR keyframe precision validation
import type { VolumeGeometry } from '../../../packages/imaging-engine/src/geometry/coordinate-transform'
import {
  createCrossSectionFrame,
  patientPointFromSection,
  sectionCoordinatesFromPatient,
} from '../../imaging/geometry/crossSectionFrame'
import type { RoiAxesWorld, RoiBox, WorldPoint } from '../../imaging/roi/roi-transparency'

// Expose series for debug access
;(window as any).__panoramicSeries = undefined

type Point3D = { x: number; y: number; z: number }
type NativeSlice = {
  pixelData?: any
  pixel_data?: any
  width: number
  height: number
  index?: number
  role?: 'previous' | 'current' | 'next'
  requestId?: number
  position?: Point3D
}
type Series = {
  id?: string
  nativeHandleId?: string
  nativeRenderHandleId?: string
  nativeRenderMetadata?: Record<string, any> | null
  slices?: Array<{ fileId: string; fileUrl?: string; filePath?: string }>
  metadata?: {
    rows?: number
    cols?: number
    sliceCount?: number
    pixelSpacing?: number[]
    sliceThickness?: number
    origin?: number[]
    direction?: number[]
    frameOfReferenceUid?: string
  }
} | null

type Props = {
  series: Series
  onStatusChange: (message: string) => void
  onError: (message: string) => void
}
type CanalPoint = { position: Point3D; sliceIndex: number; radius: number }
type Canal = { side: 'left' | 'right'; points: CanalPoint[]; visible: boolean; radius: number }
type Canals = Record<'left' | 'right', Canal>
type NervePointFocus = { side: 'left' | 'right'; curveIndex: number; position: Point3D } | null
type Implant = { id: string; label: string; entry: Point3D | null; apex: Point3D | null; diameter: number; visible: boolean }
type ImplantClearance = { distance: number; side: 'left' | 'right'; warning: boolean } | null
type CrossDragState = { mode: 'angle' | 'position'; x: number; y: number; selectedIndex: number; surfaceOffsetMm: number } | null
type CprDragMode = 'vertical' | 'horizontal' | 'both' | 'angle' | null
type RgbaCacheEntry = { imageData: ImageData; touchedAt: number }

const BONE_CENTER = 400
const BONE_WIDTH = 2000
const CURVE_POINT_COUNT = 161
const CONTROL_POINT_COUNT = 9
const CANVAS_CSS_HPX = 360
const CROSSHAIR_HIT_TOLERANCE_CSS_PX = 12
const CONTROL_POINT_HIT_TOLERANCE_CSS_PX = 10
const CPR_OFFSET_WHEEL_STEP_MM = 0.5

// Module-level cache for user-set axial index (persists across component remounts)
// + localStorage for cross-restart persistence
const AXIAL_INDEX_KEY = 'hhoyu_pano_axial_index'
function loadCachedAxialIndex(): number | null {
  try {
    const v = localStorage.getItem(AXIAL_INDEX_KEY)
    if (v !== null) return Math.max(0, Math.min(10000, Number(v)))
  } catch {}
  return null
}
function saveCachedAxialIndex(v: number) {
  try { localStorage.setItem(AXIAL_INDEX_KEY, String(Math.round(v))) } catch {}
}
let cachedAxialIndex: number | null = loadCachedAxialIndex()
const EMPTY_CANALS: Canals = {
  left: { side: 'left', points: [], visible: true, radius: 1.5 },
  right: { side: 'right', points: [], visible: true, radius: 1.5 },
}

function copyCanals(canals: Canals): Canals {
  return {
    left: { ...canals.left, points: canals.left.points.map(point => ({ ...point, position: { ...point.position } })) },
    right: { ...canals.right, points: canals.right.points.map(point => ({ ...point, position: { ...point.position } })) },
  }
}

function toBytes(value: any): Uint8Array {
  if (!value) return new Uint8Array()
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (value.buffer instanceof ArrayBuffer) {
    return new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength || value.length)
  }
  return new Uint8Array(Object.values(value))
}

function drawRgba(canvas: HTMLCanvasElement | null, data: Uint8ClampedArray | null, width: number, height: number) {
  if (!canvas || !data || !width || !height) return
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')?.putImageData(new ImageData(data, width, height), 0, 0)
}

function drawWindowedSlice(canvas: HTMLCanvasElement | null, slice: NativeSlice | null, center = BONE_CENTER, width = BONE_WIDTH) {
  if (!canvas || !slice?.width || !slice?.height) return
  const bytes = toBytes(slice.pixelData || slice.pixel_data)
  if (bytes.byteLength < slice.width * slice.height * 2) return
  const pixels = new Int16Array(bytes.buffer, bytes.byteOffset, slice.width * slice.height)
  const rgba = new Uint8ClampedArray(slice.width * slice.height * 4)
  const low = center - width / 2
  const high = center + width / 2
  for (let index = 0; index < pixels.length; index++) {
    const gray = Math.round(Math.max(0, Math.min(1, (pixels[index] - low) / (high - low))) * 255)
    const offset = index * 4
    rgba[offset] = gray
    rgba[offset + 1] = gray
    rgba[offset + 2] = gray
    rgba[offset + 3] = 255
  }
  canvas.width = slice.width
  canvas.height = slice.height
  canvas.getContext('2d')?.putImageData(new ImageData(rgba, slice.width, slice.height), 0, 0)
}

function drawWindowedSliceCached(
  canvas: HTMLCanvasElement | null,
  slice: NativeSlice | null,
  center: number,
  width: number,
  cache: Map<string, RgbaCacheEntry>,
  cacheKey: string,
  metrics: { hits: number; misses: number },
) {
  if (!canvas || !slice?.width || !slice?.height) return
  let entry = cache.get(cacheKey)
  if (entry) {
    metrics.hits += 1
    entry.touchedAt = performance.now()
  } else {
    const bytes = toBytes(slice.pixelData || slice.pixel_data)
    if (bytes.byteLength < slice.width * slice.height * 2) return
    const pixels = new Int16Array(bytes.buffer, bytes.byteOffset, slice.width * slice.height)
    const rgba = new Uint8ClampedArray(slice.width * slice.height * 4)
    const low = center - width / 2
    const high = center + width / 2
    for (let index = 0; index < pixels.length; index++) {
      const gray = Math.round(Math.max(0, Math.min(1, (pixels[index] - low) / (high - low))) * 255)
      const offset = index * 4
      rgba[offset] = gray
      rgba[offset + 1] = gray
      rgba[offset + 2] = gray
      rgba[offset + 3] = 255
    }
    entry = { imageData: new ImageData(rgba, slice.width, slice.height), touchedAt: performance.now() }
    cache.set(cacheKey, entry)
    metrics.misses += 1
    if (cache.size > 9) {
      const oldest = [...cache.entries()].sort((left, right) => left[1].touchedAt - right[1].touchedAt)[0]
      if (oldest) cache.delete(oldest[0])
    }
  }
  canvas.width = entry.imageData.width
  canvas.height = entry.imageData.height
  canvas.getContext('2d')?.putImageData(entry.imageData, 0, 0)
}

function syncOverlaySize(overlay: HTMLCanvasElement | null, base: HTMLCanvasElement | null) {
  if (!overlay || !base || !base.width || !base.height) return false
  if (overlay.width !== base.width) overlay.width = base.width
  if (overlay.height !== base.height) overlay.height = base.height
  return true
}

/**
 * Score how well a U-shape template (control points in patient space) aligns
 * with bone in an axial slice. Returns sum of HU values along the curve path.
 * Higher score = better alignment with dental arch.
 */
function scoreArchPosition(
  slice: NativeSlice,
  controls: Point3D[],
  series: Series
): number {
  const bytes = toBytes(slice.pixelData || slice.pixel_data)
  if (bytes.byteLength < slice.width * slice.height * 2) return 0
  const pixels = new Int16Array(bytes.buffer, bytes.byteOffset, slice.width * slice.height)
  // Sample ~150 points along the curve
  const curvePoints: Array<{ x: number; y: number }> = []
  for (let t = 0; t <= 1; t += 1 / 150) {
    const idx = t * (controls.length - 1)
    const i0 = Math.floor(idx)
    const i1 = Math.min(i0 + 1, controls.length - 1)
    const frac = idx - i0
    const px = controls[i0].x + (controls[i1].x - controls[i0].x) * frac
    const py = controls[i0].y + (controls[i1].y - controls[i0].y) * frac
    const v = patientToVoxel({ x: px, y: py, z: controls[0].z }, series)
    curvePoints.push({ x: Math.round(v.x), y: Math.round(v.y) })
  }
  let score = 0
  for (const pt of curvePoints) {
    if (pt.x >= 0 && pt.x < slice.width && pt.y >= 0 && pt.y < slice.height) {
      score += Math.max(0, pixels[pt.y * slice.width + pt.x])
    }
  }
  return score
}

/**
 * Template-match the U-shape to the axial slice by searching for the position
 * with maximum bone density along the arch curve. Returns patient-space offset {dx, dy}.
 */
function findBestArchOffset(
  slice: NativeSlice,
  controls: Point3D[],
  series: Series,
  defaultOffset?: { dx: number; dy: number; angle?: number; scale?: number } | null,
): { dx: number; dy: number; angle: number; scale: number } | null {
  const { origin, spacing } = geometry(series)
  // Start from default offset (user calibration) if available, else zero
  let bestDx = defaultOffset?.dx ?? 0
  let bestDy = defaultOffset?.dy ?? 0
  let bestAngle = defaultOffset?.angle ?? 0
  let bestScale = defaultOffset?.scale ?? 1
  let bestScore = 0
  // Get center of controls for rotation/scaling pivot
  let pivotCx = 0, pivotCy = 0
  for (const c of controls) { pivotCx += c.x; pivotCy += c.y }
  pivotCx /= controls.length; pivotCy /= controls.length

  // Score the default offset first
  if (defaultOffset) {
    const rad = bestAngle * Math.PI / 180
    const cosA = Math.cos(rad), sinA = Math.sin(rad)
    const shifted = controls.map(c => {
      const rx = (c.x - pivotCx) * cosA * bestScale - (c.y - pivotCy) * sinA * bestScale + pivotCx + bestDx
      const ry = (c.x - pivotCx) * sinA * bestScale + (c.y - pivotCy) * cosA * bestScale + pivotCy + bestDy
      return { ...c, x: rx, y: ry }
    })
    bestScore = scoreArchPosition(slice, shifted, series)
  }
  
  // Phase 1: coarse search ±80 @ step 8, ±25° rotation, ±50% scale
  for (let angle = -25; angle <= 25; angle += 5) {
    const rad = angle * Math.PI / 180
    const cosA = Math.cos(rad), sinA = Math.sin(rad)
    for (let scale = 0.50; scale <= 1.50; scale += 0.05) {
    for (let dy = -80; dy <= 80; dy += 8) {
      for (let dx = -80; dx <= 80; dx += 8) {
        const shifted = controls.map(c => {
          const rx = (c.x - pivotCx) * cosA * scale - (c.y - pivotCy) * sinA * scale + pivotCx + dx * spacing[0]
          const ry = (c.x - pivotCx) * sinA * scale + (c.y - pivotCy) * cosA * scale + pivotCy + dy * spacing[1]
          return { ...c, x: rx, y: ry }
        })
        const score = scoreArchPosition(slice, shifted, series)
        if (score > bestScore) { bestScore = score; bestDx = dx * spacing[0]; bestDy = dy * spacing[1]; bestAngle = angle; bestScale = scale }
      }
    }
    }
  }
  // Phase 2: refine ±8 step 2, ±8° rotation step 2°, ±8% scale step 2%
  for (let angle = bestAngle - 8; angle <= bestAngle + 8; angle += 2) {
    const rad = angle * Math.PI / 180
    const cosA = Math.cos(rad), sinA = Math.sin(rad)
    for (let scale = Math.max(0.48, bestScale - 0.08); scale <= Math.min(1.52, bestScale + 0.08); scale += 0.02) {
    for (let dy = -8; dy <= 8; dy += 2) {
      for (let dx = -8; dx <= 8; dx += 2) {
        const shifted = controls.map(c => {
          const rx = (c.x - pivotCx) * cosA * scale - (c.y - pivotCy) * sinA * scale + pivotCx + bestDx + dx * spacing[0]
          const ry = (c.x - pivotCx) * sinA * scale + (c.y - pivotCy) * cosA * scale + pivotCy + bestDy + dy * spacing[1]
          return { ...c, x: rx, y: ry }
        })
        const score = scoreArchPosition(slice, shifted, series)
        if (score > bestScore) { bestScore = score; bestDx = bestDx + dx * spacing[0]; bestDy = bestDy + dy * spacing[1]; bestAngle = angle; bestScale = scale }
      }
    }
    }
  }
  // Phase 3: fine step 1 (position only)
  for (let dy = -3; dy <= 3; dy += 1) {
    for (let dx = -3; dx <= 3; dx += 1) {
      const shifted = controls.map(c => ({ ...c, x: c.x + bestDx + dx * spacing[0], y: c.y + bestDy + dy * spacing[1] }))
      const score = scoreArchPosition(slice, shifted, series)
      if (score > bestScore) { bestScore = score; bestDx = bestDx + dx * spacing[0]; bestDy = bestDy + dy * spacing[1] }
    }
  }
  console.log('[DEBUG] findBestArchOffset final:', JSON.stringify({ dx: bestDx, dy: bestDy, angle: bestAngle, scale: bestScale, score: bestScore }))
  if (bestScore < 100) return null
  // Return full transform: pivot + scale + rotation + translation
  return { dx: bestDx, dy: bestDy, pivotX: pivotCx, pivotY: pivotCy, angle: bestAngle, scale: bestScale }
}

function geometry(series: Series) {
  return createVolumeGeometry({
    dimensions: [
      series?.metadata?.cols || 1,
      series?.metadata?.rows || 1,
      series?.sliceCount || series?.slices?.length || 1,
    ],
    pixelSpacing: series?.metadata?.pixelSpacing,
    sliceThickness: series?.metadata?.sliceThickness,
    origin: series?.metadata?.origin,
    direction: series?.metadata?.direction,
  })
}

function patientToVoxel(point: Point3D, series: Series): Point3D {
  return enginePatientToVoxel(point, geometry(series))
}

function voxelToPatient(point: Point3D, series: Series): Point3D {
  return engineVoxelToPatient(point, geometry(series))
}

function controlPointsFromCurve(curve: Point3D[]) {
  return Array.from({ length: CONTROL_POINT_COUNT }, (_, index) =>
    curve[Math.round(index * (curve.length - 1) / (CONTROL_POINT_COUNT - 1))]
  )
}

function catmullRom(points: Point3D[], count = CURVE_POINT_COUNT) {
  if (points.length < 2) return points
  return Array.from({ length: count }, (_, index) => {
    const scaled = index * (points.length - 1) / (count - 1)
    const segment = Math.min(points.length - 2, Math.floor(scaled))
    const t = scaled - segment
    const p0 = points[Math.max(0, segment - 1)]
    const p1 = points[segment]
    const p2 = points[segment + 1]
    const p3 = points[Math.min(points.length - 1, segment + 2)]
    const interpolate = (a: number, b: number, c: number, d: number) =>
      0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t)
    return { x: interpolate(p0.x, p1.x, p2.x, p3.x), y: interpolate(p0.y, p1.y, p2.y, p3.y), z: interpolate(p0.z, p1.z, p2.z, p3.z) }
  })
}

function interpolateCanal(points: CanalPoint[], segments = 10): CanalPoint[] {
  if (points.length < 2) return points
  const result: CanalPoint[] = [points[0]]
  for (let index = 0; index < points.length - 1; index++) {
    const p0 = points[Math.max(0, index - 1)]
    const p1 = points[index]
    const p2 = points[index + 1]
    const p3 = points[Math.min(points.length - 1, index + 2)]
    for (let step = 1; step <= segments; step++) {
      const t = step / (segments + 1)
      const mix = (a: number, b: number, c: number, d: number) =>
        0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t)
      result.push({
        position: {
          x: mix(p0.position.x, p1.position.x, p2.position.x, p3.position.x),
          y: mix(p0.position.y, p1.position.y, p2.position.y, p3.position.y),
          z: mix(p0.position.z, p1.position.z, p2.position.z, p3.position.z),
        },
        sliceIndex: Math.round(mix(p0.sliceIndex, p1.sliceIndex, p2.sliceIndex, p3.sliceIndex)),
        radius: mix(p0.radius, p1.radius, p2.radius, p3.radius),
      })
    }
    result.push(p2)
  }
  return result
}

function distance3d(a: Point3D, b: Point3D) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
}

function cprCoordDebugEnabled() {
  return import.meta.env.DEV && (window as any).__HHOYU_CPR_COORD_DEBUG__ === true
}

function sampleAxis(implant: Implant, count = 25) {
  if (!implant.entry || !implant.apex) return []
  return Array.from({ length: count }, (_, index) => {
    const ratio = index / (count - 1)
    return {
      x: implant.entry!.x + (implant.apex!.x - implant.entry!.x) * ratio,
      y: implant.entry!.y + (implant.apex!.y - implant.entry!.y) * ratio,
      z: implant.entry!.z + (implant.apex!.z - implant.entry!.z) * ratio,
    }
  })
}

function archPosition(curve: Point3D[], point: Point3D) {
  if (curve.length < 2) return 0
  const lengths = [0]
  for (let index = 1; index < curve.length; index++) lengths.push(lengths[index - 1] + distance3d(curve[index - 1], curve[index]))
  let nearestDistance = Number.POSITIVE_INFINITY
  let nearestLength = 0
  for (let index = 0; index < curve.length - 1; index++) {
    const start = curve[index]
    const end = curve[index + 1]
    const delta = { x: end.x - start.x, y: end.y - start.y, z: end.z - start.z }
    const lengthSquared = delta.x ** 2 + delta.y ** 2 + delta.z ** 2
    const t = lengthSquared
      ? Math.max(0, Math.min(1, ((point.x - start.x) * delta.x + (point.y - start.y) * delta.y + (point.z - start.z) * delta.z) / lengthSquared))
      : 0
    const projected = { x: start.x + delta.x * t, y: start.y + delta.y * t, z: start.z + delta.z * t }
    const distance = distance3d(point, projected)
    if (distance < nearestDistance) {
      nearestDistance = distance
      nearestLength = lengths[index] + Math.sqrt(lengthSquared) * t
    }
  }
  return lengths[lengths.length - 1] ? nearestLength / lengths[lengths.length - 1] : 0
}

function nearestCurveIndex(curve: Point3D[], point: Point3D) {
  if (!curve.length) return 0
  let nearestIndex = 0
  let nearestDistance = Number.POSITIVE_INFINITY
  curve.forEach((candidate, index) => {
    const distance = distance3d(candidate, point)
    if (distance < nearestDistance) {
      nearestDistance = distance
      nearestIndex = index
    }
  })
  return nearestIndex
}

function crossSectionBasis(
  curve: Point3D[],
  selectedIndex: number,
  series?: Series,
  origin?: Point3D | null,
  angleDeg = 0,
) {
  const frameOrigin = origin || curve[selectedIndex]
  if (!series || !frameOrigin) return null
  return createCrossSectionFrame(curve, selectedIndex, frameOrigin, geometry(series).direction, angleDeg)
}

function toInt16Volume(value: any): Int16Array {
  if (value instanceof Int16Array) return value
  const bytes = toBytes(value)
  const usableByteLength = bytes.byteLength - (bytes.byteLength % Int16Array.BYTES_PER_ELEMENT)
  if (usableByteLength <= 0) return new Int16Array()
  if (bytes.byteOffset % Int16Array.BYTES_PER_ELEMENT === 0) {
    return new Int16Array(bytes.buffer, bytes.byteOffset, usableByteLength / Int16Array.BYTES_PER_ELEMENT)
  }
  const aligned = new Uint8Array(usableByteLength)
  aligned.set(bytes.subarray(0, usableByteLength))
  return new Int16Array(aligned.buffer)
}

function nativeInfoNumber(info: any, camel: string, snake: string, fallback: unknown) {
  const value = Number(info?.[camel] ?? info?.[snake] ?? fallback)
  return Number.isFinite(value) ? value : 0
}

function cprSamplingPoint(
  curve: Point3D[],
  selectedIndex: number,
  sliceIndex: number,
  series: Series,
  sliceCount: number,
  surfaceOffsetMm: number,
  lineAngleDeg: number,
) {
  const point = curve[selectedIndex]
  if (!point) return null
  const previous = curve[Math.max(0, selectedIndex - 1)] || point
  const next = curve[Math.min(curve.length - 1, selectedIndex + 1)] || point
  const tangentX = next.x - previous.x
  const tangentY = next.y - previous.y
  const tangentLength = Math.max(1e-12, Math.hypot(tangentX, tangentY))
  const normalX = -tangentY / tangentLength
  const normalY = tangentX / tangentLength
  const angle = lineAngleDeg * Math.PI / 180
  const cosine = Math.cos(angle)
  const safeCosine = Math.abs(cosine) < 1e-4 ? Math.sign(cosine || 1) * 1e-4 : cosine
  const centerZ = Math.max(0, sliceCount - 1) * 0.5
  const sourceZ = centerZ + (sliceIndex - centerZ) / safeCosine
  const heightOffsetMm = (sourceZ - centerZ) * geometry(series).spacing[2]
  const normalOffsetMm = surfaceOffsetMm + heightOffsetMm * Math.sin(angle)
  const offsetPatient = {
    x: point.x + normalX * normalOffsetMm,
    y: point.y + normalY * normalOffsetMm,
    z: point.z,
  }
  const offsetVoxel = patientToVoxel(offsetPatient, series)
  return voxelToPatient({ ...offsetVoxel, z: sliceIndex }, series)
}

function cprCanvasY(point: Point3D, series: Series, sliceCount: number, height: number, lineAngleDeg: number) {
  const voxel = patientToVoxel(point, series)
  return cprCanvasYFromSliceIndex(voxel.z, series, sliceCount, height, lineAngleDeg)
}

function cprDisplayIndexFromSliceIndex(sliceIndex: number, series: Series, sliceCount: number) {
  const first = voxelToPatient({ x: 0, y: 0, z: 0 }, series)
  const last = voxelToPatient({ x: 0, y: 0, z: Math.max(0, sliceCount - 1) }, series)
  return last.z > first.z ? Math.max(0, sliceCount - 1) - sliceIndex : sliceIndex
}

function sliceIndexFromCprDisplayIndex(displayIndex: number, series: Series, sliceCount: number) {
  const first = voxelToPatient({ x: 0, y: 0, z: 0 }, series)
  const last = voxelToPatient({ x: 0, y: 0, z: Math.max(0, sliceCount - 1) }, series)
  return last.z > first.z ? Math.max(0, sliceCount - 1) - displayIndex : displayIndex
}

function cprCanvasYFromSliceIndex(sliceIndex: number, series: Series, sliceCount: number, height: number, lineAngleDeg = 0) {
  const angle = lineAngleDeg * Math.PI / 180
  const cosine = Math.cos(angle)
  const safeCosine = Math.abs(cosine) < 1e-4 ? Math.sign(cosine || 1) * 1e-4 : cosine
  const centerZ = Math.max(0, sliceCount - 1) * 0.5
  const sourceZ = centerZ + (sliceIndex - centerZ) / safeCosine
  const displayZ = cprDisplayIndexFromSliceIndex(sourceZ, series, sliceCount)
  return displayZ * (height - 1) / Math.max(1, sliceCount - 1)
}

function patientFromCprCanvasPoint(
  canvasPoint: { x: number; y: number },
  canvas: HTMLCanvasElement,
  curve: Point3D[],
  series: Series,
  sliceCount: number,
  surfaceOffsetMm: number,
  lineAngleDeg: number,
) {
  if (!curve.length || !sliceCount) return null
  const index = canvasXToCurveIndex(curve, canvasPoint.x, canvas.width)
  const displayZ = canvasPoint.y * Math.max(0, sliceCount - 1) / Math.max(1, canvas.height - 1)
  const sourceZ = sliceIndexFromCprDisplayIndex(displayZ, series, sliceCount)
  const angle = lineAngleDeg * Math.PI / 180
  const centerZ = Math.max(0, sliceCount - 1) * 0.5
  const voxelZ = centerZ + (sourceZ - centerZ) * Math.cos(angle)
  const point = cprSamplingPoint(
    curve,
    index,
    voxelZ,
    series,
    sliceCount,
    surfaceOffsetMm,
    lineAngleDeg,
  )
  if (!point) return null
  return {
    point,
    curveIndex: index,
    sliceIndex: Math.max(0, Math.min(sliceCount - 1, Math.round(voxelZ))),
  }
}

function canvasPoint(event: React.PointerEvent<HTMLCanvasElement>) {
  const canvas = event.currentTarget
  const point = screenToImagePoint(canvas, event.clientX, event.clientY)
  const projected = imageToScreenPoint(point, canvas)
  if (import.meta.env.DEV && Math.hypot(projected.x - event.clientX, projected.y - event.clientY) > 2) {
    console.warn('Panoramic canvas coordinate round-trip exceeded 2 px')
  }
  return point
}

function drawCanalTube(
  ctx: CanvasRenderingContext2D,
  points: Array<{ x: number; y: number }>,
  diameterPx: number,
) {
  if (!points.length) return
  const trace = () => {
    ctx.beginPath()
    points.forEach((point, index) => {
      if (index === 0) ctx.moveTo(point.x, point.y)
      else ctx.lineTo(point.x, point.y)
    })
  }
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  trace()
  ctx.strokeStyle = 'rgba(105, 0, 0, 0.82)'
  ctx.lineWidth = Math.max(3, Math.min(12, diameterPx + 2))
  ctx.stroke()
  trace()
  ctx.strokeStyle = 'rgba(235, 25, 20, 0.96)'
  ctx.lineWidth = Math.max(2, Math.min(10, diameterPx))
  ctx.stroke()
  trace()
  ctx.strokeStyle = 'rgba(255, 175, 165, 0.9)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.restore()
}

function wheelDelta(event: React.WheelEvent<HTMLCanvasElement>) {
  if (event.deltaY === 0) return 0
  return (event.deltaY > 0 ? 1 : -1) * (event.shiftKey ? CPR_OFFSET_FAST_MULTIPLIER : 1)
}

function normalizeAngle360(degrees: number) {
  const next = degrees % 360
  return next < 0 ? next + 360 : next
}

function crossLineAngleFromCanvasPoint(point: { x: number; y: number }, canvas: HTMLCanvasElement) {
  const dx = point.x - canvas.width / 2
  const dy = point.y - canvas.height / 2
  return normalizeAngle360(Math.atan2(dx, -dy) * 180 / Math.PI)
}

function distanceToCrosshairLine(point: { x: number; y: number }, canvas: HTMLCanvasElement, angleDeg: number) {
  const angle = angleDeg * Math.PI / 180
  const center = { x: canvas.width / 2, y: canvas.height / 2 }
  const vertical = { x: Math.sin(angle), y: -Math.cos(angle) }
  const horizontal = { x: Math.cos(angle), y: Math.sin(angle) }
  const dx = point.x - center.x
  const dy = point.y - center.y
  const distanceToVertical = Math.abs(dx * vertical.y - dy * vertical.x)
  const distanceToHorizontal = Math.abs(dx * horizontal.y - dy * horizontal.x)
  return Math.min(distanceToVertical, distanceToHorizontal)
}

function PanoramicMiniVolumeViewer({
  series,
  onError,
  canals,
  onVolumeGeometry,
}: Props & { canals: Canals; onVolumeGeometry?: (geo: VolumeGeometry) => void }) {
  const uid = useId().replace(/:/g, '')
  const elementRef = useRef<HTMLDivElement | null>(null)
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [jawViewPreset, setJawViewPreset] = useState<JawViewPreset>('front')
  const viewportRef = useRef<any>(null)
  const canalActorsRef = useRef<Record<'left' | 'right', NerveCanalTube | null>>({
    left: null,
    right: null,
  })
const imageIds = useMemo(() => createWadoImageIds(series?.slices) ?? [], [series?.slices])
  const nativeVolumeHandleId = series?.nativeRenderHandleId || series?.nativeHandleId || ''

  useEffect(() => {
    const element = elementRef.current
    const canUseNativeVolume = Boolean(nativeVolumeHandleId && window.electronAPI?.imaging?.getVolumeRawBuffer)
    console.log('[PanoramicMini3D] source check', {
      element: Boolean(element),
      width: element?.clientWidth || 0,
      height: element?.clientHeight || 0,
      nativeVolumeHandleId,
      canUseNativeVolume,
      imageIds: imageIds.length,
    })
    if (!element || (!canUseNativeVolume && imageIds.length < 2)) {
      setReady(false)
      setError(element ? '当前病例没有可用于小 3D 的 native 体数据或 DICOM 图像地址' : '')
      return
    }

    let disposed = false
    let resizeObserver: ResizeObserver | null = null
    let renderingEngine: any = null
    let toolGroup: any = null
    let coreRuntime: typeof import('@cornerstonejs/core') | null = null
    let volumeLease: CornerstoneVolumeLease | null = null
    let localVolumeCreated = false
    let localVolumeImageIds: string[] = []
    let localVolumeReleased = false
    let captureImageLoadFailure: ((event: Event) => void) | null = null
    const renderingEngineId = `panoramic-mini-3d-rendering-${uid}`
    const viewportId = `panoramic-mini-3d-${uid}`
    const toolGroupId = `panoramic-mini-3d-tools-${uid}`
    const volumeId = canUseNativeVolume
      ? `hhoyuNativeVolume:panoramic-${nativeVolumeHandleId}`
      : createSeriesVolumeId(series?.id, imageIds, '-pano')
    const releaseLocalVolume = () => {
      if (!localVolumeCreated || localVolumeReleased || !coreRuntime) return
      localVolumeReleased = true
      const cachedVolume = coreRuntime.cache.getVolume(volumeId)
      const derivedImageIds = localVolumeImageIds.length
        ? localVolumeImageIds
        : [...(cachedVolume?.imageIds || [])]
      try { coreRuntime.cache.removeVolumeLoadObject(volumeId) } catch {}
      derivedImageIds.forEach(imageId => {
        if (!coreRuntime?.cache.getImageLoadObject(imageId)) return
        try { coreRuntime.cache.removeImageLoadObject(imageId, { force: true }) } catch {}
      })
      localVolumeCreated = false
      localVolumeImageIds = []
    }
    let lastProgress = -1
    let firstImageLoadFailure = ''

    setLoading(true)
    setReady(false)
    setProgress(0)
    setError('')

    getCornerstoneRuntime().then(async runtime => {
      const { core, tools } = runtime
      if (disposed) return
      coreRuntime = core
      if (!canUseNativeVolume) {
        const volumeImageIds = new Set(imageIds)
        captureImageLoadFailure = (event: Event) => {
          const detail = (event as CustomEvent).detail
          if (firstImageLoadFailure || !volumeImageIds.has(detail?.imageId)) return
          const reason = detail?.error?.error || detail?.error
          firstImageLoadFailure = reason?.message || reason?.statusText || String(reason || '未知客户端加载错误')
        }
        core.eventTarget.addEventListener(core.Enums.Events.IMAGE_LOAD_FAILED, captureImageLoadFailure)
      }
      renderingEngine = new core.RenderingEngine(renderingEngineId)
      renderingEngine.enableElement({
        viewportId,
        type: core.Enums.ViewportType.VOLUME_3D,
        element,
        defaultOptions: { background: [0, 0, 0] },
      })

      toolGroup = tools.ToolGroupManager.createToolGroup(toolGroupId)
      if (!toolGroup) throw new Error('无法创建全景页小 3D 工具组')
      ;[tools.TrackballRotateTool, tools.PanTool, tools.ZoomTool].forEach(toolClass => {
        toolGroup.addTool(toolClass.toolName)
      })
      toolGroup.addViewport(viewportId, renderingEngineId)
      toolGroup.setToolActive(tools.TrackballRotateTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Primary }],
      })
      toolGroup.setToolActive(tools.PanTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Auxiliary }],
      })
      toolGroup.setToolActive(tools.ZoomTool.toolName, {
        bindings: [{ mouseButton: tools.Enums.MouseBindings.Wheel }],
      })

      let volume: any
      if (canUseNativeVolume) {
        console.log('[PanoramicMini3D] loading native volume', { nativeVolumeHandleId })
        const api = window.electronAPI!.imaging!
        const fallbackInfo = nativeVolumeHandleId === series?.nativeRenderHandleId
          ? series?.nativeRenderMetadata
          : null
        const info = api.getVolumeInfo
          ? (await api.getVolumeInfo(nativeVolumeHandleId).catch(() => null)) ?? fallbackInfo
          : fallbackInfo
        if (disposed) return
        const raw = await api.getVolumeRawBuffer(nativeVolumeHandleId)
        if (disposed) return
        if (raw?.__fallback || raw?.error) throw new Error(raw?.error || 'native 体数据读取失败')
        const scalarData = toInt16Volume(raw)
        const dimensions: [number, number, number] = [
          Math.max(1, Math.round(nativeInfoNumber(info, 'dimX', 'dim_x', series?.metadata?.cols))),
          Math.max(1, Math.round(nativeInfoNumber(info, 'dimY', 'dim_y', series?.metadata?.rows))),
          Math.max(1, Math.round(nativeInfoNumber(info, 'dimZ', 'dim_z', series?.metadata?.sliceCount || series?.slices?.length))),
        ]
        const expectedVoxels = dimensions[0] * dimensions[1] * dimensions[2]
        if (!scalarData.length || scalarData.length !== expectedVoxels) {
          throw new Error(`native 小 3D 体数据尺寸不匹配：${dimensions.join('x')} / ${scalarData.length}`)
        }
        const spacing: [number, number, number] = [
          nativeInfoNumber(info, 'spacingX', 'spacing_x', series?.metadata?.pixelSpacing?.[0]) || 1,
          nativeInfoNumber(info, 'spacingY', 'spacing_y', series?.metadata?.pixelSpacing?.[1]) || 1,
          nativeInfoNumber(info, 'spacingZ', 'spacing_z', series?.metadata?.sliceThickness) || 1,
        ]
        const origin: [number, number, number] = [
          nativeInfoNumber(info, 'originX', 'origin_x', series?.metadata?.origin?.[0]),
          nativeInfoNumber(info, 'originY', 'origin_y', series?.metadata?.origin?.[1]),
          nativeInfoNumber(info, 'originZ', 'origin_z', series?.metadata?.origin?.[2]),
        ]
        const direction = (Array.isArray(info?.direction) && info.direction.length === 9
          ? info.direction
          : series?.metadata?.direction?.length === 9
            ? series.metadata.direction
            : [1, 0, 0, 0, 1, 0, 0, 0, 1]) as any
        // createLocalVolume caches one derived image per slice. An older interrupted
        // mount may have left those images behind after its volume was removed.
        if (!core.cache.getVolume(volumeId)) {
          for (let index = 0; index < dimensions[2]; index++) {
            const derivedImageId = `${volumeId}_slice_${index}`
            if (!core.cache.getImageLoadObject(derivedImageId)) continue
            try { core.cache.removeImageLoadObject(derivedImageId, { force: true }) } catch {}
          }
        }
        volume = core.volumeLoader.createLocalVolume(volumeId, {
          metadata: { Modality: 'CT' } as any,
          dimensions,
          spacing,
          origin,
          direction,
          scalarData,
        })
        localVolumeCreated = true
        localVolumeImageIds = [...(volume.imageIds || [])]
        if (disposed) {
          releaseLocalVolume()
          return
        }
        setProgress(100)
      } else {
        volumeLease = await acquireCornerstoneVolume({ volumeId, imageIds, runtime })
        if (disposed) {
          volumeLease.release()
          volumeLease = null
          return
        }
        volume = volumeLease.volume
      }
      if (disposed) return
      await core.setVolumesForViewports(renderingEngine, [{ volumeId }], [viewportId])
      const viewport = renderingEngine.getViewport(viewportId)
      viewportRef.current = viewport
      viewport.setProperties({ preset: 'CT-Bone' })
      applyCbctRenderingStyle(viewport, 'clinical', 'fine')
      renderingEngine.resize(true, true)
      resetCbctCameraToFront(viewport)
      viewport.render()

      resizeObserver = new ResizeObserver(() => renderingEngine?.resize(true, true))
      resizeObserver.observe(element)
      if (canUseNativeVolume) {
        setReady(true)
        setLoading(false)
        console.log('[PanoramicMini3D] ready', {
          volumeId,
          dimensions: volume.dimensions,
          spacing: volume.spacing,
          viewportWidth: element.clientWidth,
          viewportHeight: element.clientHeight,
        })
        if (onVolumeGeometry) {
          onVolumeGeometry({
            dimensions: [...volume.dimensions] as any,
            spacing: [...volume.spacing] as any,
            origin: [...volume.origin] as any,
            direction: [...volume.direction] as any,
          })
        }
        return
      }
      volume.load((loadStatus: any) => {
        if (disposed) return
        const processed = Number(loadStatus?.framesProcessed) || 0
        const loaded = Number(loadStatus?.framesLoaded) || 0
        const total = Number(loadStatus?.totalNumFrames) || imageIds.length
        const percentage = total ? Math.min(100, Math.round((processed / total) * 100)) : 0
        if (percentage !== lastProgress && (percentage === 100 || percentage >= lastProgress + 10)) {
          lastProgress = percentage
          setProgress(percentage)
          viewport.render()
        }
        if (processed >= total) {
          viewport.render()
          if (loaded < total) {
            const message = firstImageLoadFailure || `小 3D 预览载入不完整：成功 ${loaded}/${total}`
            setError(message)
            setReady(false)
            setLoading(false)
            return
          }
          setReady(true)
          setLoading(false)
          // Share Cornerstone3D volume geometry with parent for CPR coordinate transforms
          if (onVolumeGeometry && volume?.dimensions) {
            onVolumeGeometry({
              dimensions: [volume.dimensions[0], volume.dimensions[1], volume.dimensions[2]],
              spacing: [volume.spacing?.[0] ?? 1, volume.spacing?.[1] ?? 1, volume.spacing?.[2] ?? 1],
              origin: [volume.origin?.[0] ?? 0, volume.origin?.[1] ?? 0, volume.origin?.[2] ?? 0],
              direction: volume.direction?.length === 9 ? volume.direction as any : [1,0,0,0,1,0,0,0,1],
            })
          }
        }
      })
    }).catch(reason => {
      if (disposed) return
      const message = reason?.message || '小 3D 预览初始化失败'
      console.error('[PanoramicMini3D] initialization failed', reason)
      setError(message)
      setLoading(false)
      onError(message)
    })

    return () => {
      disposed = true
      const viewport = viewportRef.current
      if (viewport) {
        viewport.removeActors?.(['panoramic-nerve-left', 'panoramic-nerve-right'])
      }
      ;(['left', 'right'] as const).forEach(side => {
        deleteNerveCanalTube(canalActorsRef.current[side])
        canalActorsRef.current[side] = null
      })
      viewportRef.current = null
      resizeObserver?.disconnect()
      if (captureImageLoadFailure && coreRuntime) {
        coreRuntime.eventTarget.removeEventListener(coreRuntime.Enums.Events.IMAGE_LOAD_FAILED, captureImageLoadFailure)
      }
      if (toolGroup) {
        import('@cornerstonejs/tools').then(tools => tools.ToolGroupManager.destroyToolGroup(toolGroupId)).catch(() => {})
      }
      renderingEngine?.destroy()
      volumeLease?.release()
      releaseLocalVolume()
    }
  }, [imageIds, nativeVolumeHandleId, onError, onVolumeGeometry, series, uid])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    ;(['left', 'right'] as const).forEach(side => {
      const uid = `panoramic-nerve-${side}`
      viewport.removeActors?.([uid])
      deleteNerveCanalTube(canalActorsRef.current[side])
      const canal = canals[side]
      const tube = createNerveCanalTube({
        side,
        points: canal.points.map(point => point.position),
        radius: canal.radius,
        visible: canal.visible,
      })
      canalActorsRef.current[side] = tube
      if (tube) viewport.addActor?.({ uid, actor: tube.actor })
    })
    viewport.render()
  }, [canals, ready])

  const applyJawViewPreset = useCallback((preset: JawViewPreset) => {
    const viewport = viewportRef.current
    if (!viewport) return
    viewport.setCamera(CORNERSTONE_JAW_CAMERAS[preset])
    viewport.resetCamera()
    viewport.render()
    setJawViewPreset(preset)
  }, [])

  return (
    <div className="relative h-full min-h-0 bg-black">
      <div ref={elementRef} className="absolute inset-0" />
      <div className="pointer-events-none absolute left-2 top-2 z-10 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-amber-200">
        Cornerstone 3D 预览 · 旋转查看
      </div>
      {loading && (
        <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-10 rounded border border-amber-900/60 bg-black/75 px-2 py-1.5 text-[10px] text-amber-200">
          3D 载入 {progress}%
        </div>
      )}
      {ready && (
        <div className="absolute bottom-2 left-1/2 z-10 flex max-w-[calc(100%-0.75rem)] -translate-x-1/2 items-center gap-1 overflow-x-auto rounded-xl border border-white/10 bg-black/70 px-1.5 py-1 backdrop-blur">
          {JAW_VIEW_BUTTONS.map(([preset, side, back, label]) => (
            <button
              key={preset}
              type="button"
              title={label}
              aria-label={label}
              onClick={() => applyJawViewPreset(preset)}
              className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg transition hover:scale-105"
              style={{
                opacity: jawViewPreset === preset ? 1 : 0.52,
                background: jawViewPreset === preset ? 'rgba(139,92,246,0.28)' : 'rgba(255,255,255,0.07)',
                border: jawViewPreset === preset ? '1px solid #8B5CF6' : '1px solid transparent',
              }}
            >
              <svg width="18" height="18" viewBox="0 0 48 48" fill="none"
                stroke={jawViewPreset === preset ? '#c4b5fd' : '#9ca3af'}
                strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d={side} />
                {back && <path d={back} opacity="0.45" />}
              </svg>
            </button>
          ))}
        </div>
      )}
      {error && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/75 px-5 text-center text-[11px] leading-relaxed text-gray-400">
          小 3D 预览不可用：{error}
        </div>
      )}
    </div>
  )
}

export default function PanoramicViewer({ series, onStatusChange, onError }: Props) {
  // Expose for debug
  ;(window as any).__panoramicSeries = series
  const axialCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const cprCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const cprOverlayCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const crossCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const crossOverlayCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const crossPreviewCanvasRefs = useRef<Array<HTMLCanvasElement | null>>([])
  const draggingRef = useRef<number | null>(null)
  const axialLocatorDraggingRef = useRef(false)
  const axialRotateRef = useRef(false)
  const cprLocatorDraggingRef = useRef<CprDragMode>(null)
  const angleDragStartRef = useRef({ startAngle: 0, startX: 0 })
  const rotatedLineEndpointsRef = useRef({ topX: 0, topY: 0, botX: 0, botY: 0 })
  const crossDragRef = useRef<CrossDragState>(null)
  const requestRef = useRef({ cpr: 0, cross: 0, crossPreview: 0 })
  const rgbaCacheRef = useRef(new Map<string, RgbaCacheEntry>())
  const rgbaCacheMetricsRef = useRef({ hits: 0, misses: 0 })
  const canvasMetricsRef = useRef({ cprBase: 0, cprOverlay: 0, crossBase: 0, crossOverlay: 0 })
  const cprOverlayFrameRef = useRef(0)
  const crossOverlayFrameRef = useRef(0)
  const batchMetricsRef = useRef({ discarded: 0, merged: 0, requests: 0 })
  const initialControlsRef = useRef<Point3D[]>([])
  const controlHistoryRef = useRef<Point3D[][]>([])
  const canalHistoryRef = useRef<Canals[]>([])
  const pendingCenteringRef = useRef(false)
  const controlsRef = useRef<Point3D[]>([])
  const volumeGeometryRef = useRef<VolumeGeometry | null>(null)
  const [loading, setLoading] = useState(true)
  const [projectionMode, setProjectionMode] = useState<'mip' | 'average'>('mip')
  const [slabWidth, setSlabWidth] = useState(8)
  const [surfaceOffsetMm, setSurfaceOffsetMm] = useState(0)
  const [axialIndex, setAxialIndex] = useState(0)
  const [controls, setControls] = useState<Point3D[]>([])
  // Keep ref in sync for async access (arch template matching)
  useEffect(() => { controlsRef.current = controls; (window as any).__panoramicControls = controls }, [controls])
  const [axialSlice, setAxialSlice] = useState<NativeSlice | null>(null)
  const [crossSlice, setCrossSlice] = useState<NativeSlice | null>(null)
  const [crossPreviewSlices, setCrossPreviewSlices] = useState<Array<NativeSlice | null>>([null, null])
  const [cprData, setCprData] = useState<Uint8ClampedArray | null>(null)
  const [cprDims, setCprDims] = useState({ width: 0, height: 0 })
  const [selectedIndex, setSelectedIndex] = useState(Math.floor(CURVE_POINT_COUNT / 2))
  const [localInspectMode, setLocalInspectMode] = useState(false)
  const [selectionStart, setSelectionStart] = useState<number | null>(null)
  const [selectionEnd, setSelectionEnd] = useState<number | null>(null)
  const [info, setInfo] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveInfo, setSaveInfo] = useState('')
  const [crossSectionSizeMm, setCrossSectionSizeMm] = useState(80)
  const [crossSectionOutputPx, setCrossSectionOutputPx] = useState(320)
  const [crossSectionWindowCenter, setCrossSectionWindowCenter] = useState(400)
  const [crossSectionWindowWidth, setCrossSectionWindowWidth] = useState(2000)
  const [crossSectionLineAngleDeg, setCrossSectionLineAngleDeg] = useState(0)
  const [proposalInfo, setProposalInfo] = useState('')
  const [canals, setCanals] = useState<Canals>(EMPTY_CANALS)
  const canalsRef = useRef<Canals>(EMPTY_CANALS)
  const canalRevisionRef = useRef(Date.now())
  const canalCaseIdentity = useMemo(() => series?.id
    ? createNerveCanalCaseIdentity(
      series.id,
      geometry(series),
      series.metadata?.frameOfReferenceUid,
    )
    : null, [series])
  const [activeCanalSide, setActiveCanalSide] = useState<'left' | 'right'>('left')
  const [nervePointMode, setNervePointMode] = useState(false)
  const [nervePointFocus, setNervePointFocus] = useState<NervePointFocus>(null)
  const [canalDirty, setCanalDirty] = useState(false)
  const [canalSaving, setCanalSaving] = useState(false)
  const [canalSaveInfo, setCanalSaveInfo] = useState('')
  const [implants, setImplants] = useState<Implant[]>([])
  const [activeImplantId, setActiveImplantId] = useState('')
  const [implantPointMode, setImplantPointMode] = useState<'entry' | 'apex' | null>(null)
  const [implantDirty, setImplantDirty] = useState(false)
  const [implantSaving, setImplantSaving] = useState(false)
  const [implantSaveInfo, setImplantSaveInfo] = useState('')
  const [implantClearances, setImplantClearances] = useState<Record<string, ImplantClearance>>({})
  const [axialCursor, setAxialCursor] = useState<'default' | 'grab' | 'grabbing'>('default')
  const [cprCursor, setCprCursor] = useState<'default' | 'grab' | 'grabbing'>('default')
  const [crossCursor, setCrossCursor] = useState<'default' | 'grab' | 'grabbing'>('default')

  const slices = series?.slices || []
  const sliceCount = slices.length || series?.metadata?.sliceCount || 0
  const maxAxialIndex = Math.max(0, sliceCount - 1)
  const curve = useMemo(() => catmullRom(controls), [controls])
  const canalCurves = useMemo(() => ({
    left: interpolateCanal(canals.left.points),
    right: interpolateCanal(canals.right.points),
  }), [canals])
  const selectedPoint = curve[selectedIndex] || null
  const selectedCrossPoint = useMemo(() => cprSamplingPoint(
    curve,
    selectedIndex,
    axialIndex,
    series,
    sliceCount,
    surfaceOffsetMm,
    crossSectionLineAngleDeg,
  ), [axialIndex, crossSectionLineAngleDeg, curve, selectedIndex, series, sliceCount, surfaceOffsetMm])
  const activeImplant = implants.find(implant => implant.id === activeImplantId) || null
  const activeCanal = canals[activeCanalSide]
  const pointPlacementMode = nervePointMode || !!implantPointMode
  const slabMm = slabWidth * Math.min(...geometry(series).spacing.slice(0, 2))

  useEffect(() => {
    rgbaCacheRef.current.clear()
    rgbaCacheMetricsRef.current = { hits: 0, misses: 0 }
    return () => {
      if (cprOverlayFrameRef.current) window.cancelAnimationFrame(cprOverlayFrameRef.current)
      if (crossOverlayFrameRef.current) window.cancelAnimationFrame(crossOverlayFrameRef.current)
    }
  }, [series?.id, series?.nativeHandleId])

  useEffect(() => () => {
    if (!import.meta.env.DEV) return
    const total = rgbaCacheMetricsRef.current.hits + rgbaCacheMetricsRef.current.misses
    console.log('[HHOYU Imaging Perf] panoramic canvas summary', {
      cache: {
        ...rgbaCacheMetricsRef.current,
        hitRate: total ? Math.round((rgbaCacheMetricsRef.current.hits / total) * 100) : 0,
      },
      canvas: canvasMetricsRef.current,
      batch: batchMetricsRef.current,
    })
  }, [])

  useEffect(() => {
    if (!pointPlacementMode) return
    axialLocatorDraggingRef.current = false
    cprLocatorDraggingRef.current = null
    crossDragRef.current = null
    setAxialCursor('default')
    setCprCursor('default')
    setCrossCursor('default')
  }, [pointPlacementMode])

  useEffect(() => {
    canalsRef.current = canals
    if (!series?.id) return
    canalRevisionRef.current = Math.max(Date.now(), canalRevisionRef.current + 1)
    window.dispatchEvent(new CustomEvent('hhoyu:nerve-canal-updated', {
      detail: {
        seriesUid: series.id,
        canals: copyCanals(canals),
        revision: canalRevisionRef.current,
        identity: canalCaseIdentity,
      },
    }))
  }, [canalCaseIdentity, canals, series?.id])

  // Respond to canal-state requests from late-mounting 3D viewers. A viewer
  // that mounts after the initial canal-update event was dispatched can
  // request the current state and receive it immediately.
  useEffect(() => {
    const onRequestState = (event: Event) => {
      const detail = (event as CustomEvent).detail
      if (detail?.seriesUid !== series?.id) return
      window.dispatchEvent(new CustomEvent('hhoyu:nerve-canal-updated', {
        detail: {
          seriesUid: series.id,
          canals: copyCanals(canalsRef.current),
          revision: canalRevisionRef.current,
          identity: canalCaseIdentity,
        },
      }))
    }
    window.addEventListener('hhoyu:request-canal-state', onRequestState)
    return () => window.removeEventListener('hhoyu:request-canal-state', onRequestState)
  }, [canalCaseIdentity, series?.id])

  useEffect(() => {
    if (!series?.id || !selectedCrossPoint) return
    window.dispatchEvent(new CustomEvent('hhoyu:cpr-coordinate-marker', {
      detail: {
        seriesUid: series.id,
        point: selectedCrossPoint,
        visible: cprCoordDebugEnabled(),
      },
    }))
  }, [selectedCrossPoint, series?.id])

  useEffect(() => {
    if (!cprCoordDebugEnabled() || !selectedCrossPoint || !curve.length) return
    const canvas = cprOverlayCanvasRef.current
    const basis = crossSectionBasis(curve, selectedIndex, series, selectedCrossPoint, crossSectionLineAngleDeg)
    const planeOrigin = crossSlice?.position || selectedCrossPoint
    const originErrorMm = distance3d(selectedCrossPoint, planeOrigin)
    const detail = {
      selectedIndex,
      cprCanvasX: canvas ? curveIndexToCanvasX(curve, selectedIndex, canvas.width) : null,
      cprImageX: cprDims.width ? curveIndexToCanvasX(curve, selectedIndex, cprDims.width) : null,
      curvePointPatient: selectedPoint,
      planeOriginPatient: planeOrigin,
      selectedCrossPointPatient: selectedCrossPoint,
      planeBasis: basis,
      voxel: patientToVoxel(selectedCrossPoint, series),
      originErrorMm,
    }
    if (originErrorMm > 0.5) {
      console.warn('[HHOYU CPR Coord] plane origin mismatch', detail)
    } else {
      console.log('[HHOYU CPR Coord] selected coordinate', detail)
    }
  }, [cprDims.width, crossSectionLineAngleDeg, crossSlice, curve, selectedCrossPoint, selectedIndex, selectedPoint, series])

  useEffect(() => {
    let disposed = false
    const load = () => loadNerveCanalCaseState(window.electronAPI?.fs, series?.id, canalCaseIdentity)
      .then(saved => {
        if (disposed) return
        canalRevisionRef.current = Math.max(canalRevisionRef.current, Number(saved?.revision) || 0)
        setCanals(saved?.canals || EMPTY_CANALS)
        setActiveCanalSide(saved?.activeSide || 'left')
        setCanalSaveInfo(saved?.requiresCoordinateReview
          ? '旧版神经管坐标需重新核对，已暂时隐藏'
          : saved
            ? '已恢复本机保存的神经管方案'
            : '')
        setCanalDirty(false)
        canalHistoryRef.current = []
      })
      .catch(() => {
        if (!disposed) {
          setCanals(EMPTY_CANALS)
          setCanalSaveInfo('')
          setCanalDirty(false)
          canalHistoryRef.current = []
        }
      })
    load()
    const onSaved = (event: Event) => {
      if ((event as CustomEvent).detail?.seriesUid === series?.id) load()
    }
    window.addEventListener('hhoyu:nerve-canal-case-saved', onSaved)
    return () => {
      disposed = true
      window.removeEventListener('hhoyu:nerve-canal-case-saved', onSaved)
    }
  }, [canalCaseIdentity, series?.id])

  useEffect(() => {
    const api = window.electronAPI?.imaging
    if (!api?.interpolateCanal) return
    let disposed = false
    Promise.all((['left', 'right'] as const).map(async side => {
      const canal = canals[side]
      const spline = canal.points.length < 2 ? null : await api.interpolateCanal(canal.points, side)
      const centerline = spline?.interpolatedPoints || canal.points.map(point => point.position)
      await api.vtkSetCanalPoints?.(
        side === 'left' ? 0 : 1,
        centerline.flatMap((point: Point3D) => [point.x, point.y, point.z]),
        canal.radius,
        canal.visible,
      )
      return centerline.length
    })).then(() => {
      if (!disposed && canals.left.points.length + canals.right.points.length > 0) {
        setCanalSaveInfo('神经管中心线已同步到 3D')
      }
    }).catch(() => {})
    return () => { disposed = true }
  }, [canals])

  useEffect(() => {
    let disposed = false
    loadImplantPlanCaseState(window.electronAPI?.fs, series?.id).then(saved => {
      if (disposed || !saved) return
      setImplants(saved.implants)
      setActiveImplantId(saved.activeImplantId)
      setImplantSaveInfo('已恢复本机保存的植体规划')
      setImplantDirty(false)
    }).catch(() => {})
    return () => { disposed = true }
  }, [series?.id])

  useEffect(() => {
    const api = window.electronAPI?.imaging
    if (!api?.distanceToCanal) return
    let disposed = false
    // Perf: previously each axis point on each implant awaited distanceToCanal
    // sequentially (N implants × M axis points × 2 sides round-trips, one at a
    // time). With several implants this serialized a large number of IPC
    // round-trips end-to-end. Firing them concurrently keeps the exact same
    // per-point computation and the same "closest point wins" comparison —
    // only the scheduling changes — so total wall time drops from
    // sum(latency) to roughly max(latency) bounded by the IPC queue.
    // Each task also catches its own rejection now: previously a single failed
    // point would reject the whole Promise.all and silently skip updating
    // clearances for *every* implant, not just the affected one.
    Promise.all(implants.map(async implant => {
      const axis = sampleAxis(implant)
      if (!axis.length) return [implant.id, null] as const
      const tasks: Array<Promise<{ side: 'left' | 'right'; distance: number } | null>> = []
      for (const side of ['left', 'right'] as const) {
        const canal = canals[side]
        if (!canal.points.length) continue
        const interpolatedPoints = canalCurves[side].map(point => point.position)
        for (const point of axis) {
          tasks.push(
            api.distanceToCanal(point, { side, points: canal.points, interpolatedPoints }, 2)
              .then(result => ({
                side,
                distance: Math.max(0, Number(result?.distance || 0) - implant.diameter / 2),
              }))
              .catch(() => null)
          )
        }
      }
      const results = await Promise.all(tasks)
      let best: ImplantClearance = null
      for (const result of results) {
        if (!result) continue
        if (!best || result.distance < best.distance) {
          best = { distance: result.distance, side: result.side, warning: result.distance < 2 }
        }
      }
      return [implant.id, best] as const
    })).then(entries => { if (!disposed) setImplantClearances(Object.fromEntries(entries)) }).catch(() => {})
    return () => { disposed = true }
  }, [canalCurves, canals, implants])

  useEffect(() => {
    const values = implants.filter(implant => implant.entry && implant.apex).flatMap(implant => [
      implant.entry!.x, implant.entry!.y, implant.entry!.z,
      implant.apex!.x, implant.apex!.y, implant.apex!.z,
      implant.diameter, implant.visible ? 1 : 0,
    ])
    window.electronAPI?.imaging?.vtkSetImplants?.(values).catch(() => {})
  }, [implants])

  useEffect(() => {
    const api = window.electronAPI?.imaging
    if (!api || !series?.nativeHandleId) return
    let disposed = false
    setLoading(true)
    onStatusChange('正在初始化牙弓编辑器...')
    api.panoramicDetectArch(series.nativeHandleId).then(async arch => {
      if (arch?.error || !arch?.points?.length) throw new Error(arch?.error || '无法初始化牙弓曲线')
      const nextControls = controlPointsFromCurve(arch.points)
      const saved = await loadCprCaseState(window.electronAPI?.fs, series.id).catch(() => null)
      const restoredControls = saved?.controls?.length === CONTROL_POINT_COUNT ? saved.controls : nextControls
      const middle = restoredControls[Math.floor(restoredControls.length / 2)]
      const voxel = patientToVoxel(middle, series)
      // Use median Z of all arch points for better centering
      const sortedZ = [...restoredControls].map(p => patientToVoxel(p, series).z).sort((a, b) => a - b)
      const medianZ = sortedZ[Math.floor(sortedZ.length / 2)]
      if (disposed) return
      initialControlsRef.current = nextControls.map(point => ({ ...point }))
      controlHistoryRef.current = []
      setControls(restoredControls)
      setSlabWidth(saved?.slabWidth || 8)
      setSurfaceOffsetMm(saved?.surfaceOffsetMm ?? 0)
      setProjectionMode(saved?.projectionMode || 'mip')
      setSelectedIndex(Math.min(CURVE_POINT_COUNT - 1, saved?.selectedIndex ?? Math.floor(CURVE_POINT_COUNT / 2)))
      setCrossSectionSizeMm(saved?.crossSectionSizeMm ?? 80)
      setCrossSectionOutputPx(saved?.crossSectionOutputPx ?? 320)
      setCrossSectionWindowCenter(saved?.crossSectionWindowCenter ?? 400)
      setCrossSectionWindowWidth(saved?.crossSectionWindowWidth ?? 2000)
      setCrossSectionLineAngleDeg(saved?.crossSectionLineAngleDeg ?? 0)
      setDirty(false)
      const assisted = arch?.proposalMethod === 'image-assisted'
      setProposalInfo(assisted
        ? `图像辅助初选 · 工程置信度 ${Math.round(Number(arch.confidence || 0) * 100)}%`
        : '图像信号不足 · 已使用 U 形回退')
      // 轴位初始定位：图像辅助 → 牙弓中位Z；U形回退 → 体数据中心层
      const initialZ = assisted
        ? (Number.isFinite(medianZ) ? Math.round(medianZ) : Math.round(voxel.z))
        : Math.round(sliceCount / 2)
      setAxialIndex(Math.max(0, Math.min(maxAxialIndex, saved?.axialIndex ?? cachedAxialIndex ?? initialZ)))
      cachedAxialIndex = saved?.axialIndex ?? cachedAxialIndex ?? null
      if (cachedAxialIndex !== null) saveCachedAxialIndex(cachedAxialIndex)
      console.log('[DEBUG] arch info:', JSON.stringify({ proposalMethod: arch?.proposalMethod, confidence: arch?.confidence, points: arch?.points?.length, saved: !!saved, assisted, cached: cachedAxialIndex }))
      ;(window as any).__archInfo = { proposalMethod: arch?.proposalMethod, confidence: arch?.confidence, points: arch?.points?.length, saved: !!saved, assisted }
      // 骨密度辅助定位：有 saved 时以保存方案为初始值，但仍运行精修
      const hasSavedControls = Array.isArray(saved?.controls) && saved.controls.length >= 4
      if (api && !hasSavedControls) {
        try {
          console.log('[DEBUG] Starting bone density centering, initialZ=', initialZ, 'controls count=', restoredControls.length)
          const slice = await api.getSlice(series.nativeHandleId!, 'axial', initialZ)
          console.log('[DEBUG] getSlice result:', slice ? `w=${slice.width} h=${slice.height}` : 'null')
          if (!disposed && slice?.width && slice?.height) {
            const defaultCalibration = (() => {
              try { const v = JSON.parse(localStorage.getItem('hhoyu_arch_calibration') || 'null'); return v?.dx ? v : null } catch { return null }
            })() || { dx: -1.5, dy: -26, angle: -1, scale: 0.66 }
            const offset = findBestArchOffset(slice, restoredControls, series, defaultCalibration)
            ;(window as any).__archOffset = offset
            console.log('[DEBUG] findBestArchOffset result:', JSON.stringify(offset))
            ;(window as any).saveArchCalibration = () => {
              if (offset) {
                localStorage.setItem('hhoyu_arch_calibration', JSON.stringify(offset))
                console.log('[Arch Calibration] Saved:', offset)
              }
            }
            if (offset && (Math.abs(offset.dx) > 0.5 || Math.abs(offset.dy) > 0.5 || (offset.scale !== undefined && Math.abs(offset.scale - 1) > 0.02) || Math.abs(offset.angle || 0) > 1)) {
              const rad = (offset.angle || 0) * Math.PI / 180
              const cosA = Math.cos(rad), sinA = Math.sin(rad)
              const pivotX = offset.pivotX || 0, pivotY = offset.pivotY || 0
              const scaleVal = offset.scale || 1
              const shifted = restoredControls.map(p => ({
                ...p,
                x: (p.x - pivotX) * cosA * scaleVal - (p.y - pivotY) * sinA * scaleVal + pivotX + offset.dx,
                y: (p.x - pivotX) * sinA * scaleVal + (p.y - pivotY) * cosA * scaleVal + pivotY + offset.dy,
              }))
              initialControlsRef.current = shifted.map(p => ({ ...p }))
              setControls(shifted)
              // 按缩放比例调整 slabWidth 以保持 CPR 覆盖范围
              const adjustedSlab = Math.round((saved?.slabWidth || 8) / scaleVal)
              setSlabWidth(Math.max(1, Math.min(80, adjustedSlab)))
              console.log('[DEBUG] Controls transformed: scale=', scaleVal, 'slabWidth adjusted to', Math.max(1, Math.min(80, adjustedSlab)))
              console.log('[DEBUG] Controls shifted by', offset.dx, offset.dy)
            } else {
              console.log('[DEBUG] Offset too small or null, keeping original controls')
            }
          } else {
            console.log('[DEBUG] Slice invalid:', slice)
          }
        } catch (e) {
          console.warn('[DEBUG] Bone density centering failed:', e)
        }
      }
      setLoading(false)
    }).catch(error => {
      if (!disposed) {
        console.error('[CPR] arch detection failed:', error?.message || error)
        setLoading(false)
        onError(error.message || '牙弓编辑器初始化失败')
      }
    })
    return () => { disposed = true }
  }, [series?.id, series?.nativeHandleId, maxAxialIndex])

  useEffect(() => {
    const api = window.electronAPI?.imaging
    if (!api || !series?.nativeHandleId) return
    let disposed = false
    api.getSlice(series.nativeHandleId, 'axial', axialIndex).then(slice => {
      if (!disposed) {
        setAxialSlice(slice)
        // 骨密度辅助定位已由初始化阶段完成
      }
    }).catch(error => onError(error.message || '轴位定位图加载失败'))
    return () => { disposed = true }
  }, [axialIndex, onError, series?.nativeHandleId])

  useEffect(() => {
    const api = window.electronAPI?.imaging
    if (!api || !series?.nativeHandleId || curve.length < 2) return
    const request = ++requestRef.current.cpr
    const timer = window.setTimeout(() => {
      setLoading(true)
      onStatusChange('正在刷新牙弓 CPR...')
      const CPR_OUTPUT_HEIGHT = 512
      api.panoramicCompute(series.nativeHandleId!, curve, slabWidth, CPR_OUTPUT_HEIGHT, projectionMode, surfaceOffsetMm, crossSectionLineAngleDeg).then(panoramic => {
        if (request !== requestRef.current.cpr) return
        if (panoramic?.error || !panoramic?.data) throw new Error(panoramic?.error || '无法生成牙弓 CPR')
        setCprData(new Uint8ClampedArray(toBytes(panoramic.data)))
        setCprDims({ width: panoramic.width, height: panoramic.height })
        const projectionLabel = projectionMode === 'average' ? '平均投影' : 'MIP'
        setInfo(`${panoramic.width}×${panoramic.height} · ${Number(panoramic.archLengthMm || 0).toFixed(1)} mm 牙弓 · ${slabMm.toFixed(1)} mm 厚层 · 前后偏移 ${surfaceOffsetMm.toFixed(1)} mm · 断层角 ${crossSectionLineAngleDeg.toFixed(0)}° ${projectionLabel}`)
        onStatusChange(`牙弓 CPR 完成: ${panoramic.width}×${panoramic.height}`)
      }).catch(error => onError(error.message || '牙弓 CPR 失败')).finally(() => {
        if (request === requestRef.current.cpr) setLoading(false)
      })
    }, 120)
    return () => window.clearTimeout(timer)
  }, [curve, series?.nativeHandleId, slabWidth, slabMm, surfaceOffsetMm, sliceCount, projectionMode, crossSectionLineAngleDeg])

  useEffect(() => {
    const api = window.electronAPI?.imaging
    if (!api || !series?.nativeHandleId || !selectedCrossPoint || curve.length < 2) {
      setCrossSlice(null)
      setCrossPreviewSlices([null, null])
      return
    }
    const request = ++requestRef.current.cross
    const previewStep = Math.max(1, Math.round(curve.length / 60))
    const indexes = [
      Math.max(0, selectedIndex - previewStep),
      selectedIndex,
      Math.min(curve.length - 1, selectedIndex + previewStep),
    ]
    let fired = false
    const timer = window.setTimeout(async () => {
      fired = true
      const startedAt = performance.now()
      const roles = ['previous', 'current', 'next'] as const
      const requests = indexes.map((index, position) => {
        const point = cprSamplingPoint(
          curve,
          index,
          axialIndex,
          series,
          sliceCount,
          surfaceOffsetMm,
          crossSectionLineAngleDeg,
        )
        const frame = point
          ? crossSectionBasis(curve, index, series, point, crossSectionLineAngleDeg)
          : null
        return {
          origin: point,
          normal: frame?.normal || { x: 0, y: 0, z: 1 },
          role: roles[position],
          curveIndex: index,
          requestId: request,
        }
      })
      if (requests.some(item => !item.origin)) return
      batchMetricsRef.current.requests += 1
      try {
        let slices = await api.getArbitrarySlicesBatch(
          series.nativeHandleId!,
          requests,
          crossSectionSizeMm,
          crossSectionOutputPx,
        )
        if (!Array.isArray(slices)) {
          slices = await Promise.all(requests.map(async item => ({
            ...await api.getArbitrarySlice(
              series.nativeHandleId!,
              item.origin,
              item.normal,
              crossSectionSizeMm,
              crossSectionOutputPx,
            ),
            role: item.role,
            index: item.curveIndex,
            requestId: item.requestId,
          })))
        }
        if (request !== requestRef.current.cross) {
          batchMetricsRef.current.discarded += 1
          return
        }
        const byRole = new Map(slices.map((slice: NativeSlice) => [slice.role, slice]))
        const previousSlice = byRole.get('previous') || slices[0] || null
        const currentSlice = byRole.get('current') || slices[1] || null
        const nextSlice = byRole.get('next') || slices[2] || null
        if (
          currentSlice?.role
          && (currentSlice.role !== 'current'
            || currentSlice.index !== selectedIndex
            || currentSlice.requestId !== request)
        ) {
          if (import.meta.env.DEV) {
            console.warn('[HHOYU CPR Coord] discarded mismatched current cross-section', {
              expected: { requestId: request, role: 'current', curveIndex: selectedIndex },
              actual: {
                requestId: currentSlice.requestId,
                role: currentSlice.role,
                curveIndex: currentSlice.index,
              },
            })
          }
          return
        }
        setCrossPreviewSlices([previousSlice, nextSlice])
        setCrossSlice(currentSlice)
        if (import.meta.env.DEV) {
          console.log('[HHOYU Imaging Perf] cross-section batch request', {
            durationMs: Math.round(performance.now() - startedAt),
            selectedIndex,
            merged: batchMetricsRef.current.merged,
            discarded: batchMetricsRef.current.discarded,
            requests: batchMetricsRef.current.requests,
          })
        }
      } catch (error: any) {
        if (request === requestRef.current.cross) onError(error.message || '横断面生成失败')
      }
    }, 60)
    return () => {
      if (!fired) batchMetricsRef.current.merged += 1
      window.clearTimeout(timer)
    }
  }, [
    curve,
    crossSectionOutputPx,
    crossSectionSizeMm,
    onError,
    selectedCrossPoint,
    selectedIndex,
    series?.nativeHandleId,
    series,
    sliceCount,
    surfaceOffsetMm,
    crossSectionLineAngleDeg,
  ])

  useEffect(() => {
    drawRgba(cprCanvasRef.current, cprData, cprDims.width, cprDims.height)
    syncOverlaySize(cprOverlayCanvasRef.current, cprCanvasRef.current)
    canvasMetricsRef.current.cprBase += 1
  }, [cprData, cprDims])

  useEffect(() => {
    if (cprOverlayFrameRef.current) window.cancelAnimationFrame(cprOverlayFrameRef.current)
    cprOverlayFrameRef.current = window.requestAnimationFrame(() => {
      cprOverlayFrameRef.current = 0
      const canvas = cprOverlayCanvasRef.current
      if (!syncOverlaySize(canvas, cprCanvasRef.current) || !canvas || !cprDims.width || curve.length < 2) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      const x = curveIndexToCanvasX(curve, selectedIndex, canvas.width)
      const y = cprCanvasYFromSliceIndex(axialIndex, series, sliceCount, canvas.height, crossSectionLineAngleDeg)
      ctx.strokeStyle = '#ef4444'
      ctx.lineWidth = 2
      // ── Horizontal crosshair (axial depth) ──
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(canvas.width, y)
      ctx.stroke()
      // ── Vertical crosshair (arch position), rotated by crossSectionLineAngleDeg ──
      // Rotation is around the intersection point (x, y). The line spans from
      // the top edge to the bottom edge of the canvas.
      const angleRad = crossSectionLineAngleDeg * Math.PI / 180
      const toTop = y
      const toBot = canvas.height - y
      const topX = x + Math.sin(angleRad) * toTop
      const topY = 0
      const botX = x - Math.sin(angleRad) * toBot
      const botY = canvas.height
      ctx.beginPath()
      ctx.moveTo(topX, topY)
      ctx.lineTo(botX, botY)
      ctx.stroke()
      // ── Rotation handles (small circles at line ends) ──
      ctx.fillStyle = '#f87171'
      ctx.beginPath()
      ctx.arc(topX, topY, 5, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(botX, botY, 5, 0, Math.PI * 2)
      ctx.fill()
      // Store endpoints for hit-testing in pointer handlers
      rotatedLineEndpointsRef.current = { topX, topY, botX, botY }
      if (cprCoordDebugEnabled()) {
        ctx.beginPath()
        ctx.fillStyle = '#22c55e'
        ctx.arc(x, y, 4, 0, Math.PI * 2)
        ctx.fill()
      }
      ;(['left', 'right'] as const).forEach(side => {
        if (!canals[side].visible) return
        const points = canalCurves[side].map(point => ({
          x: curveCanvasX(curve, point.position, canvas.width),
          y: cprCanvasY(point.position, series, sliceCount, canvas.height, crossSectionLineAngleDeg),
        }))
        const horizontalMmPerPx = curveLengthMm(curve) / Math.max(1, canvas.width - 1)
        const verticalMmPerPx = geometry(series).spacing[2] * Math.max(1, sliceCount - 1) / Math.max(1, canvas.height - 1)
        const mmPerPx = Math.max(0.01, Math.min(horizontalMmPerPx || 1, verticalMmPerPx || 1))
        drawCanalTube(ctx, points, Math.min(24, canals[side].radius * 2 / mmPerPx))
      })
      implants.filter(implant => implant.visible && implant.entry && implant.apex).forEach(implant => {
        ctx.strokeStyle = implantClearances[implant.id]?.warning ? '#ef4444' : '#22c55e'
        ctx.lineWidth = 3
        ctx.beginPath()
        const ex = curveCanvasX(curve, implant.entry!, canvas.width)
        const ey = cprCanvasY(implant.entry!, series, sliceCount, canvas.height, crossSectionLineAngleDeg)
        const ax = curveCanvasX(curve, implant.apex!, canvas.width)
        const ay = cprCanvasY(implant.apex!, series, sliceCount, canvas.height, crossSectionLineAngleDeg)
        ctx.moveTo(ex, ey)
        ctx.lineTo(ax, ay)
        ctx.stroke()
        // 显示距神经管最小距离
        const clearance = implantClearances[implant.id]
        if (clearance) {
          ctx.fillStyle = clearance.warning ? '#ef4444' : '#22c55e'
          ctx.font = '11px sans-serif'
          ctx.fillText(`${clearance.distance.toFixed(1)}mm`, (ex + ax) / 2 + 6, (ey + ay) / 2)
        }
      })
      canvasMetricsRef.current.cprOverlay += 1
    })
    return () => {
      if (cprOverlayFrameRef.current) window.cancelAnimationFrame(cprOverlayFrameRef.current)
    }
  }, [axialIndex, canalCurves, canals, cprDims.width, crossSectionLineAngleDeg, curve, implantClearances, implants, selectedIndex, series, sliceCount])

  useEffect(() => {
    drawWindowedSlice(axialCanvasRef.current, axialSlice)
    const canvas = axialCanvasRef.current
    if (!canvas || !axialSlice || curve.length < 2) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.strokeStyle = '#22d3ee'
    ctx.lineWidth = 3
    ctx.beginPath()
    curve.forEach((point, index) => {
      const voxel = patientToVoxel(point, series)
      if (index === 0) ctx.moveTo(voxel.x, voxel.y)
      else ctx.lineTo(voxel.x, voxel.y)
    })
    ctx.stroke()
    controls.forEach((point, index) => {
      const voxel = patientToVoxel(point, series)
      ctx.beginPath()
      ctx.fillStyle = '#f59e0b'
      ctx.arc(voxel.x, voxel.y, 7, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#111827'
      ctx.font = '12px sans-serif'
      ctx.fillText(String(index + 1), voxel.x - 3, voxel.y + 4)
    })
    if (selectedPoint) {
      const voxel = patientToVoxel(selectedPoint, series)
      const spacing = geometry(series).spacing
      const mmPerPx = Math.min(...spacing.slice(0, 2))
      const voxPerMm = 1 / mmPerPx
      // Arch tangent direction (2D projection onto axial plane)
      const prevIdx = Math.max(0, selectedIndex - 1)
      const nextIdx = Math.min(curve.length - 1, selectedIndex + 1)
      const prevPt = curve[prevIdx]; const nextPt = curve[nextIdx]
      const tv = patientToVoxel({ x: nextPt.x, y: nextPt.y, z: selectedPoint.z }, series)
      const pv = patientToVoxel({ x: prevPt.x, y: prevPt.y, z: selectedPoint.z }, series)
      const tx = tv.x - pv.x; const ty = tv.y - pv.y
      const tLen = Math.hypot(tx, ty) || 1
      const archDir = { x: tx / tLen, y: ty / tLen }
      // Perpendicular = sagittal direction
      const perpDir = { x: -archDir.y, y: archDir.x }
      // Apply rotation from crossSectionLineAngleDeg
      const angleRad = crossSectionLineAngleDeg * Math.PI / 180
      const cosA = Math.cos(angleRad); const sinA = Math.sin(angleRad)
      const csDir = {
        x: perpDir.x * cosA - archDir.x * sinA,
        y: perpDir.y * cosA - archDir.y * sinA,
      }
      const sagDir = { x: -csDir.y, y: csDir.x }
      // Lengths in voxels
      const halfCs = crossSectionSizeMm * 0.5 * voxPerMm
      const halfSag = crossSectionSizeMm * 0.3 * voxPerMm
      // ── FOV rectangle (dashed) ──
      ctx.strokeStyle = 'rgba(239,68,68,0.35)'
      ctx.lineWidth = 1
      ctx.setLineDash([4, 4])
      const fovW = halfCs; const fovH = halfSag
      const corners = [
        { x: voxel.x + sagDir.x * fovH + csDir.x * fovW, y: voxel.y + sagDir.y * fovH + csDir.y * fovW },
        { x: voxel.x + sagDir.x * fovH - csDir.x * fovW, y: voxel.y + sagDir.y * fovH - csDir.y * fovW },
        { x: voxel.x - sagDir.x * fovH - csDir.x * fovW, y: voxel.y - sagDir.y * fovH - csDir.y * fovW },
        { x: voxel.x - sagDir.x * fovH + csDir.x * fovW, y: voxel.y - sagDir.y * fovH + csDir.y * fovW },
      ]
      ctx.beginPath(); ctx.moveTo(corners[0].x, corners[0].y)
      for (let i = 1; i <= 4; i++) ctx.lineTo(corners[i % 4].x, corners[i % 4].y)
      ctx.closePath(); ctx.stroke(); ctx.setLineDash([])
      // ── Cross-section line (solid red, cross arch direction) ──
      ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(voxel.x - csDir.x * halfCs, voxel.y - csDir.y * halfCs)
      ctx.lineTo(voxel.x + csDir.x * halfCs, voxel.y + csDir.y * halfCs)
      ctx.stroke()
      // ── Sagittal line (thinner, along arch) ──
      ctx.strokeStyle = 'rgba(239,68,68,0.5)'; ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(voxel.x - sagDir.x * halfSag, voxel.y - sagDir.y * halfSag)
      ctx.lineTo(voxel.x + sagDir.x * halfSag, voxel.y + sagDir.y * halfSag)
      ctx.stroke()
      // ── Endpoint handles ──
      ctx.fillStyle = '#ef4444'
      ;[
        { x: voxel.x - csDir.x * halfCs, y: voxel.y - csDir.y * halfCs },
        { x: voxel.x + csDir.x * halfCs, y: voxel.y + csDir.y * halfCs },
        { x: voxel.x - sagDir.x * halfSag, y: voxel.y - sagDir.y * halfSag },
        { x: voxel.x + sagDir.x * halfSag, y: voxel.y + sagDir.y * halfSag },
      ].forEach(ep => {
        ctx.beginPath(); ctx.arc(ep.x, ep.y, 4, 0, Math.PI * 2); ctx.fill()
      })
      // ── Center crosshair circle ──
      ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 2
      ctx.beginPath(); ctx.arc(voxel.x, voxel.y, 6, 0, Math.PI * 2); ctx.stroke()
      // ── Angle label ──
      if (Math.abs(crossSectionLineAngleDeg) > 0.5) {
        ctx.fillStyle = 'rgba(239,68,68,0.7)'
        ctx.font = '11px monospace'
        ctx.fillText(`θ = ${crossSectionLineAngleDeg.toFixed(1)}°`, voxel.x + 14, voxel.y - 8)
      }
    }
    ;(['left', 'right'] as const).forEach(side => {
      if (!canals[side].visible) return
      const points: Array<{ x: number; y: number }> = []
      canalCurves[side].forEach(point => {
        const voxel = patientToVoxel(point.position, series)
        if (Math.abs(voxel.z - axialIndex) > 2) return
        points.push({ x: voxel.x, y: voxel.y })
      })
      const mmPerPx = Math.max(0.01, Math.min(...geometry(series).spacing.slice(0, 2)))
      drawCanalTube(ctx, points, Math.min(24, canals[side].radius * 2 / mmPerPx))
    })
    implants.filter(implant => implant.visible && implant.entry && implant.apex).forEach(implant => {
      const entry = patientToVoxel(implant.entry!, series)
      const apex = patientToVoxel(implant.apex!, series)
      const color = implantClearances[implant.id]?.warning ? '#ef4444' : '#22c55e'
      ctx.strokeStyle = color
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(entry.x, entry.y)
      ctx.lineTo(apex.x, apex.y)
      ctx.stroke()
      ;[entry, apex].forEach(point => {
        ctx.beginPath()
        ctx.fillStyle = color
        ctx.arc(point.x, point.y, 5, 0, Math.PI * 2)
        ctx.fill()
      })
    })
  }, [axialIndex, axialSlice, canalCurves, canals, controls, curve, implantClearances, implants, selectedPoint, series])

  useEffect(() => {
    const cacheKey = `${series?.id || 'series'}:cross:${selectedIndex}:${crossSectionOutputPx}:${crossSectionWindowCenter}:${crossSectionWindowWidth}`
    drawWindowedSliceCached(
      crossCanvasRef.current,
      crossSlice,
      crossSectionWindowCenter,
      crossSectionWindowWidth,
      rgbaCacheRef.current,
      cacheKey,
      rgbaCacheMetricsRef.current,
    )
    syncOverlaySize(crossOverlayCanvasRef.current, crossCanvasRef.current)
    canvasMetricsRef.current.crossBase += 1
  }, [crossSectionOutputPx, crossSectionWindowCenter, crossSectionWindowWidth, crossSlice, selectedIndex, series?.id])

  useEffect(() => {
    if (crossOverlayFrameRef.current) window.cancelAnimationFrame(crossOverlayFrameRef.current)
    crossOverlayFrameRef.current = window.requestAnimationFrame(() => {
      crossOverlayFrameRef.current = 0
      const canvas = crossOverlayCanvasRef.current
      if (!syncOverlaySize(canvas, crossCanvasRef.current) || !canvas || !crossSlice) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      // Cross-section crosshair is always orthogonal (u=across arch, v≈tooth axis).
      // The plane tilt is handled by the native sampling normal, not by rotating
      // the 2D crosshair overlay.
      const center = { x: canvas.width / 2, y: canvas.height / 2 }
      ctx.strokeStyle = '#ef4444'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(center.x, 0)
      ctx.lineTo(center.x, canvas.height)
      ctx.moveTo(0, center.y)
      ctx.lineTo(canvas.width, center.y)
      ctx.stroke()
      // ── Rotation handles at crosshair endpoints ──
      const angleRad = crossSectionLineAngleDeg * Math.PI / 180
      const cos = Math.cos(angleRad)
      const sin = Math.sin(angleRad)
      const handleRadius = 5
      const handleDist = Math.min(canvas.width, canvas.height) * 0.4
      const endpoints = [
        { x: center.x + handleDist * cos, y: center.y + handleDist * sin },
        { x: center.x - handleDist * cos, y: center.y - handleDist * sin },
        { x: center.x - handleDist * sin, y: center.y + handleDist * cos },
        { x: center.x + handleDist * sin, y: center.y - handleDist * cos },
      ]
      ctx.fillStyle = '#ef4444'
      endpoints.forEach(ep => {
        ctx.beginPath()
        ctx.arc(ep.x, ep.y, handleRadius, 0, Math.PI * 2)
        ctx.fill()
      })
      ctx.strokeStyle = '#ef444488'
      ctx.setLineDash([4, 4])
      ctx.lineWidth = 1
      ctx.beginPath()
      endpoints.forEach((ep, i) => i < 2 ? ctx.moveTo(ep.x, ep.y) : null)
      ctx.moveTo(endpoints[0].x, endpoints[0].y)
      ctx.lineTo(endpoints[1].x, endpoints[1].y)
      ctx.moveTo(endpoints[2].x, endpoints[2].y)
      ctx.lineTo(endpoints[3].x, endpoints[3].y)
      ctx.stroke()
      ctx.setLineDash([])
      // ── Angle display ──
      if (Math.abs(crossSectionLineAngleDeg) > 0.5) {
        ctx.fillStyle = 'rgba(239,68,68,0.8)'
        ctx.font = '12px monospace'
        ctx.fillText(`θ = ${crossSectionLineAngleDeg.toFixed(1)}°`, 10, 20)
      }
      if (cprCoordDebugEnabled()) {
        ctx.beginPath()
        ctx.fillStyle = '#22c55e'
        ctx.arc(center.x, center.y, 4, 0, Math.PI * 2)
        ctx.fill()
      }
      const basis = crossSectionBasis(curve, selectedIndex, series, selectedCrossPoint, crossSectionLineAngleDeg)
      if (!basis || !selectedCrossPoint) return
      const step = crossSectionSizeMm / canvas.width
      ;(['left', 'right'] as const).forEach(side => {
        if (!canals[side].visible) return
        let nearest: CanalPoint | null = null
        let planeDistance = Number.POSITIVE_INFINITY
        canalCurves[side].forEach(point => {
          const distance = Math.abs(sectionCoordinatesFromPatient(basis, point.position).distance)
          if (distance < planeDistance) { nearest = point; planeDistance = distance }
        })
        if (!nearest || planeDistance > Math.max(1, nearest.radius)) return
        const projected = sectionCoordinatesFromPatient(basis, nearest.position)
        const x = canvas.width / 2 + projected.u / step
        const y = canvas.height / 2 + projected.v / step
        const radiusPx = Math.max(3, nearest.radius / step)
        ctx.beginPath()
        ctx.fillStyle = 'rgba(120, 0, 0, 0.78)'
        ctx.arc(x, y, Math.min(12, radiusPx + 1.5), 0, Math.PI * 2)
        ctx.fill()
        ctx.beginPath()
        ctx.fillStyle = 'rgba(235, 25, 20, 0.95)'
        ctx.arc(x, y, Math.min(10, radiusPx), 0, Math.PI * 2)
        ctx.fill()
        ctx.beginPath()
        ctx.fillStyle = 'rgba(255, 185, 175, 0.9)'
        ctx.arc(x, y, Math.max(1, Math.min(2, radiusPx * 0.22)), 0, Math.PI * 2)
        ctx.fill()
      })
      implants.filter(implant => implant.visible && implant.entry && implant.apex).forEach(implant => {
        const points = [implant.entry!, implant.apex!].map(point => {
          const projected = sectionCoordinatesFromPatient(basis, point)
          return {
            x: canvas.width / 2 + projected.u / step,
            y: canvas.height / 2 + projected.v / step,
            plane: Math.abs(projected.distance),
          }
        })
        if (Math.min(points[0].plane, points[1].plane) > implant.diameter + 3) return
        ctx.strokeStyle = implantClearances[implant.id]?.warning ? '#ef4444' : '#22c55e'
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.moveTo(points[0].x, points[0].y)
        ctx.lineTo(points[1].x, points[1].y)
        ctx.stroke()
      })
      canvasMetricsRef.current.crossOverlay += 1
    })
    return () => {
      if (crossOverlayFrameRef.current) window.cancelAnimationFrame(crossOverlayFrameRef.current)
    }
  }, [canalCurves, canals, crossSectionLineAngleDeg, crossSectionSizeMm, crossSlice, curve, implantClearances, implants, selectedIndex, selectedCrossPoint])

  useEffect(() => {
    const previewStep = Math.max(1, Math.round(curve.length / 60))
    const indexes = [
      Math.max(0, selectedIndex - previewStep),
      Math.min(curve.length - 1, selectedIndex + previewStep),
    ]
    crossPreviewSlices.forEach((slice, index) => {
      const cacheKey = `${series?.id || 'series'}:cross:${indexes[index]}:${crossSectionOutputPx}:${crossSectionWindowCenter}:${crossSectionWindowWidth}`
      drawWindowedSliceCached(
        crossPreviewCanvasRefs.current[index],
        slice,
        crossSectionWindowCenter,
        crossSectionWindowWidth,
        rgbaCacheRef.current,
        cacheKey,
        rgbaCacheMetricsRef.current,
      )
    })
    if (import.meta.env.DEV) {
      const total = rgbaCacheMetricsRef.current.hits + rgbaCacheMetricsRef.current.misses
      if (total > 0 && total % 15 === 0) {
        console.log('[HHOYU Imaging Perf] cross-section RGBA cache', {
          ...rgbaCacheMetricsRef.current,
          hitRate: Math.round((rgbaCacheMetricsRef.current.hits / total) * 100),
          entries: rgbaCacheRef.current.size,
          canvas: canvasMetricsRef.current,
        })
      }
    }
  }, [crossPreviewSlices, crossSectionOutputPx, crossSectionWindowCenter, crossSectionWindowWidth, curve.length, selectedIndex, series?.id])

  const selectCurvePoint = useCallback((point: { x: number; y: number }) => {
    if (!curve.length) return
    let best = 0
    let distance = Number.POSITIVE_INFINITY
    curve.forEach((candidate, index) => {
      const voxel = patientToVoxel(candidate, series)
      const next = (voxel.x - point.x) ** 2 + (voxel.y - point.y) ** 2
      if (next < distance) { best = index; distance = next }
    })
    setSelectedIndex(best)
    setDirty(true)
    // In local inspect mode: set start/end, dispatch curve segment
    if (localInspectMode) {
      if (selectionStart === null) {
        setSelectionStart(best)
      } else if (selectionEnd === null) {
        const start = Math.min(selectionStart, best)
        const end = Math.max(selectionStart, best)
        setSelectionStart(start); setSelectionEnd(end)
        // Compute ROI box from curve segment
        const segment = curve.slice(start, end + 1)
        if (segment.length > 1) {
          const midIndex = Math.floor(segment.length / 2)
          const mid = segment[midIndex]
          const arcLen = segment.reduce((s, _p, i) => i > 0 ? s + Math.hypot(segment[i].x - segment[i-1].x, segment[i].y - segment[i-1].y, segment[i].z - segment[i-1].z) : 0, 0)
          const previous = segment[Math.max(0, midIndex - 1)]
          const next = segment[Math.min(segment.length - 1, midIndex + 1)]
          const normalize = (value: WorldPoint, fallback: WorldPoint): WorldPoint => {
            const length = Math.hypot(...value)
            return length > 1e-6 ? value.map(component => component / length) as WorldPoint : fallback
          }
          const cross = (a: WorldPoint, b: WorldPoint): WorldPoint => [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0],
          ]
          const tangent = normalize([next.x - previous.x, next.y - previous.y, next.z - previous.z], [1, 0, 0])
          const direction = series?.metadata?.direction
          const superior = normalize([
            Number(direction?.[2]) || 0,
            Number(direction?.[5]) || 0,
            Number(direction?.[8]) || 1,
          ], [0, 0, 1])
          const normal = normalize(cross(superior, tangent), [0, 1, 0])
          const binormal = normalize(cross(tangent, normal), superior)
          const axesWorld: RoiAxesWorld = [tangent, normal, binormal]
          const box: RoiBox = {
            centerWorld: [mid.x, mid.y, mid.z],
            halfSizeWorld: [Math.max(arcLen / 2, 5), 12, 8],
            axesWorld,
            source: 'cpr',
          }
          window.dispatchEvent(new CustomEvent('hhoyu:roi-update', { detail: { box, enabled: true, autoFocus: true } }))
          // Also update clinical state for system-wide sync
          setCprSelection(start, end, box)
          console.info('[CPR Local Observe] roiBox committed', box)
          // Reset local inspect mode so button doesn't stay stuck
          setLocalInspectMode(false)
          // Notify layout to switch to volume clipping mode
          window.dispatchEvent(new CustomEvent('hhoyu:open-volume-clipping', {
            detail: { source: 'cpr-local-observe', roi: box },
          }))
        }
      } else {
        // Reset: start new selection
        setSelectionStart(best); setSelectionEnd(null)
      }
    }
  }, [curve, series, localInspectMode, selectionStart, selectionEnd])

  const updateCanals = useCallback((mutate: (current: Canals) => Canals) => {
    setCanals(current => {
      canalHistoryRef.current.push(copyCanals(current))
      const next = mutate(copyCanals(current))
      canalsRef.current = next
      return next
    })
    setCanalDirty(true)
    setCanalSaveInfo('')
  }, [])

  const addNervePoint = useCallback((
    position: Point3D,
    sliceIndex: number,
    preferredCurveIndex?: number,
  ) => {
    const nextCurveIndex = preferredCurveIndex ?? nearestCurveIndex(curve, position)
    setSelectedIndex(Math.max(0, Math.min(curve.length - 1, nextCurveIndex)))
    setAxialIndex(Math.max(0, Math.min(maxAxialIndex, sliceIndex)))
    setNervePointFocus({ side: activeCanalSide, curveIndex: nextCurveIndex, position })
    setDirty(true)
    updateCanals(current => {
      const canal = current[activeCanalSide]
      const duplicate = canal.points.some(point => distance3d(point.position, position) < 0.5)
      if (duplicate) return current
      canal.points.push({ position, sliceIndex, radius: canal.radius })
      canal.points.sort((a, b) => archPosition(curve, a.position) - archPosition(curve, b.position))
      return current
    })
  }, [activeCanalSide, curve, maxAxialIndex, updateCanals])

  const refineFocusedNervePoint = useCallback((position: Point3D, sliceIndex: number) => {
    if (!nervePointFocus || nervePointFocus.side !== activeCanalSide) return false
    updateCanals(current => {
      const canal = current[activeCanalSide]
      let nearestIndex = -1
      let nearestDistance = Number.POSITIVE_INFINITY
      canal.points.forEach((point, index) => {
        const distance = distance3d(point.position, nervePointFocus.position)
        if (distance < nearestDistance) {
          nearestDistance = distance
          nearestIndex = index
        }
      })
      if (nearestIndex < 0) return current
      canal.points[nearestIndex] = { position, sliceIndex, radius: canal.radius }
      canal.points.sort((a, b) => archPosition(curve, a.position) - archPosition(curve, b.position))
      return current
    })
    setNervePointFocus({ ...nervePointFocus, position })
    setAxialIndex(Math.max(0, Math.min(maxAxialIndex, sliceIndex)))
    if (sliceIndex !== undefined) { cachedAxialIndex = sliceIndex; saveCachedAxialIndex(sliceIndex) }
    setDirty(true)
    return true
  }, [activeCanalSide, curve, maxAxialIndex, nervePointFocus, updateCanals])

  const changeAxialIndex = useCallback((delta: number) => {
    if (!delta) return
    setAxialIndex(current => { const next = Math.max(0, Math.min(maxAxialIndex, current + delta)); cachedAxialIndex = next; saveCachedAxialIndex(next); return next })
    setDirty(true)
  }, [maxAxialIndex])

  const changeSelectedIndex = useCallback((delta: number) => {
    if (!delta || !curve.length) return
    setNervePointFocus(null)
    setSelectedIndex(current => Math.max(0, Math.min(curve.length - 1, current + delta)))
    setDirty(true)
  }, [curve.length])

  const onAxialWheel = useCallback((event: React.WheelEvent<HTMLCanvasElement>) => {
    event.preventDefault()
    changeAxialIndex(wheelDelta(event))
  }, [changeAxialIndex])

  const onCprWheel = useCallback((event: React.WheelEvent<HTMLCanvasElement>) => {
    event.preventDefault()
    const delta = wheelDelta(event)
    if (!delta) return
    setSurfaceOffsetMm(current => Math.max(-60, Math.min(60, current + delta * CPR_OFFSET_WHEEL_STEP_MM)))
    setDirty(true)
  }, [])

  const onCrossWheel = useCallback((event: React.WheelEvent<HTMLCanvasElement>) => {
    event.preventDefault()
    changeSelectedIndex(wheelDelta(event))
  }, [changeSelectedIndex])

  const onAxialPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = canvasPoint(event)
    if (nervePointMode) {
      addNervePoint(voxelToPatient({ x: point.x, y: point.y, z: axialIndex }, series), axialIndex)
      return
    }
    if (implantPointMode && activeImplant) {
      const patient = voxelToPatient({ x: point.x, y: point.y, z: axialIndex }, series)
      setImplants(current => current.map(implant => implant.id === activeImplant.id
        ? { ...implant, [implantPointMode]: patient }
        : implant))
      setImplantDirty(true)
      setImplantPointMode(implantPointMode === 'entry' ? 'apex' : null)
      return
    }
    const controlTolerance = canvasHitTolerance(event.currentTarget, CONTROL_POINT_HIT_TOLERANCE_CSS_PX)
    let nearest: number | null = null
    let distance = Math.max(controlTolerance.x, controlTolerance.y) ** 2
    controls.forEach((candidate, index) => {
      const voxel = patientToVoxel(candidate, series)
      const next = (voxel.x - point.x) ** 2 + (voxel.y - point.y) ** 2
      if (next < distance) { nearest = index; distance = next }
    })
    draggingRef.current = nearest
    if (nearest !== null) {
      event.currentTarget.setPointerCapture(event.pointerId)
      controlHistoryRef.current.push(controls.map(control => ({ ...control })))
      setSelectedIndex(Math.round(nearest * (CURVE_POINT_COUNT - 1) / (CONTROL_POINT_COUNT - 1)))
      return
    }
    if (selectedPoint) {
      const voxel = patientToVoxel(selectedPoint, series)
      // Check rotation handle proximity
      const spacing = geometry(series).spacing
      const voxPerMm = 1 / Math.min(...spacing.slice(0, 2))
      const halfCs = crossSectionSizeMm * 0.5 * voxPerMm
      const angleRad = crossSectionLineAngleDeg * Math.PI / 180
      const cosA = Math.cos(angleRad); const sinA = Math.sin(angleRad)
      const prevIdx = Math.max(0, selectedIndex - 1)
      const nextIdx = Math.min(curve.length - 1, selectedIndex + 1)
      const tv = patientToVoxel({ x: curve[nextIdx].x, y: curve[nextIdx].y, z: selectedPoint.z }, series)
      const pv = patientToVoxel({ x: curve[prevIdx].x, y: curve[prevIdx].y, z: selectedPoint.z }, series)
      const tLen = Math.hypot(tv.x - pv.x, tv.y - pv.y) || 1
      const archDir = { x: (tv.x - pv.x) / tLen, y: (tv.y - pv.y) / tLen }
      const perpDir = { x: -archDir.y, y: archDir.x }
      const csDir = { x: perpDir.x * cosA - archDir.x * sinA, y: perpDir.y * cosA - archDir.y * sinA }
      const hTol = canvasHitTolerance(event.currentTarget, 14)
      const ep1 = { x: voxel.x - csDir.x * halfCs, y: voxel.y - csDir.y * halfCs }
      const ep2 = { x: voxel.x + csDir.x * halfCs, y: voxel.y + csDir.y * halfCs }
      if ((Math.abs(point.x - ep1.x) <= hTol.x && Math.abs(point.y - ep1.y) <= hTol.y) ||
          (Math.abs(point.x - ep2.x) <= hTol.x && Math.abs(point.y - ep2.y) <= hTol.y)) {
        angleDragStartRef.current = { startAngle: crossSectionLineAngleDeg, startX: point.x, startY: point.y }
        axialRotateRef.current = true
        setAxialCursor('grabbing')
        event.currentTarget.setPointerCapture(event.pointerId)
        return
      }
      const tolerance = canvasHitTolerance(event.currentTarget, CROSSHAIR_HIT_TOLERANCE_CSS_PX)
      if (Math.abs(point.x - voxel.x) <= tolerance.x || Math.abs(point.y - voxel.y) <= tolerance.y) {
        axialLocatorDraggingRef.current = true
        setAxialCursor('grabbing')
        event.currentTarget.setPointerCapture(event.pointerId)
      }
    }
  }

  const onAxialPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = canvasPoint(event)
    if (axialRotateRef.current) {
      const deltaDeg = (point.x - angleDragStartRef.current.startX) * 0.3
      setCrossSectionLineAngleDeg(angleDragStartRef.current.startAngle + deltaDeg)
      return
    }
    if (axialLocatorDraggingRef.current) {
      selectCurvePoint(point)
      return
    }
    if (draggingRef.current !== null) {
      const index = draggingRef.current
      setAxialCursor('grabbing')
      setControls(current => current.map((candidate, controlIndex) => {
        if (controlIndex !== index) return candidate
        const voxel = patientToVoxel(candidate, series)
        return voxelToPatient({ x: point.x, y: point.y, z: voxel.z }, series)
      }))
      setDirty(true)
      return
    }
    if (!pointPlacementMode && selectedPoint) {
      const voxel = patientToVoxel(selectedPoint, series)
      const tolerance = canvasHitTolerance(event.currentTarget, CROSSHAIR_HIT_TOLERANCE_CSS_PX)
      setAxialCursor(Math.abs(point.x - voxel.x) <= tolerance.x || Math.abs(point.y - voxel.y) <= tolerance.y ? 'grab' : 'default')
    } else if (pointPlacementMode) {
      setAxialCursor('default')
    }
  }

  const onAxialPointerUp = () => {
    draggingRef.current = null
    axialLocatorDraggingRef.current = false
    axialRotateRef.current = false
    setAxialCursor('default')
  }

  const handleAxialDoubleClick = () => {
    setCrossSectionLineAngleDeg(0)
  }

  const undoControls = () => {
    const previous = controlHistoryRef.current.pop()
    if (previous) {
      setControls(previous)
      setDirty(true)
    }
  }

  const resetControls = () => {
    if (!initialControlsRef.current.length) return
    controlHistoryRef.current.push(controls.map(control => ({ ...control })))
    setControls(initialControlsRef.current.map(point => ({ ...point })))
    setSelectedIndex(Math.floor(CURVE_POINT_COUNT / 2))
    setDirty(true)
  }

  const saveControls = async () => {
    if (!series?.id || !controls.length) return
    setSaving(true)
    setSaveInfo('')
    try {
      await saveCprCaseState(window.electronAPI?.fs, series.id, {
        controls, slabWidth, surfaceOffsetMm, projectionMode, axialIndex, selectedIndex,
        crossSectionSizeMm, crossSectionOutputPx, crossSectionWindowCenter, crossSectionWindowWidth, crossSectionLineAngleDeg,
      })
      setDirty(false)
      setSaveInfo('牙弓方案已保存到本机')
      onStatusChange('牙弓方案已保存到本机')
    } catch (error: any) {
      onError(error.message || '牙弓方案保存失败')
    } finally {
      setSaving(false)
    }
  }

  const onCprPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = canvasPoint(event)
    const curveIndex = canvasXToCurveIndex(curve, point.x, event.currentTarget.width)
    const displayIndex = point.y * Math.max(0, sliceCount - 1) / Math.max(1, event.currentTarget.height - 1)
    const nextAxialIndex = Math.max(0, Math.min(maxAxialIndex, Math.round(sliceIndexFromCprDisplayIndex(displayIndex, series, sliceCount))))
    if (nervePointMode) {
      const placed = patientFromCprCanvasPoint(
        point,
        event.currentTarget,
        curve,
        series,
        sliceCount,
        surfaceOffsetMm,
        crossSectionLineAngleDeg,
      )
      if (placed) {
        addNervePoint(placed.point, placed.sliceIndex, placed.curveIndex)
      }
      return
    }
    if (implantPointMode) return
    // ── Rotation handle drag (angle adjustment) ──
    const eps = rotatedLineEndpointsRef.current
    const handleTolerance = canvasHitTolerance(event.currentTarget, 14)
    const nearTop = Math.abs(point.x - eps.topX) <= handleTolerance.x && Math.abs(point.y - eps.topY) <= handleTolerance.y
    const nearBot = Math.abs(point.x - eps.botX) <= handleTolerance.x && Math.abs(point.y - eps.botY) <= handleTolerance.y
    if (nearTop || nearBot) {
      cprLocatorDraggingRef.current = 'angle'
      angleDragStartRef.current = { startAngle: crossSectionLineAngleDeg, startX: point.x }
      setCprCursor('grabbing')
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }
    // ── Crosshair line drag (position) ──
    // Vertical line → moves selectedIndex; horizontal line → moves axialIndex.
    // These operate in independent coordinate axes (arch position vs depth).
    const lineX = curveIndexToCanvasX(curve, selectedIndex, event.currentTarget.width)
    const lineY = cprCanvasYFromSliceIndex(axialIndex, series, sliceCount, event.currentTarget.height, crossSectionLineAngleDeg)
    const tolerance = canvasHitTolerance(event.currentTarget, CROSSHAIR_HIT_TOLERANCE_CSS_PX)
    const nearVertical = Math.abs(point.x - lineX) <= tolerance.x
    const nearHorizontal = Math.abs(point.y - lineY) <= tolerance.y
    if (nearVertical || nearHorizontal) {
      cprLocatorDraggingRef.current = nearVertical && nearHorizontal ? 'both' : nearVertical ? 'vertical' : 'horizontal'
      setCprCursor('grabbing')
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }
    setCprCursor('default')
  }

  const onCprPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = canvasPoint(event)
    if (cprLocatorDraggingRef.current) {
      if (cprLocatorDraggingRef.current === 'angle') {
        // Horizontal drag → rotates the cross-section line angle.
        // Sensitivity: 0.25° per CSS pixel of horizontal drag.
        const dx = point.x - angleDragStartRef.current.startX
        const newAngle = Math.round((angleDragStartRef.current.startAngle + dx * 0.25) * 10) / 10
        const clamped = Math.max(-60, Math.min(60, newAngle))
        setCrossSectionLineAngleDeg(clamped)
        setDirty(true)
        return
      }
      const curveIndex = canvasXToCurveIndex(curve, point.x, event.currentTarget.width)
      const displayIndex = point.y * Math.max(0, sliceCount - 1) / Math.max(1, event.currentTarget.height - 1)
      const nextAxialIndex = Math.max(0, Math.min(maxAxialIndex, Math.round(sliceIndexFromCprDisplayIndex(displayIndex, series, sliceCount))))
      if (cprLocatorDraggingRef.current !== 'horizontal') setSelectedIndex(curveIndex)
      if (cprLocatorDraggingRef.current !== 'vertical') { setAxialIndex(nextAxialIndex); cachedAxialIndex = nextAxialIndex; saveCachedAxialIndex(nextAxialIndex) }
      setDirty(true)
      return
    }
    if (pointPlacementMode) {
      setCprCursor('default')
    } else if (curve.length) {
      // Rotation handle hover
      const eps = rotatedLineEndpointsRef.current
      const handleTolerance = canvasHitTolerance(event.currentTarget, 14)
      const nearHandle = (Math.abs(point.x - eps.topX) <= handleTolerance.x && Math.abs(point.y - eps.topY) <= handleTolerance.y)
        || (Math.abs(point.x - eps.botX) <= handleTolerance.x && Math.abs(point.y - eps.botY) <= handleTolerance.y)
      if (nearHandle) { setCprCursor('grab'); return }
      const lineX = curveIndexToCanvasX(curve, selectedIndex, event.currentTarget.width)
      const lineY = cprCanvasYFromSliceIndex(axialIndex, series, sliceCount, event.currentTarget.height, crossSectionLineAngleDeg)
      const tolerance = canvasHitTolerance(event.currentTarget, CROSSHAIR_HIT_TOLERANCE_CSS_PX)
      setCprCursor(Math.abs(point.x - lineX) <= tolerance.x || Math.abs(point.y - lineY) <= tolerance.y ? 'grab' : 'default')
    }
  }

  const onCprPointerUp = () => {
    cprLocatorDraggingRef.current = null
    setCprCursor('default')
  }

  const onCrossPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget
    const point = canvasPoint(event)
    if (!pointPlacementMode) {
      const centerDistance = Math.hypot(point.x - canvas.width / 2, point.y - canvas.height / 2)
      const lineDistance = distanceToCrosshairLine(point, canvas, crossSectionLineAngleDeg)
      const tolerance = canvasHitTolerance(canvas, CROSSHAIR_HIT_TOLERANCE_CSS_PX)
      const lineTolerance = Math.max(tolerance.x, tolerance.y)
      if (centerDistance >= lineTolerance * 2 && lineDistance >= lineTolerance) {
        setCrossCursor('default')
        return
      }
      crossDragRef.current = {
        mode: centerDistance < lineTolerance * 2 ? 'position' : 'angle',
        x: point.x,
        y: point.y,
        selectedIndex,
        surfaceOffsetMm,
      }
      setCrossCursor('grabbing')
      canvas.setPointerCapture(event.pointerId)
      return
    }
    if (implantPointMode) return
    if (!selectedCrossPoint) return
    const basis = crossSectionBasis(curve, selectedIndex, series, selectedCrossPoint, crossSectionLineAngleDeg)
    if (!basis) return
    const step = crossSectionSizeMm / canvas.width
    const dx = (point.x - canvas.width / 2) * step
    const dy = (point.y - canvas.height / 2) * step
    const position = patientPointFromSection(basis, dx, dy)
    const sliceIndex = Math.round(patientToVoxel(position, series).z)
    if (!refineFocusedNervePoint(position, sliceIndex)) {
      addNervePoint(position, sliceIndex, selectedIndex)
    }
  }

  const onCrossPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const point = canvasPoint(event)
    if (!crossDragRef.current || pointPlacementMode) {
      if (!pointPlacementMode) {
        const centerDistance = Math.hypot(point.x - event.currentTarget.width / 2, point.y - event.currentTarget.height / 2)
        const lineDistance = distanceToCrosshairLine(point, event.currentTarget, crossSectionLineAngleDeg)
        const tolerance = canvasHitTolerance(event.currentTarget, CROSSHAIR_HIT_TOLERANCE_CSS_PX)
        const lineTolerance = Math.max(tolerance.x, tolerance.y)
        setCrossCursor(centerDistance < lineTolerance * 2 || lineDistance < lineTolerance ? 'grab' : 'default')
      } else {
        setCrossCursor('default')
      }
      return
    }
    if (crossDragRef.current.mode === 'angle') {
      setCrossSectionLineAngleDeg(crossLineAngleFromCanvasPoint(point, event.currentTarget))
    } else {
      const deltaX = point.x - crossDragRef.current.x
      const deltaY = point.y - crossDragRef.current.y
      const indexDelta = Math.round((deltaX / Math.max(1, event.currentTarget.width)) * curve.length * 0.5)
      setSelectedIndex(Math.max(0, Math.min(curve.length - 1, crossDragRef.current.selectedIndex + indexDelta)))
      setSurfaceOffsetMm(Math.max(-60, Math.min(60, crossDragRef.current.surfaceOffsetMm + (deltaY / Math.max(1, event.currentTarget.height)) * 30)))
    }
    setDirty(true)
  }

  const onCrossPointerUp = () => {
    crossDragRef.current = null
    setCrossCursor('default')
  }

  const undoCanal = () => {
    const previous = canalHistoryRef.current.pop()
    if (previous) {
      setCanals(previous)
      setCanalDirty(true)
    }
  }

  const clearActiveCanal = () => {
    updateCanals(current => ({ ...current, [activeCanalSide]: { ...current[activeCanalSide], points: [] } }))
  }

  const setActiveCanalRadius = (radius: number) => {
    updateCanals(current => ({
      ...current,
      [activeCanalSide]: {
        ...current[activeCanalSide],
        radius,
        points: current[activeCanalSide].points.map(point => ({ ...point, radius })),
      },
    }))
  }

  const saveCanals = async () => {
    if (!series?.id) return
    setCanalSaving(true)
    const currentCanals = copyCanals(canalsRef.current)
    try {
      const saved = await saveNerveCanalCaseState(window.electronAPI?.fs, series.id, {
        activeSide: activeCanalSide,
        currentSlice: axialIndex,
        canals: currentCanals,
        identity: canalCaseIdentity,
        revision: canalRevisionRef.current,
      })
      canalRevisionRef.current = Number(saved.revision) || canalRevisionRef.current
      // Carry the full canal data so 3D viewers can apply it immediately
      // without a storage round-trip.
      window.dispatchEvent(new CustomEvent('hhoyu:nerve-canal-case-saved', {
        detail: {
          seriesUid: series.id,
          canals: currentCanals,
          revision: canalRevisionRef.current,
          identity: canalCaseIdentity,
        },
      }))
      setCanalDirty(false)
      setCanalSaveInfo('神经管方案已保存到本机')
      onStatusChange('神经管方案已保存到本机')
    } catch (error: any) {
      onError(error.message || '神经管方案保存失败')
    } finally {
      setCanalSaving(false)
    }
  }

  const finishNervePointMode = async () => {
    if (!nervePointMode) return
    setNervePointMode(false)
    await saveCanals()
  }

  const addImplant = () => {
    const id = `implant-${Date.now()}`
    setImplants(current => [...current, {
      id,
      label: `植体 ${current.length + 1}`,
      entry: null,
      apex: null,
      diameter: 4,
      visible: true,
    }])
    setActiveImplantId(id)
    setImplantPointMode('entry')
    setImplantDirty(true)
  }

  const updateActiveImplant = (patch: Partial<Implant>) => {
    if (!activeImplantId) return
    setImplants(current => current.map(implant => implant.id === activeImplantId ? { ...implant, ...patch } : implant))
    setImplantDirty(true)
  }

  const removeActiveImplant = () => {
    if (!activeImplantId) return
    setImplants(current => {
      const next = current.filter(implant => implant.id !== activeImplantId)
      setActiveImplantId(next[0]?.id || '')
      return next
    })
    setImplantPointMode(null)
    setImplantDirty(true)
  }

  const saveImplants = async () => {
    if (!series?.id) return
    setImplantSaving(true)
    try {
      await saveImplantPlanCaseState(window.electronAPI?.fs, series.id, { implants, activeImplantId })
      setImplantDirty(false)
      setImplantSaveInfo('植体规划已保存到本机')
      onStatusChange('植体规划已保存到本机')
    } catch (error: any) {
      onError(error.message || '植体规划保存失败')
    } finally {
      setImplantSaving(false)
    }
  }

  if (!window.electronAPI?.imaging) {
    return <div className="flex-1 flex items-center justify-center bg-black text-sm text-gray-400">CBCT 影像处理仅在桌面端提供，请下载 Windows 桌面端。</div>
  }
  if (!series?.nativeHandleId) {
    return (
      <div className="flex-1 flex items-center justify-center bg-black px-6 text-center text-sm text-gray-400">
        请在左侧选择患者检查并双击加载 DICOM 数据。
      </div>
    )
  }
  // Volume guard: ensure geometry is valid before rendering CPR
  const geo = geometry(series)
  if (!geo || geo.dimensions.some(d => d <= 1)) {
    return (
      <div className="flex-1 flex items-center justify-center bg-black px-6 text-center text-sm text-gray-400">
        体数据几何信息不完整。请确认 DICOM 包含完整的 origin/spacing/direction。
      </div>
    )
  }

  return (
    <div className="relative flex-1 min-h-[680px] bg-black flex flex-col">
      <div className="px-3 py-2 border-b border-gray-800 flex items-center gap-3 text-xs text-gray-400">
        <span className="text-gray-200 font-medium">全景 / 植入</span>
        <span className="text-gray-600">|</span>
        <span className="truncate">{info || '正在初始化...'}</span>
        <span className="ml-auto whitespace-nowrap text-cyan-400">患者毫米坐标</span>
      </div>
      <div className="px-3 py-1.5 border-b border-gray-800 flex flex-wrap items-center gap-2 text-xs text-gray-400">
        <span>投影模式</span>
        <button type="button" onClick={() => { setProjectionMode('mip'); setDirty(true) }} className={`rounded px-2 py-1 ${projectionMode === 'mip' ? 'bg-cyan-700 text-white' : 'bg-gray-900 text-gray-400'}`}>MIP</button>
        <button type="button" onClick={() => { setProjectionMode('average'); setDirty(true) }} className={`rounded px-2 py-1 ${projectionMode === 'average' ? 'bg-cyan-700 text-white' : 'bg-gray-900 text-gray-400'}`}>平均投影</button>
        <span className="text-gray-700">|</span>
        <span>厚层宽度</span>
        <input type="range" min="1" max="80" step="1" value={slabWidth} onChange={event => { setSlabWidth(Number(event.target.value)); setDirty(true) }} className="w-48 accent-cyan-500" />
        <span className="tabular-nums text-cyan-400">{slabMm.toFixed(1)} mm</span>
        <button
          type="button"
          onClick={() => { setSlabWidth(2); setProjectionMode('average'); setDirty(true) }}
          className="rounded bg-cyan-900 px-2 py-1 text-cyan-100 hover:bg-cyan-800"
          title="切到极薄平均投影，便于滚轮前后扫出神经管"
        >
          神经管薄层
        </button>
        <span className="text-gray-700">|</span>
        <span className="text-amber-300" title="CPR 窗口滚轮 0.5 mm/步，Shift + 滚轮快速扫层">前后偏移 {surfaceOffsetMm.toFixed(1)} mm</span>
        <button type="button" onClick={() => { setSurfaceOffsetMm(0); setDirty(true) }} className="rounded bg-gray-900 px-2 py-1 text-gray-300">归零</button>
        <button type="button" onClick={undoControls} disabled={!controlHistoryRef.current.length} className="ml-auto rounded bg-gray-900 px-2 py-1 text-gray-300 disabled:opacity-35">撤销</button>
        <button type="button" onClick={resetControls} className="rounded bg-gray-900 px-2 py-1 text-gray-300">重置</button>
        <button type="button" onClick={saveControls} disabled={saving || !dirty} className="rounded bg-cyan-700 px-2 py-1 text-white disabled:opacity-35">{saving ? '保存中...' : '保存'}</button>
      </div>
      <div className="grid flex-1 min-h-0 grid-cols-[minmax(320px,0.82fr)_minmax(680px,1.7fr)] gap-px bg-gray-800">
        {/* ── Left column: axial + 3D preview (5:5) ── */}
        <div className="grid min-h-0 grid-rows-[1fr_1fr] gap-px bg-gray-800">
        <section className="min-h-0 min-w-0 bg-black flex flex-col">
          <h3 className="px-3 py-1.5 text-xs text-gray-300 border-b border-gray-800">轴位定位</h3>
          <div className="flex-1 overflow-auto flex items-center justify-center">
            <canvas ref={axialCanvasRef} onWheel={onAxialWheel} onPointerDown={onAxialPointerDown} onPointerMove={onAxialPointerMove} onPointerUp={onAxialPointerUp} onPointerCancel={onAxialPointerUp} onPointerLeave={onAxialPointerUp} onDoubleClick={handleAxialDoubleClick} className={`block max-w-full max-h-full touch-none ${axialCursor === 'grabbing' ? 'cursor-grabbing' : axialCursor === 'grab' ? 'cursor-grab' : 'cursor-default'}`} />
          </div>
          <div className="flex items-center gap-2 border-t border-gray-800 px-3 py-2 text-xs text-gray-400">
            <span>轴位层</span>
            <input type="range" min="0" max={maxAxialIndex} value={Math.min(axialIndex, maxAxialIndex)} onChange={event => { const v = Number(event.target.value); setAxialIndex(v); cachedAxialIndex = v; saveCachedAxialIndex(v); setDirty(true) }} className="min-w-0 flex-1 accent-cyan-500" />
            <span className="tabular-nums text-cyan-400">{axialIndex + 1}/{maxAxialIndex + 1}</span>
          </div>
        </section>
        {/* 3D preview (moved to left column, under axial) */}
        <section className="min-h-0 min-w-0 bg-black flex flex-col">
          <h3 className="px-3 py-1.5 text-xs text-gray-300 border-b border-gray-800">3D 预览</h3>
          <div className="flex-1 min-h-0">
            <PanoramicMiniVolumeViewer
              series={series}
              onStatusChange={onStatusChange}
              onError={onError}
              canals={canals}
            />
          </div>
        </section>
        </div>
        {/* ── Right column: CPR + cross-section (6:4) ── */}
        <div className="grid min-h-0 grid-rows-[1.5fr_1fr] gap-px bg-gray-800">
        <section className="min-h-0 min-w-0 bg-black flex flex-col">
          <h3 className="px-3 py-1.5 text-xs text-gray-300 border-b border-gray-800">牙弓 CPR</h3>
          <div className="flex-1 overflow-auto flex items-center justify-center">
            <div className="relative grid max-h-full max-w-full place-items-center">
              <canvas ref={cprCanvasRef} className="col-start-1 row-start-1 block max-h-full max-w-full" style={{ imageRendering: 'auto' }} />
              <canvas ref={cprOverlayCanvasRef} onWheel={onCprWheel} onPointerDown={onCprPointerDown} onDoubleClick={finishNervePointMode} onPointerMove={onCprPointerMove} onPointerUp={onCprPointerUp} onPointerCancel={onCprPointerUp} onPointerLeave={onCprPointerUp} className={`col-start-1 row-start-1 block max-h-full max-w-full touch-none ${cprCursor === 'grabbing' ? 'cursor-grabbing' : cprCursor === 'grab' ? 'cursor-grab' : 'cursor-default'}`} />
            </div>
          </div>
          <div className="border-t border-gray-800 px-3 py-1.5 text-xs text-gray-400">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-gray-300">神经管</span>
              {(['left', 'right'] as const).map(side => (
                <button key={side} type="button" onClick={() => setActiveCanalSide(side)}
                  className={`rounded px-2 py-1 ${activeCanalSide === side ? 'bg-blue-600 text-white' : 'bg-gray-900 text-gray-400'}`}>
                  {side === 'left' ? '左侧' : '右侧'} · {canals[side].points.length}
                </button>
              ))}
              <button type="button" onClick={() => { setImplantPointMode(null); setNervePointMode(value => !value) }}
                className={`rounded px-2 py-1 ${nervePointMode ? 'bg-amber-600 text-white' : 'bg-gray-900 text-amber-300'}`}>
                {nervePointMode ? '标记中 · 双击结束' : '开始标记'}
              </button>
              <span>半径</span>
              <input type="range" min="0.5" max="5" step="0.1" value={activeCanal.radius} onChange={event => setActiveCanalRadius(Number(event.target.value))} className="w-28 accent-blue-500" />
              <span className="tabular-nums text-blue-300">{activeCanal.radius.toFixed(1)} mm</span>
              <button type="button" disabled={!canalHistoryRef.current.length} onClick={undoCanal} className="rounded bg-gray-900 px-2 py-1 text-gray-300 disabled:opacity-35">撤销</button>
              <span className="text-gray-600">|</span>
              <button type="button"
                disabled={!curve.length || !selectedCrossPoint}
                onClick={() => {
                  if (!curve.length || !selectedCrossPoint) return
                  // Compute ROI box from current CPR crosshair position
                  const index = selectedIndex
                  const mid = curve[index]
                  const segment = curve.slice(Math.max(0, index - 3), Math.min(curve.length, index + 4))
                  const previous = segment[Math.max(0, segment.length > 1 ? 1 : 0)]
                  const next = segment[Math.min(segment.length - 1, segment.length > 1 ? segment.length - 2 : 0)]
                  const normalize = (value: WorldPoint, fallback: WorldPoint): WorldPoint => {
                    const length = Math.hypot(...value)
                    return length > 1e-6 ? value.map(component => component / length) as WorldPoint : fallback
                  }
                  const cross = (a: WorldPoint, b: WorldPoint): WorldPoint => [
                    a[1] * b[2] - a[2] * b[1],
                    a[2] * b[0] - a[0] * b[2],
                    a[0] * b[1] - a[1] * b[0],
                  ]
                  const tangent = normalize([next.x - previous.x, next.y - previous.y, next.z - previous.z], [1, 0, 0])
                  const direction = series?.metadata?.direction
                  const superior = normalize([
                    Number(direction?.[2]) || 0, Number(direction?.[5]) || 0, Number(direction?.[8]) || 1,
                  ], [0, 0, 1])
                  const normal = normalize(cross(superior, tangent), [0, 1, 0])
                  const binormal = normalize(cross(tangent, normal), superior)
                  const axesWorld: RoiAxesWorld = [tangent, normal, binormal]
                  const box: RoiBox = {
                    centerWorld: [mid.x, mid.y, mid.z],
                    halfSizeWorld: [12, 12, 8],
                    axesWorld,
                    source: 'cpr',
                  }
                  window.dispatchEvent(new CustomEvent('hhoyu:roi-update', { detail: { box, enabled: true, autoFocus: true } }))
                  setCprSelection(index, index, box)
                  console.info('[CPR Local Observe] roiBox committed', box)
                  window.dispatchEvent(new CustomEvent('hhoyu:open-volume-clipping', {
                    detail: { source: 'cpr-local-observe', roi: box },
                  }))
                }}
                className={`rounded px-2 py-1 text-xs font-medium ${
                        localInspectMode ? 'bg-green-600 text-white' : 'bg-gray-900 text-green-300 hover:bg-green-900'
                      }`}
                      title="以当前红色 CPR 定位线为中心生成 ROI，切换到内部观察 3D"
                    >{localInspectMode ? '局部观察中...' : '局部观察'}</button>
              <button type="button" disabled={!activeCanal.points.length} onClick={clearActiveCanal} className="rounded bg-red-950 px-2 py-1 text-red-300 disabled:opacity-35">清除</button>
              <button type="button" onClick={() => updateCanals(current => ({ ...current, [activeCanalSide]: { ...current[activeCanalSide], visible: !current[activeCanalSide].visible } }))} className="rounded bg-gray-900 px-2 py-1 text-gray-300">
                {activeCanal.visible ? '隐藏' : '显示'}
              </button>
              <button type="button" disabled={canalSaving || !canalDirty} onClick={saveCanals} className="rounded bg-blue-700 px-2 py-1 text-white disabled:opacity-35">{canalSaving ? '保存中...' : '保存'}</button>
              <span className={`ml-auto truncate ${canalDirty || nervePointMode ? 'text-amber-300' : 'text-gray-600'}`}>
                {nervePointMode ? '单击逐点标记，双击结束并自动保存' : (canalDirty ? '未保存' : canalSaveInfo)}
              </span>
            </div>
          </div>
        </section>
        <section className="min-h-0 min-w-0 bg-black flex flex-col">
          <h3 className="px-3 py-1.5 text-xs text-gray-300 border-b border-gray-800">沿牙弓横断面 · {selectedIndex + 1}/{curve.length || CURVE_POINT_COUNT}</h3>
          <div className="grid flex-1 min-h-0 grid-cols-3 gap-px bg-gray-800">
            <div className="relative min-w-0 bg-black flex items-center justify-center overflow-hidden">
              <span className="absolute left-2 top-2 z-10 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-gray-400">前一断面</span>
              <canvas ref={element => { crossPreviewCanvasRefs.current[0] = element }} className="block max-w-full max-h-full opacity-80" />
            </div>
            <div className="relative min-w-0 bg-black flex items-center justify-center overflow-hidden ring-1 ring-red-800/80">
              <span className="absolute left-2 top-2 z-10 rounded bg-red-950/80 px-1.5 py-0.5 text-[10px] text-red-100">当前 · 可操作</span>
              <div className="relative grid max-h-full max-w-full place-items-center">
                <canvas ref={crossCanvasRef} className="col-start-1 row-start-1 block max-h-full max-w-full" />
                <canvas ref={crossOverlayCanvasRef} onWheel={onCrossWheel} onPointerDown={onCrossPointerDown} onDoubleClick={e => { if (nervePointMode) finishNervePointMode(); else setCrossSectionLineAngleDeg(0) }} onPointerMove={onCrossPointerMove} onPointerUp={onCrossPointerUp} onPointerCancel={onCrossPointerUp} onPointerLeave={onCrossPointerUp} className={`col-start-1 row-start-1 block max-h-full max-w-full touch-none ${crossCursor === 'grabbing' ? 'cursor-grabbing' : crossCursor === 'grab' ? 'cursor-grab' : 'cursor-default'}`} />
              </div>
            </div>
            <div className="relative min-w-0 bg-black flex items-center justify-center overflow-hidden">
              <span className="absolute left-2 top-2 z-10 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-gray-400">后一断面</span>
              <canvas ref={element => { crossPreviewCanvasRefs.current[1] = element }} className="block max-w-full max-h-full opacity-80" />
            </div>
          </div>
          <div className="grid gap-3 border-t border-gray-800 px-3 py-2 text-xs text-gray-400">
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1">范围
                <select value={crossSectionSizeMm} onChange={event => { setCrossSectionSizeMm(Number(event.target.value)); setDirty(true) }} className="rounded border border-gray-700 bg-gray-900 px-1 py-1 text-gray-200">
                  {[40, 60, 80, 100].map(value => <option key={value} value={value}>{value} mm</option>)}
                </select>
              </label>
              <label className="flex items-center gap-1">分辨率
                <select value={crossSectionOutputPx} onChange={event => { setCrossSectionOutputPx(Number(event.target.value)); setDirty(true) }} className="rounded border border-gray-700 bg-gray-900 px-1 py-1 text-gray-200">
                  {[256, 320, 400, 512].map(value => <option key={value} value={value}>{value} px</option>)}
                </select>
              </label>
              <label className="flex items-center gap-1">窗位
                <input type="number" value={crossSectionWindowCenter} onChange={event => { setCrossSectionWindowCenter(Number(event.target.value) || 0); setDirty(true) }} className="w-16 rounded border border-gray-700 bg-gray-900 px-1 py-1 text-gray-200" />
              </label>
              <label className="flex items-center gap-1">窗宽
                <input type="number" min="1" value={crossSectionWindowWidth} onChange={event => { setCrossSectionWindowWidth(Math.max(1, Number(event.target.value) || 1)); setDirty(true) }} className="w-16 rounded border border-gray-700 bg-gray-900 px-1 py-1 text-gray-200" />
              </label>
              <span className="tabular-nums text-red-300">断层角度 {crossSectionLineAngleDeg.toFixed(1)}°</span>
              <button type="button" onClick={() => { setCrossSectionLineAngleDeg(0); setDirty(true) }} className="rounded bg-gray-900 px-2 py-1 text-gray-300 hover:bg-gray-800">归零</button>
              <span className="ml-auto text-amber-300">前后 {surfaceOffsetMm.toFixed(1)} mm</span>
            </div>
          </div>
        </section>
        </div>
      </div>
      <div className="px-4 py-2 border-t border-gray-800 text-xs text-gray-500">
        当前为人工辅助流程：{proposalInfo || '正在生成牙弓初选'}。初始牙弓曲线必须由医生复核并拖动修正，不能直接作为临床结论。
        <span className="ml-3 text-gray-400">神经管叠加：红色粗管 · 半透明外圈 · 读取本机已保存方案</span>
        <span className={`ml-3 ${dirty ? 'text-amber-400' : 'text-emerald-400'}`}>{dirty ? '有未保存修改' : saveInfo}</span>
      </div>
      {loading && <div className="absolute inset-0 flex items-center justify-center bg-black/45 text-sm text-gray-200">正在刷新牙弓 CPR...</div>}
    </div>
  )
}
