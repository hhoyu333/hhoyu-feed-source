// ── ROI Local High-Quality Mesh · Actor Helper (Phase 6) ──
// Converts a RoiLocalMeshLayer's vtkPolyData into a vtkMapper + vtkActor bundle.
// Does NOT touch renderer / ClinicalState / MeshLifecycleManager / global mesh.

import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper'
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor'

import type { RoiLocalMeshLayer } from './roi-local-mesh'
import { getRoiLocalMeshPolyData } from './roiLocalMeshPolyDataCache'

export interface RoiLocalMeshActorBundle {
  id: string
  kind: string
  actor: unknown
  mapper: unknown
  polyDataRefId?: string
}

export function createRoiLocalMeshActor(layer: RoiLocalMeshLayer): RoiLocalMeshActorBundle | null {
  // polyData lives in the viewer-local cache (P0-1); resolve via refId.
  const polyData = layer.polyDataRefId ? getRoiLocalMeshPolyData(layer.polyDataRefId) : (layer.polyData ?? null)
  if (!polyData) {
    console.warn('[ROI Local Mesh] missing polyData for layer', { id: layer.id, kind: layer.kind, polyDataRefId: layer.polyDataRefId })
    return null
  }
  const mapper = vtkMapper.newInstance()
  mapper.setInputData(polyData as any)
  const actor = vtkActor.newInstance()
  actor.setMapper(mapper)

  const property = actor.getProperty()
  const color = layer.color ?? [0.9, 0.9, 0.85]
  property.setColor(color[0], color[1], color[2])

  if (layer.kind === 'ghost-bone') {
    // Translucent grey-white bone environment.
    property.setOpacity(Math.min(0.18, Math.max(0.08, layer.opacity ?? 0.12)))
    property.setAmbient?.(0.25)
    property.setDiffuse?.(0.70)
    property.setSpecular?.(0.05)
    property.setBackfaceCulling?.(false)
    actor.setForceTranslucent?.(true)
  } else if (layer.kind === 'local-tooth-root') {
    // Solid ivory tooth/root enhancement.
    property.setOpacity(1.0)
    property.setAmbient?.(0.18)
    property.setDiffuse?.(0.82)
    property.setSpecular?.(0.35)
    property.setSpecularPower?.(28)
  } else {
    property.setOpacity(layer.opacity ?? 1.0)
  }

  return { id: layer.id, kind: layer.kind, actor, mapper, polyDataRefId: layer.polyDataRefId }
}
