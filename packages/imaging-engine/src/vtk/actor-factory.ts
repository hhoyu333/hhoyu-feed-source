// ── HHOYU Imaging Engine — VTK Actor Factory ──
//
// Full actor lifecycle: setup, configuration, and removal.
// The renderer calls createActor() / updateActor() / releaseActor().

import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor'
import type { ActorDescriptor } from '../mesh/mesh-types'
import type { buildMapper } from './mapper-factory'

export interface VtkActorHandle {
  /** The vtkActor instance */
  actor: any
  /** The vtkMapper instance */
  mapper: any
  /** The vtkPolyData (if not using tube filter) */
  polyData: any
  /** Associated ActorDescriptor for reference */
  descriptor: ActorDescriptor
  /** Whether the actor is currently added to a renderer */
  addedToRenderer: boolean
}

/**
 * Create a full VTK actor from an ActorDescriptor.
 * Does NOT add to renderer — caller must call renderer.addActor(handle.actor).
 */
export function createActor(
  descriptor: ActorDescriptor,
  polyData: any,
  mapper: any,
): VtkActorHandle {
  const actor = vtkActor.newInstance()
  actor.setMapper(mapper)

  // ── Property configuration ──
  const property = actor.getProperty()
  property.setColor(...descriptor.color)
  property.setOpacity(descriptor.opacity)

  if (descriptor.renderMode === 'wireframe') {
    property.setRepresentationToWireframe()
  } else if (descriptor.renderMode === 'points') {
    property.setRepresentationToPoints()
    property.setPointSize(descriptor.lineWidth ?? 2)
  } else {
    property.setRepresentationToSurface()
  }

  if (descriptor.renderMode === 'surface') {
    property.setAmbient(0.28)
    property.setDiffuse(0.78)
    property.setSpecular(0.3)
    property.setSpecularPower(22)
  }

  actor.setVisibility(descriptor.visible)

  return {
    actor,
    mapper,
    polyData,
    descriptor,
    addedToRenderer: false,
  }
}

/**
 * Update an existing actor's properties from a new descriptor.
 * Only changes what's different to minimize GPU state changes.
 */
export function updateActor(handle: VtkActorHandle, descriptor: Partial<ActorDescriptor>): void {
  const property = handle.actor.getProperty()

  if (descriptor.color) property.setColor(...descriptor.color)
  if (descriptor.opacity !== undefined) property.setOpacity(descriptor.opacity)
  if (descriptor.visible !== undefined) handle.actor.setVisibility(descriptor.visible)
  if (descriptor.renderMode) {
    if (descriptor.renderMode === 'wireframe') property.setRepresentationToWireframe()
    else if (descriptor.renderMode === 'points') property.setRepresentationToPoints()
    else property.setRepresentationToSurface()
  }

  handle.descriptor = { ...handle.descriptor, ...descriptor }
}

/**
 * Release all VTK resources for an actor.
 * Caller must first remove actor from renderer.
 */
export function releaseActor(handle: VtkActorHandle): void {
  handle.actor?.delete?.()
  handle.mapper?.delete?.()
  handle.polyData?.delete?.()
  handle.addedToRenderer = false
}
