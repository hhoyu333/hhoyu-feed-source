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
export type RoiDragMode = 'move' | 'resize-x' | 'resize-y' | 'resize-z' | 'rotate-xy' | 'rotate-yz' | 'rotate-xz'

interface RoiHandleResource {
  id: RoiHandleId
  source: any
  mapper: any
  actor: any
}

/** Rotation ring handle — a 3D arc/gizmo ring around each axis pair */
export interface RoiRotationRingResource {
  id: 'ring-xy' | 'ring-yz' | 'ring-xz'
  source: any
  mapper: any
  actor: any
}

export interface RoiEditVtkResources {
  box: { points: any; lines: any; polyData: any; mapper: any; actor: any }
  handles: RoiHandleResource[]
  /** Rotation arc rings — 3 rings (XY, YZ, XZ) */
  rings: RoiRotationRingResource[]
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

/** Direction unit vector for each handle axis */
function handleDirection(id: RoiHandleId): [number, number, number] {
  if (id === 'center') return [0, 0, 0]
  const sign = id[1] === '+' ? 1 : -1
  if (id[0] === 'x') return [sign, 0, 0]
  if (id[0] === 'y') return [0, sign, 0]
  return [0, 0, sign]
}

/** Create a vtkActor for a rotation arc ring around an axis */
function createRotationRing(
  normalAxis: 'z' | 'x' | 'y',
  color: [number, number, number],
): { source: any; mapper: any; actor: any } {
  // Build a torus-like ring using a tube around a circular path
  const CIRCLE_SEGMENTS = 32
  const RING_RADIUS = 1.8
  const TUBE_RADIUS = 0.08

  const pts = vtkPoints.newInstance()
  pts.setNumberOfPoints(CIRCLE_SEGMENTS * 4) // 4 points per segment for tube quad

  const polys = vtkCellArray.newInstance()
  const cellVerts: number[] = []

  for (let i = 0; i < CIRCLE_SEGMENTS; i++) {
    const a0 = (i / CIRCLE_SEGMENTS) * Math.PI * 2
    const a1 = ((i + 1) / CIRCLE_SEGMENTS) * Math.PI * 2
    const ca0 = Math.cos(a0)
    const sa0 = Math.sin(a0)
    const ca1 = Math.cos(a1)
    const sa1 = Math.sin(a1)

    // 4 vertices of the tube quad at this segment: outer/inner along radial and perpendicular
    const base = i * 4
    // For a ring in the plane perpendicular to normalAxis:
    // Two tangent directions in the plane
    let rDir1: [number, number, number]
    let rDir2: [number, number, number]
    if (normalAxis === 'z') {
      rDir1 = [ca0, sa0, 0]
      rDir2 = [-sa0 * TUBE_RADIUS, ca0 * TUBE_RADIUS, TUBE_RADIUS]
    } else if (normalAxis === 'x') {
      rDir1 = [0, ca0, sa0]
      rDir2 = [TUBE_RADIUS, -sa0 * TUBE_RADIUS, ca0 * TUBE_RADIUS]
    } else {
      rDir1 = [sa0, 0, ca0]
      rDir2 = [sa0 * TUBE_RADIUS, TUBE_RADIUS, -ca0 * TUBE_RADIUS]
    }

    const cx = rDir1[0] * RING_RADIUS
    const cy = rDir1[1] * RING_RADIUS
    const cz = rDir1[2] * RING_RADIUS

    // Tube cross-section (small diamond approximation)
    pts.setPoint(base + 0, cx - rDir2[0], cy - rDir2[1], cz - rDir2[2])
    pts.setPoint(base + 1, cx + rDir2[0], cy + rDir2[1], cz + rDir2[2])
    pts.setPoint(base + 2, cx + rDir2[0] + rDir2[0], cy + rDir2[1] + rDir2[1], cz + rDir2[2] + rDir2[2])
    pts.setPoint(base + 3, cx - rDir2[0] - rDir2[0], cy - rDir2[1] - rDir2[1], cz - rDir2[2] - rDir2[2])

    if (i < CIRCLE_SEGMENTS - 1) {
      const nb = (i + 1) * 4
      cellVerts.push(4, base + 0, base + 1, nb + 1, nb + 0)
      cellVerts.push(4, base + 1, base + 2, nb + 2, nb + 1)
      cellVerts.push(4, base + 2, base + 3, nb + 3, nb + 2)
      cellVerts.push(4, base + 3, base + 0, nb + 0, nb + 3)
    } else {
      // Close the ring
      cellVerts.push(4, base + 0, base + 1, 1, 0)
      cellVerts.push(4, base + 1, base + 2, 2, 1)
      cellVerts.push(4, base + 2, base + 3, 3, 2)
      cellVerts.push(4, base + 3, base + 0, 0, 3)
    }
  }

  polys.setData(new Uint32Array(cellVerts))
  const polyData = vtkPolyData.newInstance()
  polyData.setPoints(pts)
  polyData.setPolys(polys)

  const mapper = vtkMapper.newInstance()
  mapper.setInputData(polyData)
  const actor = vtkActor.newInstance()
  actor.setMapper(mapper)
  actor.setPickable(true)
  actor.getProperty().setColor(...color)
  actor.getProperty().setOpacity(0.5)
  actor.getProperty().setAmbient(0.8)
  actor.getProperty().setDiffuse(0.2)
  actor.setVisibility(false)

  return { source: { getOutputPort: () => polyData }, mapper, actor }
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

  // ── Arrow handles (代替原来小球) ──
  const handles = HANDLE_IDS.map(id => {
    if (id === 'center') {
      // Center: keep as a small sphere
      const source = vtkSphereSource.newInstance({ thetaResolution: 14, phiResolution: 14, radius: 1.0 })
      const mapper = vtkMapper.newInstance()
      mapper.setInputConnection(source.getOutputPort())
      const actor = vtkActor.newInstance()
      actor.setMapper(mapper)
      actor.setPickable(true)
      actor.getProperty().setColor(1, 0.78, 0.08) // yellow/gold
      actor.getProperty().setAmbient(0.85)
      actor.getProperty().setDiffuse(0.35)
      actor.setVisibility(false)
      renderer.addActor(actor)
      picker.addPickList(actor)
      return { id, source, mapper, actor }
    }

    // Axial handles: arrow pointing outward
    const dir = handleDirection(id)
    const arrow = vtkArrowSource.newInstance({
      tipResolution: 10,
      tipRadius: 0.55,
      tipLength: 0.6,
      shaftResolution: 6,
      shaftRadius: 0.14,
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

  // ── Rotation rings ──
  const rings: RoiRotationRingResource[] = []

  // XY plane ring (around Z axis) — white
  const ringXY = createRotationRing('z', [0.9, 0.9, 0.9])
  rings.push({ id: 'ring-xy', ...ringXY })
  renderer.addActor(ringXY.actor)
  picker.addPickList(ringXY.actor)

  // YZ plane ring (around X axis) — white
  const ringYZ = createRotationRing('x', [0.85, 0.85, 0.85])
  rings.push({ id: 'ring-yz', ...ringYZ })
  renderer.addActor(ringYZ.actor)
  picker.addPickList(ringYZ.actor)

  // XZ plane ring (around Y axis) — white
  const ringXZ = createRotationRing('y', [0.8, 0.8, 0.8])
  rings.push({ id: 'ring-xz', ...ringXZ })
  renderer.addActor(ringXZ.actor)
  picker.addPickList(ringXZ.actor)

  return { box: { points, lines, polyData, mapper: boxMapper, actor: boxActor }, handles, rings, picker }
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

  // Arrow handle size scales with box
  const arrowScale = Math.max(2.5, Math.min(6, Math.min(...box.halfSizeWorld) * 0.6))
  const centerRadius = Math.max(0.5, Math.min(1.5, Math.min(...box.halfSizeWorld) * 0.12))

  resources.handles.forEach(handle => {
    if (handle.id === 'center') {
      handle.source.setRadius(centerRadius)
      handle.actor.setPosition(...roiHandleWorldPosition(box, handle.id))
      handle.actor.setVisibility(visible)
    } else {
      // Arrow handles: scale the arrow size
      handle.source.set({
        tipRadius: 0.55 * (arrowScale / 2.5),
        tipLength: 0.6 * (arrowScale / 2.5),
        shaftRadius: 0.14 * (arrowScale / 2.5),
      })
      handle.actor.setPosition(...roiHandleWorldPosition(box, handle.id))
      handle.actor.setVisibility(visible)
    }
  })

  // Rotation rings: position at center, scale with box
  const ringScale = Math.max(2, Math.min(4, Math.min(...box.halfSizeWorld) * 0.55))
  resources.rings.forEach(ring => {
    // Position rings at the box center, scaled to the box size
    // Ring actor's geometry is pre-built, so we update its transform
    const s = ringScale / 1.8 // normalize (rings are built at radius 1.8)
    ring.actor.setPosition(...box.centerWorld)
    ring.actor.setScale(s, s, s)
    ring.actor.setVisibility(visible)
  })
}

export function setRoiEditVisibility(resources: RoiEditVtkResources, visible: boolean) {
  resources.box.actor.setVisibility(visible)
  resources.handles.forEach(handle => handle.actor.setVisibility(visible))
  resources.rings.forEach(ring => ring.actor.setVisibility(visible))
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

export function pickRoiRing(
  resources: RoiEditVtkResources,
  displayPoint: [number, number],
  renderer: any,
): 'ring-xy' | 'ring-yz' | 'ring-xz' | null {
  resources.picker.pick([displayPoint[0], displayPoint[1], 0], renderer)
  const actors: any[] = resources.picker.getActors?.() ?? []
  const picked = resources.rings.find(ring => actors.includes(ring.actor))
  return picked?.id ?? null
}

/** Convert the ring id to the drag mode */
export function ringIdToDragMode(ringId: 'ring-xy' | 'ring-yz' | 'ring-xz' | null): RoiDragMode | null {
  if (!ringId) return null
  if (ringId === 'ring-xy') return 'rotate-xy'
  if (ringId === 'ring-yz') return 'rotate-yz'
  return 'rotate-xz'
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
  // Rodrigues' rotation formula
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
  resources.rings.forEach(ring => {
    renderer.removeActor(ring.actor)
    ring.actor.delete?.()
    ring.mapper.delete?.()
    ring.source?.delete?.()
  })
  resources.picker.delete?.()
  resources.box.actor.delete?.()
  resources.box.mapper.delete?.()
  resources.box.polyData.delete?.()
  resources.box.lines.delete?.()
  resources.box.points.delete?.()
}
