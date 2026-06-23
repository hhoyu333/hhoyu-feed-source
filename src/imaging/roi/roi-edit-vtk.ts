import vtkCellArray from '@kitware/vtk.js/Common/Core/CellArray'
import vtkPoints from '@kitware/vtk.js/Common/Core/Points'
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData'
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor'
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper'
import vtkPicker from '@kitware/vtk.js/Rendering/Core/Picker'
import vtkSphereSource from '@kitware/vtk.js/Filters/Sources/SphereSource'
import vtkArrowSource from '@kitware/vtk.js/Filters/Sources/ArrowSource'
import { roiCorners, type RoiBox, type WorldPoint } from './roi-transparency'

export type RoiHandleId = 'center' | 'x+' | 'x-' | 'y+' | 'y-' | 'z+' | 'z-'
export type RoiDragMode = 'move' | 'resize-x' | 'resize-y' | 'resize-z' | 'rotate' | 'rotate-xy' | 'rotate-yz' | 'rotate-xz'

export type RoiCornerIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7

interface RoiHandleResource {
  id: RoiHandleId
  source: any
  mapper: any
  actor: any
}

interface RoiCornerResource {
  index: RoiCornerIndex
  source: any
  mapper: any
  actor: any
}

export interface RoiEditVtkResources {
  box: { points: any; lines: any; polyData: any; mapper: any; actor: any }
  handles: RoiHandleResource[]
  /** 8 corner spheres for rotation drag */
  corners: RoiCornerResource[]
  picker: any
}

const HANDLE_IDS: RoiHandleId[] = ['center', 'x+', 'x-', 'y+', 'y-', 'z+', 'z-']
const BOX_EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
]
const CORNER_INDICES: RoiCornerIndex[] = [0, 1, 2, 3, 4, 5, 6, 7]

function scale(point: WorldPoint, factor: number): WorldPoint {
  return [point[0] * factor, point[1] * factor, point[2] * factor]
}

function add(a: WorldPoint, b: WorldPoint): WorldPoint {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

/** Direction unit vector for each handle axis */
function handleDirection(id: RoiHandleId): [number, number, number] {
  if (id === 'center') return [0, 0, 0]
  const sign = id[1] === '+' ? 1 : -1
  if (id[0] === 'x') return [sign, 0, 0]
  if (id[0] === 'y') return [0, sign, 0]
  return [0, 0, sign]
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

  // ── Arrow handles (face-center arrows, 2x bigger + offset outward) ──
  const handles = HANDLE_IDS.map(id => {
    if (id === 'center') {
      const source = vtkSphereSource.newInstance({ thetaResolution: 14, phiResolution: 14, radius: 1.0 })
      const mapper = vtkMapper.newInstance()
      mapper.setInputConnection(source.getOutputPort())
      const actor = vtkActor.newInstance()
      actor.setMapper(mapper)
      actor.setPickable(true)
      actor.getProperty().setColor(1, 0.78, 0.08)
      actor.getProperty().setAmbient(0.85)
      actor.getProperty().setDiffuse(0.35)
      actor.setVisibility(false)
      renderer.addActor(actor)
      picker.addPickList(actor)
      return { id, source, mapper, actor }
    }

    const dir = handleDirection(id)
    const arrow = vtkArrowSource.newInstance({
      tipResolution: 12,
      tipRadius: 0.6,
      tipLength: 0.6,
      shaftResolution: 8,
      shaftRadius: 0.15,
      direction: dir,
    })
    const mapper = vtkMapper.newInstance()
    mapper.setInputConnection(arrow.getOutputPort())
    const actor = vtkActor.newInstance()
    actor.setMapper(mapper)
    actor.setPickable(true)
    const axis = id[0]
    const color = axis === 'x' ? [1, 0.2, 0.16]
      : axis === 'y' ? [0.2, 1, 0.34]
        : [0.22, 0.55, 1]
    actor.getProperty().setColor(...color)
    actor.getProperty().setAmbient(0.8)
    actor.getProperty().setDiffuse(0.3)
    actor.setVisibility(false)
    renderer.addActor(actor)
    picker.addPickList(actor)
    return { id, source: arrow, mapper, actor }
  })

  // ── 8 corner handles (white spheres for rotation drag) ──
  const corners: RoiCornerResource[] = CORNER_INDICES.map(index => {
    const source = vtkSphereSource.newInstance({ thetaResolution: 12, phiResolution: 12, radius: 0.8 })
    const mapper = vtkMapper.newInstance()
    mapper.setInputConnection(source.getOutputPort())
    const actor = vtkActor.newInstance()
    actor.setMapper(mapper)
    actor.setPickable(true)
    actor.getProperty().setColor(1, 1, 1)
    actor.getProperty().setOpacity(0.8)
    actor.getProperty().setAmbient(0.9)
    actor.getProperty().setDiffuse(0.1)
    actor.setVisibility(false)
    renderer.addActor(actor)
    picker.addPickList(actor)
    return { index, source, mapper, actor }
  })

  return { box: { points, lines, polyData, mapper: boxMapper, actor: boxActor }, handles, corners, picker }
}

export function roiHandleWorldPosition(box: RoiBox, id: RoiHandleId): WorldPoint {
  if (id === 'center') return [...box.centerWorld]
  const axisIndex = id[0] === 'x' ? 0 : id[0] === 'y' ? 1 : 2
  const sign = id[1] === '+' ? 1 : -1
  return add(box.centerWorld, scale(box.axesWorld[axisIndex], sign * box.halfSizeWorld[axisIndex]))
}

/** Get world position of a corner by its index */
export function roiCornerWorldPosition(box: RoiBox, index: number): WorldPoint {
  const corners = roiCorners(box)
  return corners[Math.min(index, corners.length - 1)] || [...box.centerWorld]
}

export function updateRoiEditVtkResources(resources: RoiEditVtkResources, box: RoiBox, visible = true) {
  roiCorners(box).forEach((point, index) => resources.box.points.setPoint(index, ...point))
  resources.box.points.modified()
  resources.box.polyData.modified()
  resources.box.actor.setVisibility(visible)

  const arrowScale = Math.max(2.5, Math.min(6, Math.min(...box.halfSizeWorld) * 0.5))
  const centerRadius = Math.max(0.5, Math.min(1.5, Math.min(...box.halfSizeWorld) * 0.12))
  const cornerRadius = Math.max(0.4, Math.min(1.2, Math.min(...box.halfSizeWorld) * 0.1))

  resources.handles.forEach(handle => {
    if (handle.id === 'center') {
      handle.source.setRadius(centerRadius)
      handle.actor.setPosition(...roiHandleWorldPosition(box, handle.id))
      handle.actor.setVisibility(visible)
    } else {
      const scaleFactor = arrowScale / 2.5
      handle.source.set({
        tipRadius: 0.6 * scaleFactor,
        tipLength: 0.6 * scaleFactor,
        shaftRadius: 0.15 * scaleFactor,
      })
      // Offset arrow outward by half its length so base rests on face
      const dir = handleDirection(handle.id)
      const off = 0.5 * scaleFactor
      const pos = roiHandleWorldPosition(box, handle.id)
      handle.actor.setPosition(
        pos[0] + dir[0] * off,
        pos[1] + dir[1] * off,
        pos[2] + dir[2] * off,
      )
      handle.actor.setVisibility(visible)
    }
  })

  // Corner handles at each box corner
  const corners = roiCorners(box)
  resources.corners.forEach((corner, i) => {
    corner.source.setRadius(cornerRadius)
    corner.actor.setPosition(...corners[i])
    corner.actor.setVisibility(visible)
  })
}

export function setRoiEditVisibility(resources: RoiEditVtkResources, visible: boolean) {
  resources.box.actor.setVisibility(visible)
  resources.handles.forEach(handle => handle.actor.setVisibility(visible))
  resources.corners.forEach(corner => corner.actor.setVisibility(visible))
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

/** Pick a corner handle → returns corner index */
export function pickRoiCorner(
  resources: RoiEditVtkResources,
  displayPoint: [number, number],
  renderer: any,
): RoiCornerIndex | null {
  resources.picker.pick([displayPoint[0], displayPoint[1], 0], renderer)
  const actors: any[] = resources.picker.getActors?.() ?? []
  const picked = resources.corners.find(corner => actors.includes(corner.actor))
  return picked?.index ?? null
}

// Deprecated — kept for backward compat with VtkJsBoneWindowViewer imports
export function pickRoiRing(): null { return null }
export function ringIdToDragMode(): null { return null }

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

/** Build a rotation matrix from angle around a given axis */
export function rotateAxesWorld(
  axesWorld: RoiBox['axesWorld'],
  angleDeg: number,
  normal: [number, number, number],
): RoiBox['axesWorld'] {
  const rad = (angleDeg * Math.PI) / 180
  const cosA = Math.cos(rad)
  const sinA = Math.sin(rad)
  const [nx, ny, nz] = normal
  const rot: (v: [number, number, number]) => [number, number, number] = (v) => {
    const dot = v[0] * nx + v[1] * ny + v[2] * nz
    const cross: [number, number, number] = [
      ny * v[2] - nz * v[1],
      nz * v[0] - nx * v[2],
      nx * v[1] - ny * v[0],
    ]
    return [
      v[0] * cosA + cross[0] * sinA + nx * dot * (1 - cosA),
      v[1] * cosA + cross[1] * sinA + ny * dot * (1 - cosA),
      v[2] * cosA + cross[2] * sinA + nz * dot * (1 - cosA),
    ]
  }
  return axesWorld.map(axis => rot(axis as [number, number, number])) as RoiBox['axesWorld']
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
  resources.corners.forEach(corner => {
    renderer.removeActor(corner.actor)
    corner.actor.delete?.()
    corner.mapper.delete?.()
    corner.source.delete?.()
  })
  resources.picker.delete?.()
  resources.box.actor.delete?.()
  resources.box.mapper.delete?.()
  resources.box.polyData.delete?.()
  resources.box.lines.delete?.()
  resources.box.points.delete?.()
}
