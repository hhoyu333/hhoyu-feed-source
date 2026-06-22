// ── SAL: Transform Engine ──
// The ONLY place in the system that performs spatial coordinate transforms.
// All modules must go through here — no local patientToVoxel allowed.
//
// Transform graph:
//   DICOM_LPS ←→ VOXEL_INDEX (via origin/spacing/direction)
//   VOXEL_INDEX ←→ ENGINE_WORLD (via direction matrix)
//   ENGINE_WORLD ←→ VTK_WORLD (identity, same space)
//   VOXEL_INDEX ←→ CORNERSTONE_INDEX (inverse mapping)
//   VTK_WORLD ←→ DISPLAY_CANVAS (via vtkRenderer.worldToDisplay)

import type { SpatialPoint, SpatialFrame, VolumeSpatialMetadata } from './coordinate-types'
import { getVolumeMetadata, logTransform } from './frame-registry'

// ── Matrix helpers ──
function matMul(m: number[], v: [number,number,number]): [number,number,number] {
  return [
    m[0]*v[0] + m[1]*v[1] + m[2]*v[2],
    m[3]*v[0] + m[4]*v[1] + m[5]*v[2],
    m[6]*v[0] + m[7]*v[1] + m[8]*v[2],
  ]
}

function matInv3x3(m: number[]): number[] | null {
  const det = m[0]*(m[4]*m[8]-m[5]*m[7]) - m[1]*(m[3]*m[8]-m[5]*m[6]) + m[2]*(m[3]*m[7]-m[4]*m[6])
  if (Math.abs(det) < 1e-12) return null
  const invDet = 1 / det
  return [
    (m[4]*m[8]-m[5]*m[7])*invDet, (m[2]*m[7]-m[1]*m[8])*invDet, (m[1]*m[5]-m[2]*m[4])*invDet,
    (m[5]*m[6]-m[3]*m[8])*invDet, (m[0]*m[8]-m[2]*m[6])*invDet, (m[2]*m[3]-m[0]*m[5])*invDet,
    (m[3]*m[7]-m[4]*m[6])*invDet, (m[1]*m[6]-m[0]*m[7])*invDet, (m[0]*m[4]-m[1]*m[3])*invDet,
  ]
}

// ── Frame transforms ──
function dicomToVoxel(p: SpatialPoint, meta: VolumeSpatialMetadata): SpatialPoint {
  // voxel = direction^(-1) * (point - origin) / spacing
  const invDir = matInv3x3(meta.direction)
  if (!invDir) throw new Error(`[SAL] singular direction matrix for volume ${p.volumeId}`)
  const offset: [number,number,number] = [
    (p.x - meta.origin[0]) / meta.spacing[0],
    (p.y - meta.origin[1]) / meta.spacing[1],
    (p.z - meta.origin[2]) / meta.spacing[2],
  ]
  const vox = matMul(invDir, offset)
  return { x: Math.round(vox[0]), y: Math.round(vox[1]), z: Math.round(vox[2]), frame: 'VOXEL_INDEX', volumeId: p.volumeId }
}

function voxelToDicom(p: SpatialPoint, meta: VolumeSpatialMetadata): SpatialPoint {
  // world = direction * (voxel * spacing) + origin
  const scaled: [number,number,number] = [
    p.x * meta.spacing[0],
    p.y * meta.spacing[1],
    p.z * meta.spacing[2],
  ]
  const w = matMul(meta.direction, scaled)
  return { x: w[0] + meta.origin[0], y: w[1] + meta.origin[1], z: w[2] + meta.origin[2], frame: 'DICOM_LPS', volumeId: p.volumeId }
}

function voxelToEngineWorld(p: SpatialPoint, meta: VolumeSpatialMetadata): SpatialPoint {
  // Engine world = DICOM LPS (same transform)
  return voxelToDicom(p, meta)
}

function engineWorldToVoxel(p: SpatialPoint, meta: VolumeSpatialMetadata): SpatialPoint {
  return dicomToVoxel({ ...p, frame: 'DICOM_LPS' }, meta)
}

// Dicom LPS → Engine World is identity
// Engine World → VTK World is identity
// Cornerstone Index = Voxel Index (inverse mapping)

/**
 * Convert a spatial point from one frame to another.
 * This is the ONLY function allowed to do coordinate transforms.
 */
export function transformSpatialPoint(
  point: SpatialPoint,
  target: SpatialFrame,
  debugInfo?: string,
): SpatialPoint {
  if (point.frame === target) return point

  const meta = getVolumeMetadata(point.volumeId)
  if (!meta) throw new Error(`[SAL] Volume not registered: ${point.volumeId}`)

  logTransform(point.volumeId, point.frame, target)

  // ── Direct path table ──
  // Identity cases
  if (point.frame === 'ENGINE_WORLD' && target === 'VTK_WORLD') return { ...point, frame: target }
  if (point.frame === 'VTK_WORLD' && target === 'ENGINE_WORLD') return { ...point, frame: target }

  // DICOM_LPS ↔ VOXEL_INDEX
  if (point.frame === 'DICOM_LPS' && target === 'VOXEL_INDEX') return dicomToVoxel(point, meta)
  if (point.frame === 'VOXEL_INDEX' && target === 'DICOM_LPS') return voxelToDicom(point, meta)

  // VOXEL_INDEX → ENGINE_WORLD
  if (point.frame === 'VOXEL_INDEX' && target === 'ENGINE_WORLD') return voxelToEngineWorld(point, meta)
  // ENGINE_WORLD → VOXEL_INDEX
  if (point.frame === 'ENGINE_WORLD' && target === 'VOXEL_INDEX') return engineWorldToVoxel(point, meta)

  // CORNERSTONE_INDEX ↔ VOXEL_INDEX (identical, both ijk)
  if (point.frame === 'CORNERSTONE_INDEX' && target === 'VOXEL_INDEX')
    return { ...point, frame: target }
  if (point.frame === 'VOXEL_INDEX' && target === 'CORNERSTONE_INDEX')
    return { ...point, frame: target }

  // VTK_WORLD → DICOM_LPS (through ENGINE_WORLD identity)
  if (point.frame === 'VTK_WORLD' && target === 'DICOM_LPS')
    return transformSpatialPoint({ ...point, frame: 'ENGINE_WORLD' }, target, debugInfo)
  if (point.frame === 'DICOM_LPS' && target === 'VTK_WORLD')
    return transformSpatialPoint({ ...point, frame: 'ENGINE_WORLD' }, target, debugInfo)

  // Multi-hop: go through DICOM_LPS as intermediate
  const lps = transformSpatialPoint(point, 'DICOM_LPS', debugInfo)
  return transformSpatialPoint(lps, target, debugInfo)
}

/** Convenience: create a spatial point in a given frame */
export function createSpatialPoint(
  x: number, y: number, z: number, frame: SpatialFrame, volumeId: string,
): SpatialPoint {
  return { x, y, z, frame, volumeId }
}
