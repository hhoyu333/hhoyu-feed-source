import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane'

export type WorldPoint = [number, number, number]
export type RoiAxesWorld = [WorldPoint, WorldPoint, WorldPoint]
export type RoiSource = 'cpr' | 'manual3d'

export interface RoiSegment {
  centerWorld: WorldPoint
  halfSizeWorld: WorldPoint
  axesWorld: RoiAxesWorld
}

/** Canonical ROI contract. All values are SAL patient-world millimetres. */
export interface RoiBox {
  centerWorld: WorldPoint
  /** Half-extents along axesWorld. This field never means full diameter. */
  halfSizeWorld: WorldPoint
  /** Orthonormal local X/Y/Z axes expressed in SAL world coordinates. */
  axesWorld: RoiAxesWorld
  source: RoiSource
  segments?: RoiSegment[]
  revision?: number
}

/** Historical contract: `size` meant half-extents despite its ambiguous name. */
export interface LegacyRoiBox {
  center: WorldPoint
  size: WorldPoint
  axes?: RoiAxesWorld
  source?: RoiSource | '3d' | 'nerve'
  segments?: unknown[]
  revision?: number
}

export type RoiBoxInput = RoiBox | LegacyRoiBox

export interface RoiNormalizationResult {
  box: RoiBox
  migrated: boolean
  warnings: string[]
}

export const IDENTITY_ROI_AXES_WORLD: RoiAxesWorld = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]

// vtk.js public API objects can be sealed/non-extensible. Keep ownership of
// clipping planes outside the mapper rather than attaching private fields.
const roiClipPlanesByMapper = new WeakMap<object, any[]>()

function mapperKey(mapper: any): object | null {
  return mapper && (typeof mapper === 'object' || typeof mapper === 'function') ? mapper : null
}

function add(a: WorldPoint, b: WorldPoint): WorldPoint {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

function scale(a: WorldPoint, factor: number): WorldPoint {
  return [a[0] * factor, a[1] * factor, a[2] * factor]
}

function dot(a: WorldPoint, b: WorldPoint) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

function cross(a: WorldPoint, b: WorldPoint): WorldPoint {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ]
}

function finitePoint(value: unknown): value is WorldPoint {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite)
}

function normalize(value: WorldPoint, fallback: WorldPoint): WorldPoint {
  const length = Math.hypot(...value)
  return Number.isFinite(length) && length > 1e-6 ? scale(value, 1 / length) : [...fallback]
}

function resolveAxes(input: unknown, warnings: string[]): RoiAxesWorld {
  if (!Array.isArray(input) || input.length !== 3 || !input.every(finitePoint)) {
    warnings.push('axesWorld missing or invalid; using axis-aligned SAL clipping fallback')
    return IDENTITY_ROI_AXES_WORLD.map(axis => [...axis]) as RoiAxesWorld
  }
  const x = normalize(input[0], IDENTITY_ROI_AXES_WORLD[0])
  const ySeed = input[1]
  const yOrthogonal = add(ySeed, scale(x, -dot(ySeed, x)))
  if (Math.hypot(...yOrthogonal) < 1e-6) {
    warnings.push('axesWorld is degenerate; using axis-aligned SAL clipping fallback')
    return IDENTITY_ROI_AXES_WORLD.map(axis => [...axis]) as RoiAxesWorld
  }
  const y = normalize(yOrthogonal, IDENTITY_ROI_AXES_WORLD[1])
  const z = normalize(cross(x, y), IDENTITY_ROI_AXES_WORLD[2])
  return [x, y, z]
}

function positiveHalfSize(value: unknown, warnings: string[]): WorldPoint {
  if (!finitePoint(value)) {
    warnings.push('halfSizeWorld missing or invalid; using 0.5 mm safety extents')
    return [0.5, 0.5, 0.5]
  }
  return value.map(component => Math.max(0.5, Math.abs(component))) as WorldPoint
}

export function normalizeRoiBox(input: RoiBoxInput, fallbackSource: RoiSource = 'manual3d'): RoiNormalizationResult {
  const candidate = input as RoiBox & LegacyRoiBox
  const migrated = !finitePoint(candidate.centerWorld) || !finitePoint(candidate.halfSizeWorld)
  const warnings: string[] = []
  const centerWorld = finitePoint(candidate.centerWorld)
    ? [...candidate.centerWorld] as WorldPoint
    : finitePoint(candidate.center)
      ? [...candidate.center] as WorldPoint
      : [0, 0, 0]
  if (!finitePoint(candidate.centerWorld) && !finitePoint(candidate.center)) {
    warnings.push('centerWorld missing or invalid; using SAL origin')
  }
  const halfSizeWorld = positiveHalfSize(
    finitePoint(candidate.halfSizeWorld) ? candidate.halfSizeWorld : candidate.size,
    warnings,
  )
  if (migrated && finitePoint(candidate.size)) {
    warnings.push('legacy size migrated as halfSizeWorld (historical size semantics were half-extents)')
  }
  const axesWorld = resolveAxes(candidate.axesWorld ?? candidate.axes, warnings)
  const source: RoiSource = candidate.source === 'cpr' ? 'cpr' : fallbackSource
  const segments = Array.isArray(candidate.segments)
    ? candidate.segments.flatMap(segment => {
      const normalized = segment as Partial<RoiSegment>
      if (!finitePoint(normalized.centerWorld) || !finitePoint(normalized.halfSizeWorld)) return []
      const segmentWarnings: string[] = []
      return [{
        centerWorld: [...normalized.centerWorld] as WorldPoint,
        halfSizeWorld: positiveHalfSize(normalized.halfSizeWorld, segmentWarnings),
        axesWorld: resolveAxes(normalized.axesWorld, segmentWarnings),
      }]
    })
    : undefined
  const box: RoiBox = {
    centerWorld,
    halfSizeWorld,
    axesWorld,
    source,
    ...(segments?.length ? { segments } : {}),
    ...(Number.isFinite(candidate.revision) ? { revision: candidate.revision } : {}),
  }
  if (warnings.length) console.warn('[ROI Contract]', ...warnings, { input, normalized: box })
  return { box, migrated, warnings }
}

export function roiCorners(input: RoiBoxInput): WorldPoint[] {
  const { box } = normalizeRoiBox(input)
  return [-1, 1].flatMap(x => [-1, 1].flatMap(y => [-1, 1].map(z => (
    add(box.centerWorld, add(
      scale(box.axesWorld[0], x * box.halfSizeWorld[0]),
      add(scale(box.axesWorld[1], y * box.halfSizeWorld[1]), scale(box.axesWorld[2], z * box.halfSizeWorld[2])),
    ))
  ))))
}

export function roiWorldBounds(input: RoiBoxInput): [number, number, number, number, number, number] {
  const corners = roiCorners(input)
  const values = (axis: number) => corners.map(point => point[axis])
  const x = values(0); const y = values(1); const z = values(2)
  return [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y), Math.min(...z), Math.max(...z)]
}

export function createRoiClipPlanes(input: RoiBoxInput): any[] {
  const { box } = normalizeRoiBox(input)
  return box.axesWorld.flatMap((axis, index) => {
    const halfExtent = box.halfSizeWorld[index]
    return [
      vtkPlane.newInstance({ origin: add(box.centerWorld, scale(axis, -halfExtent)), normal: axis }),
      vtkPlane.newInstance({ origin: add(box.centerWorld, scale(axis, halfExtent)), normal: scale(axis, -1) }),
    ]
  })
}

export function deleteRoiClipPlanes(planes: any[] | null | undefined) {
  planes?.forEach(plane => plane?.delete?.())
}

export function applyRoiTransparency(mapper: any, input: RoiBoxInput, _outsideOpacity = 0.08): any[] {
  const key = mapperKey(mapper)
  if (!key) throw new TypeError('ROI clipping requires a valid VTK mapper')
  const previous = roiClipPlanesByMapper.get(key)
  mapper.removeAllClippingPlanes?.()
  deleteRoiClipPlanes(previous)
  const planes = createRoiClipPlanes(input)
  try {
    planes.forEach(plane => mapper.addClippingPlane?.(plane))
    roiClipPlanesByMapper.set(key, planes)
  } catch (error) {
    mapper.removeAllClippingPlanes?.()
    deleteRoiClipPlanes(planes)
    roiClipPlanesByMapper.delete(key)
    throw error
  }
  return planes
}

export function clearRoiTransparency(mapper: any) {
  const key = mapperKey(mapper)
  if (!key) return
  mapper.removeAllClippingPlanes?.()
  deleteRoiClipPlanes(roiClipPlanesByMapper.get(key))
  roiClipPlanesByMapper.delete(key)
}

export function getRoiClipPlaneCount(mapper: any): number {
  const key = mapperKey(mapper)
  return key ? roiClipPlanesByMapper.get(key)?.length ?? 0 : 0
}

export function cprSelectionToRoiBox(
  centerWorld: WorldPoint,
  viewSizeMm: [number, number],
  depthMm = 15,
  axesWorld: RoiAxesWorld = IDENTITY_ROI_AXES_WORLD,
): RoiBox {
  return normalizeRoiBox({
    centerWorld,
    halfSizeWorld: [viewSizeMm[0] / 2, viewSizeMm[1] / 2, depthMm / 2],
    axesWorld,
    source: 'cpr',
  }).box
}
