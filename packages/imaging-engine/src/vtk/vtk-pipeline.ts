// ── HHOYU Imaging Engine — VTK Pipeline ──
//
// End-to-end glue: ActorDescriptor → vtkActor.
// This is the single entry point for the renderer to create VTK actors from engine output.

import { buildPolyData } from './polydata-builder'
import { buildMapper, buildWireframeMapper } from './mapper-factory'
import { createActor, updateActor, releaseActor, type VtkActorHandle } from './actor-factory'
import type { ActorDescriptor } from '../mesh/mesh-types'

/**
 * Full pipeline: ActorDescriptor → ready-to-render vtkActor.
 *
 * Usage (renderer side):
 *   const handle = instantiateActor(descriptor)
 *   renderer.addActor(handle.actor)
 *   renderer.render()
 */
export function instantiateActor(descriptor: ActorDescriptor): VtkActorHandle {
  const polyData = buildPolyData(descriptor.mesh)
  const mapper = descriptor.renderMode === 'wireframe'
    ? buildWireframeMapper(polyData)
    : buildMapper(polyData, descriptor)
  return createActor(descriptor, polyData, mapper)
}

/**
 * Instantiate multiple actors from an array of descriptors.
 */
export function instantiateActors(descriptors: ActorDescriptor[]): VtkActorHandle[] {
  return descriptors.map(d => instantiateActor(d))
}

/**
 * Add an actor to a VTK renderer.
 */
export function addToRenderer(renderer: any, handle: VtkActorHandle): void {
  renderer.addActor(handle.actor)
  handle.addedToRenderer = true
}

/**
 * Remove an actor from a VTK renderer and release its resources.
 */
export function removeFromRenderer(renderer: any, handle: VtkActorHandle): void {
  renderer.removeActor(handle.actor)
  releaseActor(handle)
}

// ── Re-exports for convenience ──
export { buildPolyData } from './polydata-builder'
export { buildMapper, buildWireframeMapper } from './mapper-factory'
export { createActor, updateActor, releaseActor }
export type { VtkActorHandle }
