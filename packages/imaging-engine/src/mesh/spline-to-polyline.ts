// ── HHOYU Imaging Engine — Spline → Polyline ──
//
// Converts nerve canal spline output to VTK polyline descriptor.
// Used for: nerve canal overlay, CPR arch curve display.

import type { MeshDescriptor } from './mesh-types'

export interface SplinePolylineInput {
  /** Smoothed spline points from catmullRom */
  points: Array<{ x: number; y: number; z: number }>
  /** Source label */
  source: 'nerve-canal' | 'cpr-arch'
  /** Tube radius (mm) — for visual thickness hint */
  radius?: number
}

/**
 * Convert a spline point array to a VTK polyline mesh descriptor.
 * The renderer can create a vtkTubeFilter or vtkPolyDataMapper from this.
 */
export function splineToPolyline(input: SplinePolylineInput): MeshDescriptor {
  const { points, source, radius } = input

  // Flatten points into vertex array [x0,y0,z0, x1,y1,z1, ...]
  const vertices: number[] = []
  for (const p of points) {
    vertices.push(p.x, p.y, p.z)
  }

  // Compute bounding box
  const xs = points.map(p => p.x)
  const ys = points.map(p => p.y)
  const zs = points.map(p => p.z)
  const bounds: [number, number, number, number, number, number] = [
    Math.min(...xs), Math.max(...xs),
    Math.min(...ys), Math.max(...ys),
    Math.min(...zs), Math.max(...zs),
  ]

  return {
    type: 'polyline',
    source,
    vertices,
    vertexCount: points.length,
    bounds,
    // Tube radius stored in metadata for VTK tube filter config
    normals: radius !== undefined ? [radius] : undefined,
  }
}
