import vtkCellArray from '@kitware/vtk.js/Common/Core/CellArray'
import vtkPoints from '@kitware/vtk.js/Common/Core/Points'
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData'
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor'
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper'
import vtkPicker from '@kitware/vtk.js/Rendering/Core/Picker'
import vtkSphereSource from '@kitware/vtk.js/Filters/Sources/SphereSource'
import { roiCorners, type RoiBox, type WorldPoint } from './roi-transparency'

export type RoiHandleId = 'center' | 'x+' | 'x-' | 'y+' | 'y-' | 'z+' | 'z-'
export type RoiDragMode = 'move' | 'resize-x' | 'resize-y' | 'resize-z'

interface RoiHandleResource {
  id: RoiHandleId
  source: any
  mapper: any
  actor: any
}

export interface RoiEditVtkResources {
  box: { points: any; lines: any; polyData: any; mapper: any; actor: any }
  handles: RoiHandleResource[]
  picker: any
}

const HANDLE_IDS: RoiHandleId[] = ['center', 'x+', 'x-', 'y+', 'y-', 'z+', 'z-']
const BOX_EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
]

function scale(point: WorldPoint, factor: number): WorldPoint {
  return [point[0] * factor, point[1] * factor, point[2] * factor]
}

function add(a: WorldPoint, b: WorldPoint): WorldPoint {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

export function createRoiEditVtkResources(renderer: any): RoiEditVtkResources {
  const points = vtkPoints.newInstance()
  points.setNumberOfPoints(8)
  const lines = vtkCellArray.newInstance({
    values: new Uint32Array(BOX_EDGES.flatMap(([a, b]) => [2, a, b])),
  })
  const polyData = vtkPolyData.newInstance()
  polyData.setPoints(points)
  polyData.setLines(lines)
  const boxMapper = vtkMapper.newInstance()
  boxMapper.setInputData(polyData)
  const boxActor = vtkActor.newInstance()
  boxActor.setMapper(boxMapper)
  boxActor.setPickable(false)
  boxActor.getProperty().setColor(0.2, 0.85, 1)
  boxActor.getProperty().setAmbient(1)
  boxActor.getProperty().setDiffuse(0)
  boxActor.getProperty().setLineWidth(2)
  boxActor.setVisibility(false)
  renderer.addActor(boxActor)

  const picker = vtkPicker.newInstance()
  picker.setPickFromList(true)
  picker.initializePickList()
  const handles = HANDLE_IDS.map(id => {
    const source = vtkSphereSource.newInstance({ thetaResolution: 18, phiResolution: 18, radius: 1.5 })
    const mapper = vtkMapper.newInstance()
    mapper.setInputConnection(source.getOutputPort())
    const actor = vtkActor.newInstance()
    actor.setMapper(mapper)
    actor.setPickable(true)
    const axis = id[0]
    const color = id === 'center' ? [1, 0.78, 0.08]
      : axis === 'x' ? [1, 0.2, 0.16]
        : axis === 'y' ? [0.2, 1, 0.34]
          : [0.22, 0.55, 1]
    actor.getProperty().setColor(...color)
    actor.getProperty().setAmbient(0.85)
    actor.getProperty().setDiffuse(0.35)
    actor.setVisibility(false)
    renderer.addActor(actor)
    picker.addPickList(actor)
    return { id, source, mapper, actor }
  })
  return { box: { points, lines, polyData, mapper: boxMapper, actor: boxActor }, handles, picker }
}

export function roiHandleWorldPosition(box: RoiBox, id: RoiHandleId): WorldPoint {
  if (id === 'center') return [...box.centerWorld]
  const axisIndex = id[0] === 'x' ? 0 : id[0] === 'y' ? 1 : 2
  const sign = id[1] === '+' ? 1 : -1
  return add(box.centerWorld, scale(box.axesWorld[axisIndex], sign * box.halfSizeWorld[axisIndex]))
}

export function updateRoiEditVtkResources(resources: RoiEditVtkResources, box: RoiBox, visible = true) {
  roiCorners(box).forEach((point, index) => resources.box.points.setPoint(index, ...point))
  resources.box.points.modified()
  resources.box.polyData.modified()
  resources.box.actor.setVisibility(visible)
  const radius = Math.max(1, Math.min(2.5, Math.min(...box.halfSizeWorld) * 0.13))
  resources.handles.forEach(handle => {
    handle.source.setRadius(radius)
    handle.actor.setPosition(...roiHandleWorldPosition(box, handle.id))
    handle.actor.setVisibility(visible)
  })
}

export function setRoiEditVisibility(resources: RoiEditVtkResources, visible: boolean) {
  resources.box.actor.setVisibility(visible)
  resources.handles.forEach(handle => handle.actor.setVisibility(visible))
}

export function pickRoiHandle(
  resources: RoiEditVtkResources,
  displayPoint: [number, number],
  renderer: any,
): RoiHandleId | null {
  resources.picker.pick([displayPoint[0], displayPoint[1], 0], renderer)
  const actors: any[] = resources.picker.getActors?.() ?? []
  const picked = resources.handles.find(handle => actors.includes(handle.actor))
  return picked?.id ?? null
}

export function clientToVtkDisplay(apiWindow: any, clientX: number, clientY: number): [number, number] | null {
  const canvas = apiWindow?.getCanvas?.() as HTMLCanvasElement | undefined
  if (!canvas) return null
  const rect = canvas.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  return [
    (clientX - rect.left) * canvas.width / rect.width,
    (rect.bottom - clientY) * canvas.height / rect.height,
  ]
}

export function intersectDisplayPointWithPlane(
  apiWindow: any,
  renderer: any,
  displayPoint: [number, number],
  planeOrigin: WorldPoint,
  planeNormal: WorldPoint,
): WorldPoint | null {
  const near = apiWindow.displayToWorld(displayPoint[0], displayPoint[1], 0, renderer) as WorldPoint
  const far = apiWindow.displayToWorld(displayPoint[0], displayPoint[1], 1, renderer) as WorldPoint
  const direction: WorldPoint = [far[0] - near[0], far[1] - near[1], far[2] - near[2]]
  const denominator = direction[0] * planeNormal[0] + direction[1] * planeNormal[1] + direction[2] * planeNormal[2]
  const offset: WorldPoint = [planeOrigin[0] - near[0], planeOrigin[1] - near[1], planeOrigin[2] - near[2]]
  if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-7) {
    const normalLength2 = planeNormal[0] ** 2 + planeNormal[1] ** 2 + planeNormal[2] ** 2
    if (normalLength2 < 1e-10) return null
    const projection = (offset[0] * planeNormal[0] + offset[1] * planeNormal[1] + offset[2] * planeNormal[2]) / normalLength2
    return [
      near[0] + planeNormal[0] * projection,
      near[1] + planeNormal[1] * projection,
      near[2] + planeNormal[2] * projection,
    ]
  }
  const t = (offset[0] * planeNormal[0] + offset[1] * planeNormal[1] + offset[2] * planeNormal[2]) / denominator
  return [near[0] + direction[0] * t, near[1] + direction[1] * t, near[2] + direction[2] * t]
}

export function deleteRoiEditVtkResources(renderer: any, resources: RoiEditVtkResources | null | undefined) {
  if (!resources) return
  renderer.removeActor(resources.box.actor)
  resources.handles.forEach(handle => {
    renderer.removeActor(handle.actor)
    handle.actor.delete?.()
    handle.mapper.delete?.()
    handle.source.delete?.()
  })
  resources.picker.delete?.()
  resources.box.actor.delete?.()
  resources.box.mapper.delete?.()
  resources.box.polyData.delete?.()
  resources.box.lines.delete?.()
  resources.box.points.delete?.()
}
