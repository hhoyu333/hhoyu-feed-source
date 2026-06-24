// ── HHOYU Imaging — Renderer Geometry Shim ──
//
// @deprecated All geometry is now computed by packages/imaging-engine/src/geometry/.
// This file is a synchronous re-export shim for backward compatibility.
// No new coordinate math should be added here.
//
// Cutover date: 2026-06-14 (Batch C Step 2)
// Source of truth: packages/imaging-engine/src/geometry/

import type { Matrix3x3, Point3D, VolumeGeometry } from './contracts'

// ── Re-export from imaging-engine geometry (pure math, zero deps) ──
export {
  createVolumeGeometry,
  worldToVoxel as patientToVoxel,
  voxelToWorld as voxelToPatient,
  coordinateRoundTripError,
} from '../../../packages/imaging-engine/src/geometry/coordinate-transform'

export { invertMat3x3 as invertMatrix3x3 } from '../../../packages/imaging-engine/src/geometry/matrix-utils'

// ── SINGLE SOURCE OF TRUTH: World center calculator ──
// All viewers (MPR, 3D, CPR, nerve overlap) MUST use this function.
// Do NOT compute center independently in each viewer.
export function computeWorldCenter(geometry: VolumeGeometry): [number, number, number] {
  const { dimensions, spacing, origin, direction } = geometry
  const scaled = [
    Math.max(0, dimensions[0] - 1) * 0.5 * spacing[0],
    Math.max(0, dimensions[1] - 1) * 0.5 * spacing[1],
    Math.max(0, dimensions[2] - 1) * 0.5 * spacing[2],
  ]
  return [
    origin[0] + direction[0] * scaled[0] + direction[1] * scaled[1] + direction[2] * scaled[2],
    origin[1] + direction[3] * scaled[0] + direction[4] * scaled[1] + direction[5] * scaled[2],
    origin[2] + direction[6] * scaled[0] + direction[7] * scaled[1] + direction[8] * scaled[2],
  ]
}

// ── Legacy type export (unchanged for callers) ──
export type GeometryInput = {
  dimensions?: number[]
  spacing?: number[]
  pixelSpacing?: number[]
  sliceThickness?: number
  origin?: number[]
  direction?: number[]
}
