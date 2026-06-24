import type { Point3D, VolumeGeometry } from '../core/contracts'
import { patientToVoxel, voxelToPatient } from '../core/imagingCoordinateService'

export function volumePatientCorners(geometry: VolumeGeometry): Point3D[] {
  const max = geometry.dimensions.map(value => Math.max(0, value - 1))
  return [0, max[0]].flatMap(x => [0, max[1]].flatMap(y =>
    [0, max[2]].map(z => voxelToPatient({ x, y, z }, geometry))))
}

export function boundsFromPatientPoints(points: Point3D[]): [number, number, number, number, number, number] {
  return [
    Math.min(...points.map(point => point.x)), Math.max(...points.map(point => point.x)),
    Math.min(...points.map(point => point.y)), Math.max(...points.map(point => point.y)),
    Math.min(...points.map(point => point.z)), Math.max(...points.map(point => point.z)),
  ] as [number, number, number, number, number, number]
}

export function maximumPatientVoxelRoundTripError(geometry: VolumeGeometry, points = volumePatientCorners(geometry)) {
  return Math.max(...points.map(point => {
    const roundTrip = voxelToPatient(patientToVoxel(point, geometry), geometry)
    return Math.hypot(roundTrip.x - point.x, roundTrip.y - point.y, roundTrip.z - point.z)
  }))
}

export function validateMeshBoundsInVolume(
  meshBounds: ArrayLike<number>,
  geometry: VolumeGeometry,
  toleranceMm = 0.5,
) {
  const volumeBounds = boundsFromPatientPoints(volumePatientCorners(geometry))
  const deltas = [
    volumeBounds[0] - Number(meshBounds[0]), Number(meshBounds[1]) - volumeBounds[1],
    volumeBounds[2] - Number(meshBounds[2]), Number(meshBounds[3]) - volumeBounds[3],
    volumeBounds[4] - Number(meshBounds[4]), Number(meshBounds[5]) - volumeBounds[5],
  ].map(value => Math.max(0, value))
  return { pass: Math.max(...deltas) <= toleranceMm, volumeBounds, meshBounds: Array.from(meshBounds, Number), deltas }
}
