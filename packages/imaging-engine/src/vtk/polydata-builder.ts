// ── HHOYU Imaging Engine — VTK PolyData Builder ──
//
// Converts engine MeshDescriptors into real vtkPolyData objects.
// This module imports @kitware/vtk.js — only usable in Electron renderer context.
//
// Architecture:
//   MeshDescriptor (engine output) → vtkPolyData → vtkMapper → vtkActor → VTK scene

import vtkCellArray from '@kitware/vtk.js/Common/Core/CellArray'
import vtkPoints from '@kitware/vtk.js/Common/Core/Points'
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData'
import type { MeshDescriptor } from '../mesh/mesh-types'

/**
 * Build vtkPolyData from an engine MeshDescriptor.
 *
 * polyline meshes: line segments connecting consecutive vertices
 * surface meshes: triangle faces from indices
 * point-cloud: just points (future)
 */
export function buildPolyData(mesh: MeshDescriptor): any {
  const polyData = vtkPolyData.newInstance()

  // ── Points ──
  const points = vtkPoints.newInstance()
  points.setData(new Float32Array(mesh.vertices), 3)
  polyData.setPoints(points)

  // ── Lines (polyline mode) ──
  if (mesh.type === 'polyline') {
    const lines = vtkCellArray.newInstance()
    // Single polyline: all vertices in sequence
    const count = mesh.vertexCount
    const indices = new Uint32Array(count + 1)
    indices[0] = count
    for (let i = 0; i < count; i++) indices[i + 1] = i
    lines.setData(new Uint32Array([count, ...Array.from({ length: count }, (_, i) => i)]))
    polyData.setLines(lines)
  }

  // ── Triangles (surface mode) ──
  if (mesh.type === 'surface' && mesh.indices) {
    const tris = vtkCellArray.newInstance()
    tris.setData(new Uint32Array(mesh.indices))
    polyData.setPolys(tris)
  }

  return polyData
}
