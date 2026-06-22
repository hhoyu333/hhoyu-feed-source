// ── HHOYU Imaging Engine — VTK Mapper Factory ──
//
// Creates vtkMapper instances from ActorDescriptors.
// Routes to appropriate mapper type based on mesh type and render mode.

import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper'
import vtkTubeFilter from '@kitware/vtk.js/Filters/General/TubeFilter'
import type { ActorDescriptor } from '../mesh/mesh-types'

/**
 * Build a vtkMapper for the given actor.
 *
 * Polyline + tube: wraps in vtkTubeFilter
 * Polyline (no tube): direct vtkMapper
 * Surface: vtkMapper with scalar visibility
 */
export function buildMapper(polyData: any, actor: ActorDescriptor): any {
  const mapper = vtkMapper.newInstance()

  // ── Tube filter for polyline actors (nerve canal, CPR arch) ──
  const tubeRadius = actor.mesh.normals?.[0]
  if (actor.mesh.type === 'polyline' && tubeRadius && tubeRadius > 0) {
    const tubeFilter = vtkTubeFilter.newInstance({
      radius: tubeRadius,
      numberOfSides: 16,
      capping: true,
      sidesShareVertices: true,
    })
    tubeFilter.setInputData(polyData)
    mapper.setInputConnection(tubeFilter.getOutputPort())
  } else {
    mapper.setInputData(polyData)
  }

  // ── Scalar visibility ──
  mapper.setScalarVisibility(false)

  return mapper
}

/**
 * Build a wireframe-style mapper.
 * No tube filter, just raw polyline rendering.
 */
export function buildWireframeMapper(polyData: any): any {
  const mapper = vtkMapper.newInstance()
  mapper.setInputData(polyData)
  mapper.setScalarVisibility(false)
  return mapper
}
