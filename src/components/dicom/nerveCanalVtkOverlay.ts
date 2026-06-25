import vtkCellArray from '@kitware/vtk.js/Common/Core/CellArray'
import vtkPoints from '@kitware/vtk.js/Common/Core/Points'
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData'
import vtkTubeFilter from '@kitware/vtk.js/Filters/General/TubeFilter'
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor'
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper'

export type NerveCanalPoint = { x: number; y: number; z: number }
export type NerveCanalTubeData = {
  side: 'left' | 'right'
  points: NerveCanalPoint[]
  radius: number
  visible: boolean
}

export type NerveCanalTube = {
  actor: any
  mapper: any
  tubeFilter: any
  polyData: any
  points: any
  lines: any
  pointValues?: Float32Array
  lineValues?: Uint32Array
}

/**
 * @deprecated Use packages/imaging-engine/src/algorithms/spline.ts
 *   - catmullRom()  → imported directly or via IPC
 *   - cleanPoints() → imported directly or via IPC
 */
function catmullRom(points: NerveCanalPoint[], subdivisions = 8) {
  if (points.length < 3) return points
  const result: NerveCanalPoint[] = [points[0]]
  for (let index = 0; index < points.length - 1; index++) {
    const p0 = points[Math.max(0, index - 1)]
    const p1 = points[index]
    const p2 = points[index + 1]
    const p3 = points[Math.min(points.length - 1, index + 2)]
    for (let step = 1; step <= subdivisions; step++) {
      const t = step / subdivisions
      const interpolate = (a: number, b: number, c: number, d: number) =>
        0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t
          + (-a + 3 * b - 3 * c + d) * t * t * t)
      result.push({
        x: interpolate(p0.x, p1.x, p2.x, p3.x),
        y: interpolate(p0.y, p1.y, p2.y, p3.y),
        z: interpolate(p0.z, p1.z, p2.z, p3.z),
      })
    }
  }
  return result
}

function cleanPoints(points: NerveCanalPoint[], minimumDistance = 0.05) {
  const cleaned: NerveCanalPoint[] = []
  points.forEach(point => {
    if (![point?.x, point?.y, point?.z].every(Number.isFinite)) return
    const previous = cleaned[cleaned.length - 1]
    if (previous && Math.hypot(
      point.x - previous.x,
      point.y - previous.y,
      point.z - previous.z,
    ) < minimumDistance) return
    cleaned.push(point)
  })
  return cleaned
}

export function updateNerveCanalTube(tube: NerveCanalTube, data: NerveCanalTubeData) {
  const controlPoints = cleanPoints(data.points)
  const smoothed = controlPoints.length >= 2
    ? cleanPoints(catmullRom(controlPoints), 0.01)
    : []
  const requiredPointValues = smoothed.length * 3
  const pointValues = tube.pointValues?.length === requiredPointValues
    ? tube.pointValues
    : new Float32Array(requiredPointValues)
  tube.pointValues = pointValues
  smoothed.forEach((point, index) => {
    pointValues[index * 3] = point.x
    pointValues[index * 3 + 1] = point.y
    pointValues[index * 3 + 2] = point.z
  })
  tube.points.setData(pointValues, 3)
  const requiredLineValues = smoothed.length >= 2 ? smoothed.length + 1 : 0
  const lineValues = tube.lineValues?.length === requiredLineValues
    ? tube.lineValues
    : new Uint32Array(requiredLineValues)
  tube.lineValues = lineValues
  if (requiredLineValues > 0) {
    lineValues[0] = smoothed.length
    for (let index = 0; index < smoothed.length; index += 1) {
      lineValues[index + 1] = index
    }
  }
  tube.lines.setData(lineValues)
  tube.polyData.modified()
  tube.tubeFilter.setRadius(Math.max(0.5, Math.min(5, data.radius || 1.5)))
  tube.tubeFilter.modified()
  tube.actor.setVisibility(data.visible && smoothed.length >= 2)
}

export function createNerveCanalTube(data: NerveCanalTubeData): NerveCanalTube {
  const points = vtkPoints.newInstance()
  const lines = vtkCellArray.newInstance()

  const polyData = vtkPolyData.newInstance()
  polyData.setPoints(points)
  polyData.setLines(lines)

  const tubeFilter = vtkTubeFilter.newInstance({
    radius: Math.max(0.5, Math.min(5, data.radius || 1.5)),
    numberOfSides: 16,
    capping: true,
    sidesShareVertices: true,
  })
  tubeFilter.setInputData(polyData)

  const mapper = vtkMapper.newInstance()
  mapper.setInputConnection(tubeFilter.getOutputPort())
  mapper.setScalarVisibility(false)

  const actor = vtkActor.newInstance()
  actor.setMapper(mapper)
  const property = actor.getProperty()
  property.setColor(0.92, 0.035, 0.025)
  property.setOpacity(0.94)
  property.setAmbient(0.28)
  property.setDiffuse(0.78)
  property.setSpecular(0.3)
  property.setSpecularPower(22)

  const tube = { actor, mapper, tubeFilter, polyData, points, lines }
  updateNerveCanalTube(tube, data)
  return tube
}

export function deleteNerveCanalTube(tube: NerveCanalTube | null | undefined) {
  if (!tube) return
  tube.actor?.delete?.()
  tube.mapper?.delete?.()
  tube.tubeFilter?.delete?.()
  tube.polyData?.delete?.()
  tube.points?.delete?.()
  tube.lines?.delete?.()
}
