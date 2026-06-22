// ── HHOYU Imaging Engine — Curve Math ──
//
// Arc-length, projection, and index computations along 3D curves.
// Pure math — no state, no IO, no canvas/DOM dependency.
//
// Extracted from: src/components/dicom/panoramicGeometry.ts (Batch C Step 3)

export interface CurvePoint {
  x: number
  y: number
  z: number
}

/**
 * Compute cumulative arc-lengths along a curve.
 * Returns an array where lengths[i] is the distance from curve[0] to curve[i].
 */
export function curveCumulativeLengths(curve: CurvePoint[]): number[] {
  if (curve.length === 0) return []

  const lengths = [0]
  for (let i = 1; i < curve.length; i++) {
    lengths.push(
      lengths[i - 1] + Math.hypot(
        curve[i].x - curve[i - 1].x,
        curve[i].y - curve[i - 1].y,
        curve[i].z - curve[i - 1].z,
      ),
    )
  }
  return lengths
}

/**
 * Total curve length in mm.
 */
export function curveLengthMm(curve: CurvePoint[]): number {
  const lengths = curveCumulativeLengths(curve)
  return lengths[lengths.length - 1] || 0
}

/**
 * Find the curve index nearest to a given point.
 */
export function nearestCurveIndex(curve: CurvePoint[], point: CurvePoint): number {
  let best = 0
  let bestDist = Number.POSITIVE_INFINITY

  for (let i = 0; i < curve.length; i++) {
    const d = Math.hypot(
      curve[i].x - point.x,
      curve[i].y - point.y,
      curve[i].z - point.z,
    )
    if (d < bestDist) {
      best = i
      bestDist = d
    }
  }
  return best
}

/**
 * Map a curve index to a canvas x-coordinate using arc-length parametrization.
 */
export function curveIndexToCanvasX(curve: CurvePoint[], index: number, width: number): number {
  const lengths = curveCumulativeLengths(curve)
  const total = lengths[lengths.length - 1] || 0
  if (total === 0 || width <= 1) return 0

  const safe = Math.max(0, Math.min(curve.length - 1, Math.round(index)))
  return (lengths[safe] * (width - 1)) / total
}

/**
 * Map a canvas x-coordinate back to the nearest curve index.
 */
export function canvasXToCurveIndex(curve: CurvePoint[], canvasX: number, width: number): number {
  const lengths = curveCumulativeLengths(curve)
  const total = lengths[lengths.length - 1] || 0
  if (total === 0 || width <= 1) return 0

  const target = Math.max(0, Math.min(total, (canvasX * total) / (width - 1)))

  let lo = 0
  let hi = lengths.length - 1
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (lengths[mid] < target) lo = mid + 1
    else hi = mid
  }

  if (lo <= 0) return 0
  const prev = lo - 1
  return target - lengths[prev] <= lengths[lo] - target ? prev : lo
}

/**
 * Project a 3D point onto a curve segment, returning the arc-length fraction (0–1).
 */
export function curvePointArcFraction(curve: CurvePoint[], point: CurvePoint): number {
  if (curve.length < 2) return 0

  const lengths = curveCumulativeLengths(curve)
  const total = lengths[lengths.length - 1] || 0
  if (total === 0) return 0

  let bestDist = Number.POSITIVE_INFINITY
  let bestLen = 0

  for (let i = 0; i < curve.length - 1; i++) {
    const start = curve[i]
    const end = curve[i + 1]
    const dx = end.x - start.x
    const dy = end.y - start.y
    const dz = end.z - start.z
    const segLen2 = dx * dx + dy * dy + dz * dz
    const t = segLen2 > 0
      ? Math.max(0, Math.min(1, (
        (point.x - start.x) * dx +
        (point.y - start.y) * dy +
        (point.z - start.z) * dz
      ) / segLen2))
      : 0

    const projX = start.x + dx * t
    const projY = start.y + dy * t
    const projZ = start.z + dz * t
    const dist = Math.hypot(point.x - projX, point.y - projY, point.z - projZ)

    if (dist < bestDist) {
      bestDist = dist
      bestLen = lengths[i] + Math.sqrt(segLen2) * t
    }
  }

  return bestLen / total
}

/**
 * Project a 3D point onto a curve, returning the canvas x-coordinate.
 */
export function curveCanvasX(curve: CurvePoint[], point: CurvePoint, width: number): number {
  return curvePointArcFraction(curve, point) * Math.max(0, width - 1)
}
