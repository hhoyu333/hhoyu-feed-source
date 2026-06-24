// ── HHOYU Imaging Engine — Spline Interpolation ──
//
// Catmull-Rom spline fitting and point cleaning.
// Pure math — no state, no IO, no VTK dependency.
//
// Extracted from: src/components/dicom/nerveCanalVtkOverlay.ts (Batch C Step 3)

export interface SplinePoint {
  x: number
  y: number
  z: number
}

function catmullRomInterpolate(a: number, b: number, c: number, d: number, t: number): number {
  return 0.5 * (
    (2 * b) +
    (-a + c) * t +
    (2 * a - 5 * b + 4 * c - d) * t * t +
    (-a + 3 * b - 3 * c + d) * t * t * t
  )
}

/**
 * Catmull-Rom spline interpolation.
 * Smooths a polyline by inserting subdivisions between control points.
 * Requires at least 3 input points for smoothing.
 */
export function catmullRom(points: SplinePoint[], subdivisions = 8): SplinePoint[] {
  if (points.length < 3) return points

  const result: SplinePoint[] = [points[0]]
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[Math.min(points.length - 1, i + 2)]

    for (let step = 1; step <= subdivisions; step++) {
      const t = step / subdivisions
      result.push({
        x: catmullRomInterpolate(p0.x, p1.x, p2.x, p3.x, t),
        y: catmullRomInterpolate(p0.y, p1.y, p2.y, p3.y, t),
        z: catmullRomInterpolate(p0.z, p1.z, p2.z, p3.z, t),
      })
    }
  }
  return result
}

/**
 * Remove duplicate or too-close points from a sequence.
 * Points closer than `minDistance` (mm) to their predecessor are dropped.
 */
export function cleanPoints(points: SplinePoint[], minDistance = 0.05): SplinePoint[] {
  const cleaned: SplinePoint[] = []

  for (const point of points) {
    if (!point || ![point.x, point.y, point.z].every(Number.isFinite)) continue

    const prev = cleaned[cleaned.length - 1]
    if (prev && Math.hypot(
      point.x - prev.x,
      point.y - prev.y,
      point.z - prev.z,
    ) < minDistance) continue

    cleaned.push(point)
  }

  return cleaned
}

/**
 * Full pipeline: clean → smooth.
 */
export function smoothNerveCanal(points: SplinePoint[], minDistance = 0.05, subdivisions = 8): SplinePoint[] {
  const cleaned = cleanPoints(points, minDistance)
  if (cleaned.length < 3) return cleaned
  return catmullRom(cleaned, subdivisions)
}
