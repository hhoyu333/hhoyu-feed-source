import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { loadCprCaseState, saveCprCaseState } from '../../services/dicom/cprCaseState'
import { loadNerveCanalCaseState, saveNerveCanalCaseState } from '../../services/dicom/nerveCanalCaseState'
import { loadImplantPlanCaseState, saveImplantPlanCaseState } from '../../services/dicom/implantPlanCaseState'
import { initializeRuntime } from './CornerstoneDicomViewer'
import { applyCbctRenderingStyle, resetCbctCameraToFront } from './cbctVolumeRendering'
import {
  canvasHitTolerance,
  curveCanvasX,
  curveLengthMm,
  imageToScreenPoint,
  screenToImagePoint,
} from './panoramicGeometry'

type Point3D = { x: number; y: number; z: number }
type NativeSlice = { pixelData?: any; pixel_data?: any; width: number; height: number }
type Series = {
  id?: string
  nativeHandleId?: string
  slices?: Array<{ fileId: string; fileUrl: string }>
  metadata?: {
    rows?: number
    cols?: number
    sliceCount?: number
    pixelSpacing?: number[]
    sliceThickness?: number
    origin?: number[]
    direction?: number[]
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
type Implant = { id: string; label: string; entry: Point3D | null; apex: Point3D | null; diameter: number; visible: boolean }
type ImplantClearance = { distance: number; side: 'left' | 'right'; warning: boolean } | null
type CrossDragState = { mode: 'angle' | 'position'; x: number; y: number; selectedIndex: number; surfaceOffsetMm: number } | null
type CprDragMode = 'vertical' | 'horizontal' | 'both' | null

const BONE_CENTER = 400
const BONE_WIDTH = 2000
const CURVE_POINT_COUNT = 161
const CONTROL_POINT_COUNT = 9
const CPR_OFFSET_WHEEL_STEP_MM = 0.5
const CPR_OFFSET_FAST_MULTIPLIER = 5
const CROSSHAIR_HIT_TOLERANCE_CSS_PX = 6
const CONTROL_POINT_HIT_TOLERANCE_CSS_PX = 10
const CROSS_SECTION_PRESETS = [
  { id: 'bone', label: '骨窗', center: 400, width: 2000 },
  { id: 'nerve', label: '神经管', center: 200, width: 1200 },
  { id: 'implant', label: '高密度植体', center: 800, width: 3000 },
]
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

function invert3x3(m: number[]) {
  const det = m[0] * (m[4] * m[8] - m[5] * m[7])
    - m[1] * (m[3] * m[8] - m[5] * m[6])
    + m[2] * (m[3] * m[7] - m[4] * m[6])
  if (Math.abs(det) < 1e-12) return null
  const s = 1 / det
  return [
    (m[4] * m[8] - m[5] * m[7]) * s, (m[2] * m[7] - m[1] * m[8]) * s, (m[1] * m[5] - m[2] * m[4]) * s,
    (m[5] * m[6] - m[3] * m[8]) * s, (m[0] * m[8] - m[2] * m[6]) * s, (m[2] * m[3] - m[0] * m[5]) * s,
    (m[3] * m[7] - m[4] * m[6]) * s, (m[1] * m[6] - m[0] * m[7]) * s, (m[0] * m[4] - m[1] * m[3]) * s,
  ]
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
  series: Series
): { dx: number; dy: number } | null {
  const { origin, spacing } = geometry(series)
  // Search window: ±80 voxels step 8, ±15° rotation, ±20% scaling
  let bestScore = 0, bestDx = 0, bestDy = 0, bestAngle = 0, bestScale = 1
  // Get center of controls for rotation/scaling pivot
  let pivotCx = 0, pivotCy = 0
  for (const c of controls) { pivotCx += c.x; pivotCy += c.y }
  pivotCx /= controls.length; pivotCy /= controls.length
  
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
  return {
    origin: series?.metadata?.origin || [0, 0, 0],
    direction: series?.metadata?.direction || [1, 0, 0, 0, 1, 0, 0, 0, 1],
    spacing: [
      series?.metadata?.pixelSpacing?.[0] || 1,
      series?.metadata?.pixelSpacing?.[1] || 1,
      series?.metadata?.sliceThickness || 1,
    ],
  }
}

function patientToVoxel(point: Point3D, series: Series): Point3D {
  const { origin, direction, spacing } = geometry(series)
  const inverse = invert3x3(direction)
  if (!inverse) return { x: 0, y: 0, z: 0 }
  const offset = [point.x - origin[0], point.y - origin[1], point.z - origin[2]]
  return {
    x: (inverse[0] * offset[0] + inverse[1] * offset[1] + inverse[2] * offset[2]) / spacing[0],
    y: (inverse[3] * offset[0] + inverse[4] * offset[1] + inverse[5] * offset[2]) / spacing[1],
    z: (inverse[6] * offset[0] + inverse[7] * offset[1] + inverse[8] * offset[2]) / spacing[2],
  }
}

function voxelToPatient(point: Point3D, series: Series): Point3D {
  const { origin, direction, spacing } = geometry(series)
  const scaled = [point.x * spacing[0], point.y * spacing[1], point.z * spacing[2]]
  return {
    x: origin[0] + direction[0] * scaled[0] + direction[1] * scaled[1] + direction[2] * scaled[2],
    y: origin[1] + direction[3] * scaled[0] + direction[4] * scaled[1] + direction[5] * scaled[2],
    z: origin[2] + direction[6] * scaled[0] + direction[7] * scaled[1] + direction[8] * scaled[2],
  }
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

function crossSectionBasis(curve: Point3D[], selectedIndex: number) {
  if (curve.length < 2) return null
  const previous = curve[Math.max(0, selectedIndex - 1)]
  const next = curve[Math.min(curve.length - 1, selectedIndex + 1)]
  const raw = { x: next.x - previous.x, y: next.y - previous.y, z: next.z - previous.z }
  const length = Math.hypot(raw.x, raw.y, raw.z)
  if (length < 1e-10) return null
  const normal = { x: raw.x / length, y: raw.y / length, z: raw.z / length }
  const superior = { x: -normal.z * normal.x, y: -normal.z * normal.y, z: 1 - normal.z * normal.z }
  const superiorLength = Math.hypot(superior.x, superior.y, superior.z)
  if (superiorLength < 1e-10) return null
  const up = { x: superior.x / superiorLength, y: superior.y / superiorLength, z: superior.z / superiorLength }
  const u = {
    x: normal.y * up.z - normal.z * up.y,
    y: normal.z * up.x - normal.x * up.z,
    z: normal.x * up.y - normal.y * up.x,
  }
  const v = { x: -up.x, y: -up.y, z: -up.z }
  return { normal, u, v }
}

function offsetCurvePoint(curve: Point3D[], selectedIndex: number, surfaceOffsetMm: number) {
  const point = curve[selectedIndex]
  if (!point) return null
  const previous = curve[Math.max(0, selectedIndex - 1)] || point
  const next = curve[Math.min(curve.length - 1, selectedIndex + 1)] || point
  const tangentX = next.x - previous.x
  const tangentY = next.y - previous.y
  const tangentLength = Math.max(1e-12, Math.hypot(tangentX, tangentY))
  return {
    x: point.x + (-tangentY / tangentLength) * surfaceOffsetMm,
    y: point.y + (tangentX / tangentLength) * surfaceOffsetMm,
    z: point.z,
  }
}

function cprCanvasY(point: Point3D, series: Series, sliceCount: number, height: number) {
  const voxel = patientToVoxel(point, series)
  return cprCanvasYFromSliceIndex(voxel.z, series, sliceCount, height)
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

function cprCanvasYFromSliceIndex(sliceIndex: number, series: Series, sliceCount: number, height: number) {
  const displayZ = cprDisplayIndexFromSliceIndex(sliceIndex, series, sliceCount)
  return displayZ * (height - 1) / Math.max(1, sliceCount - 1)
}

function patientFromCprCanvasPoint(canvasPoint: { x: number; y: number }, canvas: HTMLCanvasElement, curve: Point3D[], series: Series, sliceCount: number, surfaceOffsetMm: number) {
  if (!curve.length || !sliceCount) return null
  const index = Math.max(0, Math.min(curve.length - 1, Math.round(canvasPoint.x * (curve.length - 1) / Math.max(1, canvas.width - 1))))
  const previous = curve[Math.max(0, index - 1)]
  const next = curve[Math.min(curve.length - 1, index + 1)]
  const tangentX = next.x - previous.x
  const tangentY = next.y - previous.y
  const tangentLength = Math.max(1e-12, Math.hypot(tangentX, tangentY))
  const offsetPatient = {
    x: curve[index].x + (-tangentY / tangentLength) * surfaceOffsetMm,
    y: curve[index].y + (tangentX / tangentLength) * surfaceOffsetMm,
    z: curve[index].z,
  }
  const offsetVoxel = patientToVoxel(offsetPatient, series)
  const displayZ = canvasPoint.y * Math.max(0, sliceCount - 1) / Math.max(1, canvas.height - 1)
  const voxelZ = sliceIndexFromCprDisplayIndex(displayZ, series, sliceCount)
  return {
    point: voxelToPatient({ ...offsetVoxel, z: voxelZ }, series),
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
  ctx.strokeStyle = 'rgba(255, 30, 30, 0.25)'
  ctx.lineWidth = Math.max(7, diameterPx + 6)
  ctx.stroke()
  trace()
  ctx.strokeStyle = 'rgba(255, 35, 35, 0.92)'
  ctx.lineWidth = Math.max(3, diameterPx)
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

function PanoramicMiniVolumeViewer({ series, onError }: Props) {
  const uid = useId().replace(/:/g, '')
  const elementRef = useRef<HTMLDivElement | null>(null)
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const imageIds = useMemo(() => (series?.slices || []).map(slice => {
    const url = new URL(slice.fileUrl, window.location.origin).toString()
    return `wadouri:${url}`
  }), [series])

  useEffect(() => {
    const element = elementRef.current
    if (!element || imageIds.length < 2) {
      setReady(false)
      setError('')
      return
    }

    let disposed = false
    let resizeObserver: ResizeObserver | null = null
    let renderingEngine: any = null
    let toolGroup: any = null
    let coreRuntime: typeof import('@cornerstonejs/core') | null = null
    let captureImageLoadFailure: ((event: Event) => void) | null = null
    const renderingEngineId = `panoramic-mini-3d-rendering-${uid}`
    const viewportId = `panoramic-mini-3d-${uid}`
    const toolGroupId = `panoramic-mini-3d-tools-${uid}`
    const volumeId = `cornerstoneStreamingImageVolume:panoramic-mini-3d-${series?.id || uid}-${uid}`
    let lastProgress = -1
    let firstImageLoadFailure = ''

    setLoading(true)
    setReady(false)
    setProgress(0)
    setError('')

    initializeRuntime().then(async ({ core, tools }) => {
      if (disposed) return
      coreRuntime = core
      const volumeImageIds = new Set(imageIds)
      captureImageLoadFailure = (event: Event) => {
        const detail = (event as CustomEvent).detail
        if (firstImageLoadFailure || !volumeImageIds.has(detail?.imageId)) return
        const reason = detail?.error?.error || detail?.error
        firstImageLoadFailure = reason?.message || reason?.statusText || String(reason || '未知客户端加载错误')
      }
      core.eventTarget.addEventListener(core.Enums.Events.IMAGE_LOAD_FAILED, captureImageLoadFailure)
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

      await core.imageLoader.loadAndCacheImage(imageIds[Math.floor(imageIds.length / 2)])
      const volume = await core.volumeLoader.createAndCacheVolume(volumeId, { imageIds })
      await core.setVolumesForViewports(renderingEngine, [{ volumeId }], [viewportId])
      const viewport = renderingEngine.getViewport(viewportId)
      viewport.setProperties({ preset: 'CT-Bone' })
      applyCbctRenderingStyle(viewport, 'clinical', 'balanced')
      resetCbctCameraToFront(viewport)
      viewport.render()

      resizeObserver = new ResizeObserver(() => renderingEngine?.resize(true, true))
      resizeObserver.observe(element)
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
        }
      })
    }).catch(reason => {
      if (disposed) return
      const message = reason?.message || '小 3D 预览初始化失败'
      setError(message)
      setLoading(false)
      onError(message)
    })

    return () => {
      disposed = true
      resizeObserver?.disconnect()
      if (captureImageLoadFailure && coreRuntime) {
        coreRuntime.eventTarget.removeEventListener(coreRuntime.Enums.Events.IMAGE_LOAD_FAILED, captureImageLoadFailure)
      }
      if (toolGroup) {
        import('@cornerstonejs/tools').then(tools => tools.ToolGroupManager.destroyToolGroup(toolGroupId)).catch(() => {})
      }
      renderingEngine?.destroy()
      // 竞态修复：purgeVolumeCache 可能已清除，检查存在性
      try { if (coreRuntime?.cache.getVolumeLoadObject(volumeId)) coreRuntime.cache.removeVolumeLoadObject(volumeId) } catch {}
    }
  }, [imageIds, onError, series?.id, uid])

  return (
    <div className="relative h-full min-h-0 bg-black">
      <div ref={elementRef} onContextMenu={event => event.preventDefault()} className="absolute inset-0" />
      <div className="pointer-events-none absolute left-2 top-2 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-amber-200">
        3D 预览 · 旋转查看
      </div>
      {loading && (
        <div className="absolute bottom-3 left-3 right-3 rounded border border-amber-900/60 bg-black/75 px-2 py-1.5 text-[10px] text-amber-200">
          3D 载入 {progress}%
        </div>
      )}
      {ready && (
        <div className="pointer-events-none absolute bottom-3 left-3 rounded bg-black/65 px-2 py-1 text-[10px] text-gray-300">
          左键旋转 · 滚轮缩放 · 中键平移
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/75 px-5 text-center text-[11px] leading-relaxed text-gray-400">
          小 3D 预览不可用：{error}
        </div>
      )}
    </div>
  )
}

export default function PanoramicViewer({ series, onStatusChange, onError }: Props) {
  const axialCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const cprCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const crossCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const crossPreviewCanvasRefs = useRef<Array<HTMLCanvasElement | null>>([])
  const draggingRef = useRef<number | null>(null)
  const axialLocatorDraggingRef = useRef(false)
  const cprLocatorDraggingRef = useRef<CprDragMode>(null)
  const crossDragRef = useRef<CrossDragState>(null)
  const requestRef = useRef({ cpr: 0, cross: 0, crossPreview: 0 })
  const initialControlsRef = useRef<Point3D[]>([])
  const controlHistoryRef = useRef<Point3D[][]>([])
  const canalHistoryRef = useRef<Canals[]>([])
  const pendingCenteringRef = useRef(false)
  const controlsRef = useRef<Point3D[]>([])
  const [loading, setLoading] = useState(true)
  const [projectionMode, setProjectionMode] = useState<'mip' | 'average'>('mip')
  const [slabWidth, setSlabWidth] = useState(8)
  const [surfaceOffsetMm, setSurfaceOffsetMm] = useState(0)
  const [axialIndex, setAxialIndex] = useState(0)
  const [controls, setControls] = useState<Point3D[]>([])
  // Keep ref in sync for async access (arch template matching)
  useEffect(() => { controlsRef.current = controls }, [controls])
  const [axialSlice, setAxialSlice] = useState<NativeSlice | null>(null)
  const [crossSlice, setCrossSlice] = useState<NativeSlice | null>(null)
  const [crossPreviewSlices, setCrossPreviewSlices] = useState<Array<NativeSlice | null>>([null, null])
  const [cprData, setCprData] = useState<Uint8ClampedArray | null>(null)
  const [cprDims, setCprDims] = useState({ width: 0, height: 0 })
  const [selectedIndex, setSelectedIndex] = useState(Math.floor(CURVE_POINT_COUNT / 2))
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
  const [activeCanalSide, setActiveCanalSide] = useState<'left' | 'right'>('left')
  const [nervePointMode, setNervePointMode] = useState(false)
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
  const selectedOffsetPoint = useMemo(() => offsetCurvePoint(curve, selectedIndex, surfaceOffsetMm), [curve, selectedIndex, surfaceOffsetMm])
  const selectedCrossPoint = useMemo(() => {
    if (!selectedOffsetPoint) return null
    const voxel = patientToVoxel(selectedOffsetPoint, series)
    return voxelToPatient({ ...voxel, z: axialIndex }, series)
  }, [axialIndex, selectedOffsetPoint, series])
  const activeImplant = implants.find(implant => implant.id === activeImplantId) || null
  const activeCanal = canals[activeCanalSide]
  const pointPlacementMode = nervePointMode || !!implantPointMode
  const slabMm = slabWidth * Math.min(...geometry(series).spacing.slice(0, 2))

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
    let disposed = false
    const load = () => loadNerveCanalCaseState(window.electronAPI?.fs, series?.id)
      .then(saved => {
        if (disposed) return
        setCanals(saved?.canals || EMPTY_CANALS)
        setActiveCanalSide(saved?.activeSide || 'left')
        setCanalSaveInfo(saved ? '已恢复本机保存的神经管方案' : '')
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
  }, [series?.id])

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
    Promise.all(implants.map(async implant => {
      const axis = sampleAxis(implant)
      if (!axis.length) return [implant.id, null] as const
      let best: ImplantClearance = null
      for (const side of ['left', 'right'] as const) {
        const canal = canals[side]
        if (!canal.points.length) continue
        const interpolatedPoints = canalCurves[side].map(point => point.position)
        for (const point of axis) {
          const result = await api.distanceToCanal(point, { side, points: canal.points, interpolatedPoints }, 2)
          const distance = Math.max(0, Number(result?.distance || 0) - implant.diameter / 2)
          if (!best || distance < best.distance) best = { distance, side, warning: distance < 2 }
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
      setAxialIndex(Math.max(0, Math.min(maxAxialIndex, saved?.axialIndex ?? initialZ)))
      console.log('[DEBUG] arch info:', JSON.stringify({ proposalMethod: arch?.proposalMethod, confidence: arch?.confidence, points: arch?.points?.length, saved: !!saved, assisted }))
      // 骨密度辅助定位：无已保存方案时，用模板匹配精修牙弓位置
      if (!saved && api) {
        try {
          console.log('[DEBUG] Starting bone density centering, initialZ=', initialZ, 'controls count=', restoredControls.length)
          const slice = await api.getSlice(series.nativeHandleId!, 'axial', initialZ)
          console.log('[DEBUG] getSlice result:', slice ? `w=${slice.width} h=${slice.height}` : 'null')
          if (!disposed && slice?.width && slice?.height) {
            const offset = findBestArchOffset(slice, restoredControls, series)
            console.log('[DEBUG] findBestArchOffset result:', JSON.stringify(offset))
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
      api.panoramicCompute(series.nativeHandleId!, curve, slabWidth, sliceCount, projectionMode, surfaceOffsetMm, crossSectionLineAngleDeg).then(panoramic => {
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
    if (!api || !series?.nativeHandleId || !selectedCrossPoint || curve.length < 2) return
    const request = ++requestRef.current.cross
    const previous = curve[Math.max(0, selectedIndex - 1)]
    const next = curve[Math.min(curve.length - 1, selectedIndex + 1)]
    const normal = { x: next.x - previous.x, y: next.y - previous.y, z: next.z - previous.z }
    api.getArbitrarySlice(series.nativeHandleId, selectedCrossPoint, normal, crossSectionSizeMm, crossSectionOutputPx).then(slice => {
      if (request === requestRef.current.cross) setCrossSlice(slice)
    }).catch(error => onError(error.message || '横断面生成失败'))
  }, [curve, selectedIndex, selectedCrossPoint, series?.nativeHandleId, crossSectionSizeMm, crossSectionOutputPx])

  useEffect(() => {
    const api = window.electronAPI?.imaging
    if (!api || !series?.nativeHandleId || curve.length < 2) {
      setCrossPreviewSlices([null, null])
      return
    }
    const request = ++requestRef.current.crossPreview
    const previewStep = Math.max(1, Math.round(curve.length / 60))
    const previewIndexes = [
      Math.max(0, selectedIndex - previewStep),
      Math.min(curve.length - 1, selectedIndex + previewStep),
    ]
    Promise.all(previewIndexes.map(index => {
      const point = offsetCurvePoint(curve, index, surfaceOffsetMm)
      const previous = curve[Math.max(0, index - 1)]
      const next = curve[Math.min(curve.length - 1, index + 1)]
      const normal = { x: next.x - previous.x, y: next.y - previous.y, z: next.z - previous.z }
      return point
        ? api.getArbitrarySlice(series.nativeHandleId!, point, normal, crossSectionSizeMm, crossSectionOutputPx).catch(() => null)
        : Promise.resolve(null)
    })).then(slices => {
      if (request === requestRef.current.crossPreview) setCrossPreviewSlices(slices)
    }).catch(() => {
      if (request === requestRef.current.crossPreview) setCrossPreviewSlices([null, null])
    })
  }, [curve, selectedIndex, series?.nativeHandleId, surfaceOffsetMm, crossSectionSizeMm, crossSectionOutputPx])

  useEffect(() => {
    drawRgba(cprCanvasRef.current, cprData, cprDims.width, cprDims.height)
    const canvas = cprCanvasRef.current
    if (!canvas || !cprDims.width || curve.length < 2) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const x = selectedIndex * (canvas.width - 1) / Math.max(1, curve.length - 1)
    const y = cprCanvasYFromSliceIndex(axialIndex, series, sliceCount, canvas.height)
    ctx.strokeStyle = '#ef4444'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, canvas.height)
    ctx.moveTo(0, y)
    ctx.lineTo(canvas.width, y)
    ctx.stroke()
    ;(['left', 'right'] as const).forEach(side => {
      if (!canals[side].visible) return
      const points = canalCurves[side].map(point => ({
        x: curveCanvasX(curve, point.position, canvas.width),
        y: cprCanvasY(point.position, series, sliceCount, canvas.height),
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
      ctx.moveTo(curveCanvasX(curve, implant.entry!, canvas.width), cprCanvasY(implant.entry!, series, sliceCount, canvas.height))
      ctx.lineTo(curveCanvasX(curve, implant.apex!, canvas.width), cprCanvasY(implant.apex!, series, sliceCount, canvas.height))
      ctx.stroke()
    })
  }, [axialIndex, canalCurves, canals, cprData, cprDims, curve, implantClearances, implants, selectedIndex, series, sliceCount])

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
      ctx.strokeStyle = '#ef4444'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(voxel.x, 0)
      ctx.lineTo(voxel.x, canvas.height)
      ctx.moveTo(0, voxel.y)
      ctx.lineTo(canvas.width, voxel.y)
      ctx.stroke()
      ctx.beginPath()
      ctx.strokeStyle = '#ef4444'
      ctx.lineWidth = 3
      ctx.arc(voxel.x, voxel.y, 10, 0, Math.PI * 2)
      ctx.stroke()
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
    drawWindowedSlice(crossCanvasRef.current, crossSlice, crossSectionWindowCenter, crossSectionWindowWidth)
    const canvas = crossCanvasRef.current
    if (!canvas || !crossSlice) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const angle = crossSectionLineAngleDeg * Math.PI / 180
    const center = { x: canvas.width / 2, y: canvas.height / 2 }
    const length = Math.hypot(canvas.width, canvas.height)
    const vertical = { x: Math.sin(angle), y: -Math.cos(angle) }
    const horizontal = { x: Math.cos(angle), y: Math.sin(angle) }
    ctx.strokeStyle = '#ef4444'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(center.x - vertical.x * length, center.y - vertical.y * length)
    ctx.lineTo(center.x + vertical.x * length, center.y + vertical.y * length)
    ctx.moveTo(center.x - horizontal.x * length, center.y - horizontal.y * length)
    ctx.lineTo(center.x + horizontal.x * length, center.y + horizontal.y * length)
    ctx.stroke()
    const basis = crossSectionBasis(curve, selectedIndex)
    if (!basis || !selectedCrossPoint) return
    const step = crossSectionSizeMm / canvas.width
    ;(['left', 'right'] as const).forEach(side => {
      if (!canals[side].visible) return
      let nearest: CanalPoint | null = null
      let planeDistance = Number.POSITIVE_INFINITY
      canalCurves[side].forEach(point => {
        const delta = {
          x: point.position.x - selectedCrossPoint.x,
          y: point.position.y - selectedCrossPoint.y,
          z: point.position.z - selectedCrossPoint.z,
        }
        const distance = Math.abs(delta.x * basis.normal.x + delta.y * basis.normal.y + delta.z * basis.normal.z)
        if (distance < planeDistance) { nearest = point; planeDistance = distance }
      })
      if (!nearest || planeDistance > Math.max(1, nearest.radius)) return
      const delta = {
        x: nearest.position.x - selectedCrossPoint.x,
        y: nearest.position.y - selectedCrossPoint.y,
        z: nearest.position.z - selectedCrossPoint.z,
      }
      const x = canvas.width / 2 + (delta.x * basis.u.x + delta.y * basis.u.y + delta.z * basis.u.z) / step
      const y = canvas.height / 2 + (delta.x * basis.v.x + delta.y * basis.v.y + delta.z * basis.v.z) / step
      const radiusPx = Math.max(3, nearest.radius / step)
      ctx.beginPath()
      ctx.fillStyle = 'rgba(255, 30, 30, 0.22)'
      ctx.arc(x, y, radiusPx + 3, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.fillStyle = 'rgba(255, 35, 35, 0.88)'
      ctx.arc(x, y, radiusPx, 0, Math.PI * 2)
      ctx.fill()
    })
    implants.filter(implant => implant.visible && implant.entry && implant.apex).forEach(implant => {
      const points = [implant.entry!, implant.apex!].map(point => {
        const delta = { x: point.x - selectedCrossPoint.x, y: point.y - selectedCrossPoint.y, z: point.z - selectedCrossPoint.z }
        return {
          x: canvas.width / 2 + (delta.x * basis.u.x + delta.y * basis.u.y + delta.z * basis.u.z) / step,
          y: canvas.height / 2 + (delta.x * basis.v.x + delta.y * basis.v.y + delta.z * basis.v.z) / step,
          plane: Math.abs(delta.x * basis.normal.x + delta.y * basis.normal.y + delta.z * basis.normal.z),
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
  }, [canalCurves, canals, crossSectionLineAngleDeg, crossSectionSizeMm, crossSectionWindowCenter, crossSectionWindowWidth, crossSlice, curve, implantClearances, implants, selectedIndex, selectedCrossPoint])

  useEffect(() => {
    crossPreviewSlices.forEach((slice, index) => {
      drawWindowedSlice(crossPreviewCanvasRefs.current[index], slice, crossSectionWindowCenter, crossSectionWindowWidth)
    })
  }, [crossPreviewSlices, crossSectionWindowCenter, crossSectionWindowWidth])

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
  }, [curve, series])

  const updateCanals = useCallback((mutate: (current: Canals) => Canals) => {
    setCanals(current => {
      canalHistoryRef.current.push(copyCanals(current))
      return mutate(copyCanals(current))
    })
    setCanalDirty(true)
    setCanalSaveInfo('')
  }, [])

  const addNervePoint = useCallback((position: Point3D, sliceIndex: number) => {
    updateCanals(current => {
      const canal = current[activeCanalSide]
      canal.points.push({ position, sliceIndex, radius: canal.radius })
      canal.points.sort((a, b) => archPosition(curve, a.position) - archPosition(curve, b.position))
      return current
    })
  }, [activeCanalSide, curve, updateCanals])

  const changeAxialIndex = useCallback((delta: number) => {
    if (!delta) return
    setAxialIndex(current => Math.max(0, Math.min(maxAxialIndex, current + delta)))
    setDirty(true)
  }, [maxAxialIndex])

  const changeSelectedIndex = useCallback((delta: number) => {
    if (!delta || !curve.length) return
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
    setAxialCursor('default')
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
    const curveIndex = Math.max(0, Math.min(curve.length - 1, Math.round(point.x * (curve.length - 1) / Math.max(1, event.currentTarget.width - 1))))
    const displayIndex = point.y * Math.max(0, sliceCount - 1) / Math.max(1, event.currentTarget.height - 1)
    const nextAxialIndex = Math.max(0, Math.min(maxAxialIndex, Math.round(sliceIndexFromCprDisplayIndex(displayIndex, series, sliceCount))))
    if (nervePointMode) {
      const placed = patientFromCprCanvasPoint(point, event.currentTarget, curve, series, sliceCount, surfaceOffsetMm)
      if (placed) {
        addNervePoint(placed.point, placed.sliceIndex)
      }
      return
    }
    if (implantPointMode) return
    const lineX = selectedIndex * (event.currentTarget.width - 1) / Math.max(1, curve.length - 1)
    const lineY = cprCanvasYFromSliceIndex(axialIndex, series, sliceCount, event.currentTarget.height)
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
      const curveIndex = Math.max(0, Math.min(curve.length - 1, Math.round(point.x * (curve.length - 1) / Math.max(1, event.currentTarget.width - 1))))
      const displayIndex = point.y * Math.max(0, sliceCount - 1) / Math.max(1, event.currentTarget.height - 1)
      const nextAxialIndex = Math.max(0, Math.min(maxAxialIndex, Math.round(sliceIndexFromCprDisplayIndex(displayIndex, series, sliceCount))))
      if (cprLocatorDraggingRef.current !== 'horizontal') setSelectedIndex(curveIndex)
      if (cprLocatorDraggingRef.current !== 'vertical') setAxialIndex(nextAxialIndex)
      setDirty(true)
      return
    }
    if (pointPlacementMode) {
      setCprCursor('default')
    } else if (curve.length) {
      const lineX = selectedIndex * (event.currentTarget.width - 1) / Math.max(1, curve.length - 1)
      const lineY = cprCanvasYFromSliceIndex(axialIndex, series, sliceCount, event.currentTarget.height)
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
    const basis = crossSectionBasis(curve, selectedIndex)
    if (!basis) return
    const step = crossSectionSizeMm / canvas.width
    const dx = (point.x - canvas.width / 2) * step
    const dy = (point.y - canvas.height / 2) * step
    const position = {
      x: selectedCrossPoint.x + dx * basis.u.x + dy * basis.v.x,
      y: selectedCrossPoint.y + dx * basis.u.y + dy * basis.v.y,
      z: selectedCrossPoint.z + dx * basis.u.z + dy * basis.v.z,
    }
    addNervePoint(position, Math.round(patientToVoxel(position, series).z))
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
    try {
      await saveNerveCanalCaseState(window.electronAPI?.fs, series.id, {
        activeSide: activeCanalSide,
        currentSlice: axialIndex,
        canals,
      })
      window.dispatchEvent(new CustomEvent('hhoyu:nerve-canal-case-saved', { detail: { seriesUid: series.id } }))
      setCanalDirty(false)
      setCanalSaveInfo('神经管方案已保存到本机')
      onStatusChange('神经管方案已保存到本机')
    } catch (error: any) {
      onError(error.message || '神经管方案保存失败')
    } finally {
      setCanalSaving(false)
    }
  }

  const applyCrossSectionPreset = (center: number, width: number) => {
    setCrossSectionWindowCenter(center)
    setCrossSectionWindowWidth(width)
    setDirty(true)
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
    return <div className="flex-1 flex items-center justify-center bg-black text-sm text-gray-400">CBCT 影像处理仅在桌面端提供，请下载 macOS / Windows 桌面客户端。</div>
  }
  if (!series?.nativeHandleId) {
    return (
      <div className="flex-1 flex items-center justify-center bg-black px-6 text-center text-sm text-gray-400">
        当前序列缺少本机体数据，无法生成牙弓 CPR。请在左侧重新双击该患者/检查加载。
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
      <div className="grid flex-1 min-h-0 grid-cols-[minmax(320px,0.82fr)_minmax(680px,1.7fr)] grid-rows-[minmax(320px,1fr)_minmax(380px,1.18fr)] gap-px bg-gray-800">
        <section className="min-h-0 min-w-0 bg-black flex flex-col">
          <h3 className="px-3 py-1.5 text-xs text-gray-300 border-b border-gray-800">轴位定位</h3>
          <div className="flex-1 overflow-auto flex items-center justify-center">
            <canvas ref={axialCanvasRef} onWheel={onAxialWheel} onPointerDown={onAxialPointerDown} onPointerMove={onAxialPointerMove} onPointerUp={onAxialPointerUp} onPointerCancel={onAxialPointerUp} onPointerLeave={onAxialPointerUp} className={`block max-w-full max-h-full touch-none ${axialCursor === 'grabbing' ? 'cursor-grabbing' : axialCursor === 'grab' ? 'cursor-grab' : 'cursor-default'}`} />
          </div>
          <div className="flex items-center gap-2 border-t border-gray-800 px-3 py-2 text-xs text-gray-400">
            <span>轴位层</span>
            <input type="range" min="0" max={maxAxialIndex} value={Math.min(axialIndex, maxAxialIndex)} onChange={event => { setAxialIndex(Number(event.target.value)); setDirty(true) }} className="min-w-0 flex-1 accent-cyan-500" />
            <span className="tabular-nums text-cyan-400">{axialIndex + 1}/{maxAxialIndex + 1}</span>
          </div>
        </section>
        <section className="min-h-0 min-w-0 bg-black flex flex-col">
          <h3 className="px-3 py-1.5 text-xs text-gray-300 border-b border-gray-800">牙弓 CPR</h3>
          <div className="flex-1 overflow-auto flex items-center justify-center">
            <canvas ref={cprCanvasRef} onWheel={onCprWheel} onPointerDown={onCprPointerDown} onPointerMove={onCprPointerMove} onPointerUp={onCprPointerUp} onPointerCancel={onCprPointerUp} onPointerLeave={onCprPointerUp} className={`block max-w-full max-h-full touch-none ${cprCursor === 'grabbing' ? 'cursor-grabbing' : cprCursor === 'grab' ? 'cursor-grab' : 'cursor-default'}`} style={{ imageRendering: 'auto' }} />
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
                {nervePointMode ? '正在放点' : '放置点'}
              </button>
              <span>半径</span>
              <input type="range" min="0.5" max="5" step="0.1" value={activeCanal.radius} onChange={event => setActiveCanalRadius(Number(event.target.value))} className="w-28 accent-blue-500" />
              <span className="tabular-nums text-blue-300">{activeCanal.radius.toFixed(1)} mm</span>
              <button type="button" disabled={!canalHistoryRef.current.length} onClick={undoCanal} className="rounded bg-gray-900 px-2 py-1 text-gray-300 disabled:opacity-35">撤销</button>
              <button type="button" disabled={!activeCanal.points.length} onClick={clearActiveCanal} className="rounded bg-red-950 px-2 py-1 text-red-300 disabled:opacity-35">清除</button>
              <button type="button" onClick={() => updateCanals(current => ({ ...current, [activeCanalSide]: { ...current[activeCanalSide], visible: !current[activeCanalSide].visible } }))} className="rounded bg-gray-900 px-2 py-1 text-gray-300">
                {activeCanal.visible ? '隐藏' : '显示'}
              </button>
              <button type="button" disabled={canalSaving || !canalDirty} onClick={saveCanals} className="rounded bg-blue-700 px-2 py-1 text-white disabled:opacity-35">{canalSaving ? '保存中...' : '保存'}</button>
              <span className={`ml-auto truncate ${canalDirty || nervePointMode ? 'text-amber-300' : 'text-gray-600'}`}>
                {nervePointMode ? '点击视窗放置三维点' : (canalDirty ? '未保存' : canalSaveInfo)}
              </span>
            </div>
          </div>
        </section>
        <section className="min-h-0 min-w-0 bg-black flex flex-col">
          <h3 className="px-3 py-1.5 text-xs text-gray-300 border-b border-gray-800">3D 预览</h3>
          <div className="flex-1 min-h-0">
            <PanoramicMiniVolumeViewer series={series} onStatusChange={onStatusChange} onError={onError} />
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
              <canvas ref={crossCanvasRef} onWheel={onCrossWheel} onPointerDown={onCrossPointerDown} onPointerMove={onCrossPointerMove} onPointerUp={onCrossPointerUp} onPointerCancel={onCrossPointerUp} onPointerLeave={onCrossPointerUp} className={`block max-w-full max-h-full touch-none ${crossCursor === 'grabbing' ? 'cursor-grabbing' : crossCursor === 'grab' ? 'cursor-grab' : 'cursor-default'}`} />
            </div>
            <div className="relative min-w-0 bg-black flex items-center justify-center overflow-hidden">
              <span className="absolute left-2 top-2 z-10 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-gray-400">后一断面</span>
              <canvas ref={element => { crossPreviewCanvasRefs.current[1] = element }} className="block max-w-full max-h-full opacity-80" />
            </div>
          </div>
          <div className="grid gap-3 border-t border-gray-800 px-3 py-2 text-xs text-gray-400 lg:grid-cols-[minmax(360px,1fr)_minmax(280px,0.85fr)]">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-1 text-gray-300">显示</span>
                {CROSS_SECTION_PRESETS.map(preset => (
                  <button key={preset.id} type="button" onClick={() => applyCrossSectionPreset(preset.center, preset.width)}
                    className={`rounded px-2 py-1 ${crossSectionWindowCenter === preset.center && crossSectionWindowWidth === preset.width ? 'bg-cyan-700 text-white' : 'bg-gray-900 text-gray-400'}`}>
                    {preset.label}
                  </button>
                ))}
                <span className="ml-auto text-red-300">角度 {crossSectionLineAngleDeg.toFixed(0)}°</span>
                <button type="button" onClick={() => { setCrossSectionLineAngleDeg(0); setDirty(true) }} className="rounded bg-gray-900 px-2 py-1 text-gray-300">归零</button>
              </div>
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
                <span className="ml-auto text-amber-300">前后 {surfaceOffsetMm.toFixed(1)} mm</span>
              </div>
            </div>
            <div className="space-y-2 border-t border-gray-800 pt-2 lg:border-l lg:border-t-0 lg:pl-3 lg:pt-0">
              <div className="flex items-center gap-1">
                <span className="mr-auto text-gray-300">植体规划</span>
                <button type="button" onClick={addImplant} className="rounded bg-emerald-700 px-2 py-1 text-white">新增</button>
                <button type="button" disabled={!activeImplant} onClick={removeActiveImplant} className="rounded bg-red-950 px-2 py-1 text-red-300 disabled:opacity-35">删除</button>
              </div>
              {implants.length > 0 && (
                <>
                  <select value={activeImplantId} onChange={event => { setActiveImplantId(event.target.value); setImplantPointMode(null) }}
                    className="w-full rounded border border-gray-700 bg-gray-900 px-1 py-1 text-gray-200">
                    {implants.map(implant => <option key={implant.id} value={implant.id}>{implant.label}</option>)}
                  </select>
                  <div className="flex flex-wrap items-center gap-1">
                    <button type="button" onClick={() => { setNervePointMode(false); setImplantPointMode('entry') }} className={`rounded px-2 py-1 ${implantPointMode === 'entry' ? 'bg-emerald-700 text-white' : 'bg-gray-900 text-gray-300'}`}>设置入口点</button>
                    <button type="button" onClick={() => { setNervePointMode(false); setImplantPointMode('apex') }} className={`rounded px-2 py-1 ${implantPointMode === 'apex' ? 'bg-emerald-700 text-white' : 'bg-gray-900 text-gray-300'}`}>设置根尖点</button>
                    <button type="button" onClick={() => updateActiveImplant({ visible: !activeImplant?.visible })} className="rounded bg-gray-900 px-2 py-1 text-gray-300">{activeImplant?.visible ? '隐藏' : '显示'}</button>
                  </div>
                  <label className="flex items-center gap-2">直径
                    <input type="range" min="2" max="8" step="0.1" value={activeImplant?.diameter || 4} onChange={event => updateActiveImplant({ diameter: Number(event.target.value) })} className="min-w-0 flex-1 accent-emerald-500" />
                    <span className="tabular-nums text-emerald-400">{(activeImplant?.diameter || 4).toFixed(1)} mm</span>
                  </label>
                  <div className="text-gray-400">轴线长度：{activeImplant?.entry && activeImplant?.apex ? `${distance3d(activeImplant.entry, activeImplant.apex).toFixed(1)} mm` : '待设置'}</div>
                  <div className={`rounded px-2 py-1 ${implantClearances[activeImplantId]?.warning ? 'bg-red-950/70 text-red-300' : 'bg-emerald-950/50 text-emerald-300'}`}>
                    {activeImplant?.entry && activeImplant?.apex
                      ? implantClearances[activeImplantId]
                        ? `距${implantClearances[activeImplantId]!.side === 'left' ? '左' : '右'}神经管表面 ${implantClearances[activeImplantId]!.distance.toFixed(2)} mm${implantClearances[activeImplantId]!.warning ? ' · 低于 2 mm 提示线' : ''}`
                        : '正在计算神经管距离...'
                      : '请在轴位图依次设置入口点和根尖点'}
                  </div>
                  <button type="button" disabled={implantSaving || !implantDirty} onClick={saveImplants} className="w-full rounded bg-cyan-700 px-2 py-1 text-white disabled:opacity-35">{implantSaving ? '保存中...' : '保存植体规划'}</button>
                  <div className={implantDirty ? 'text-amber-400' : 'text-emerald-400'}>{implantDirty ? '植体规划有未保存修改' : implantSaveInfo}</div>
                </>
              )}
            </div>
          </div>
        </section>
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
