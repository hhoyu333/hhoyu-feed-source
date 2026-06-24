// ── VTK.js Mesh Actor Factory ──
//
// Converts vtkPolyData → vtkMapper → vtkActor.
// Clinical bone surface material presets.

import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper'
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor'
import vtkPoints from '@kitware/vtk.js/Common/Core/Points'
import vtkCellArray from '@kitware/vtk.js/Common/Core/CellArray'
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData'

export type BoneColorPreset = 'clinical' | 'ivory' | 'diagnostic'

export interface BoneMaterialProfile {
  color: [number, number, number]
  ambient: number
  diffuse: number
  specular: number
  specularPower: number
  label: string
}

export const BONE_MATERIALS: Record<BoneColorPreset, BoneMaterialProfile> = {
  clinical: {
    color: [0.912, 0.876, 0.784],    // warm ivory bone — clean, matte
    ambient: 0.22,
    diffuse: 0.82,
    specular: 0.10,
    specularPower: 12,
    label: '临床骨色',
  },
  ivory: {
    color: [0.910, 0.882, 0.796],    // lighter, museum quality
    ambient: 0.18,
    diffuse: 0.78,
    specular: 0.20,
    specularPower: 16,
    label: '象牙骨色',
  },
  diagnostic: {
    color: [0.820, 0.780, 0.650],    // slightly darker, high contrast
    ambient: 0.12,
    diffuse: 0.85,
    specular: 0.30,
    specularPower: 24,
    label: '诊断骨色',
  },
}

export interface MeshActorResult {
  actor: any
  mapper: any
  polyData: any
  stats: {
    triangles: number
    color: [number, number, number]
    opacity: number
    preset: BoneColorPreset
  }
}

export function createMeshActor(
  polyData: any,
  options: {
    color?: [number, number, number]
    opacity?: number
    renderMode?: 'surface' | 'wireframe'
    preset?: BoneColorPreset
  } = {},
): MeshActorResult {
  const preset = options.preset ?? 'clinical'
  const material = BONE_MATERIALS[preset]
  const color = options.color ?? material.color
  const opacity = options.opacity ?? 0.90

  const mapper = vtkMapper.newInstance()
  mapper.setInputData(polyData)
  mapper.setScalarVisibility(false)

  const actor = vtkActor.newInstance()
  actor.setMapper(mapper)

  const property = actor.getProperty()
  property.setColor(...color)
  property.setOpacity(opacity)
  property.setAmbient(material.ambient)
  property.setDiffuse(material.diffuse)
  property.setSpecular(material.specular)
  property.setSpecularPower(material.specularPower)
  property.setEdgeVisibility(false)

  if (options.renderMode === 'wireframe') {
    property.setRepresentationToWireframe()
  }

  const triangles = polyData.getPolys?.()?.getNumberOfCells?.() ?? polyData.getNumberOfCells?.() ?? 0

  return {
    actor, mapper, polyData,
    stats: { triangles, color, opacity, preset },
  }
}

export function createMeshActorFromNative(
  pointsBuffer: ArrayBuffer,
  polysValues: ArrayLike<number>,
  options: Parameters<typeof createMeshActor>[1] = {},
): MeshActorResult {
  const points = vtkPoints.newInstance()
  points.setData(new Float32Array(pointsBuffer), 3)
  const polys = vtkCellArray.newInstance()
  polys.setData(Uint32Array.from(polysValues, Number))
  const polyData = vtkPolyData.newInstance()
  polyData.setPoints(points)
  polyData.setPolys(polys)
  return createMeshActor(polyData, options)
}

export function updateMeshActor(
  result: MeshActorResult,
  polyData: any,
  options?: { color?: [number, number, number]; opacity?: number },
): void {
  result.mapper.setInputData(polyData)
  if (options?.color) result.actor.getProperty().setColor(...options.color)
  if (options?.opacity !== undefined) result.actor.getProperty().setOpacity(options.opacity)
  result.polyData = polyData
}
