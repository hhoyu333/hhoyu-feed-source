// ── HHOYU Imaging Engine — Curve → Polyline ──
//
// Converts curve math output to VTK polyline descriptor.
// Used for: dental arch display, CPR guide lines.

import type { MeshDescriptor } from './mesh-types'

/**
 * Convert a curve point array to polyline descriptor.
 * Designed for low-point-count curves (6-20 points).
 */
export function curveToPolyline(
  points: Array<{ x: number; y: number; z: number }>,
  source: 'cpr-arch' | 'nerve-canal' = 'cpr-arch',
): MeshDescriptor {
  const vertices: number[] = []
  const xs: number[] = []
  const ys: number[] = []
  const zs: number[] = []

  for (const p of points) {
    vertices.push(p.x, p.y, p.z)
    xs.push(p.x)
    ys.push(p.y)
    zs.push(p.z)
  }

  return {
    type: 'polyline',
    source,
    vertices,
    vertexCount: points.length,
    bounds: [
      Math.min(...xs), Math.max(...xs),
      Math.min(...ys), Math.max(...ys),
      Math.min(...zs), Math.max(...zs),
    ],
  }
}
