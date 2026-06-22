// ── HHOYU Imaging Engine — Coordinate Transforms ──
//
// world ↔ voxel ↔ screen transforms.
// Pure math — no state, no IO, no UI dependency.
//
// Migrated from: src/imaging/core/imagingCoordinateService.ts (Batch C Step 1)

import {
  IDENTITY_3X3,
  invertMat3x3,
  mat3MultVec3,
  vec3Sub,
  vec3DivScalar,
  vec3MultScalar,
  vec3Add,
  vec3Length,
  type Mat3x3,
  type Vec3,
} from './matrix-utils'

// ── Types ──

export interface VolumeGeometry {
  dimensions: [number, number, number]
  spacing: [number, number, number]
  origin: [number, number, number]
  direction: Mat3x3
}

export interface GeometryInput {
  dimensions?: number[]
  spacing?: number[]
  pixelSpacing?: number[]
  sliceThickness?: number
  origin?: number[]
  direction?: number[]
}

// ── Helpers ──

function finiteOr(value: unknown, fallback: number): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function positiveOr(value: unknown, fallback: number): number {
  const n = finiteOr(value, fallback)
  return n > 0 ? n : fallback
}

function vector3(values: number[] | undefined, fallback: Vec3): Vec3 {
  return [
    finiteOr(values?.[0], fallback[0]),
    finiteOr(values?.[1], fallback[1]),
    finiteOr(values?.[2], fallback[2]),
  ]
}

function direction3(values: number[] | undefined): Mat3x3 {
  if (!values || values.length < 9) return [...IDENTITY_3X3] as Mat3x3
  return values.slice(0, 9).map((value, index) =>
    finiteOr(value, IDENTITY_3X3[index]),
  ) as Mat3x3
}

// ── Volume Geometry ──

/**
 * Build a VolumeGeometry from raw DICOM metadata.
 * Handles missing/NaN values with safe fallbacks.
 */
export function createVolumeGeometry(input: GeometryInput): VolumeGeometry {
  const pixelSpacing = input.pixelSpacing || input.spacing
  return {
    dimensions: [
      Math.max(1, Math.round(positiveOr(input.dimensions?.[0], 1))),
      Math.max(1, Math.round(positiveOr(input.dimensions?.[1], 1))),
      Math.max(1, Math.round(positiveOr(input.dimensions?.[2], 1))),
    ],
    spacing: [
      positiveOr(input.spacing?.[0] ?? pixelSpacing?.[0], 1),
      positiveOr(input.spacing?.[1] ?? pixelSpacing?.[1], 1),
      positiveOr(input.spacing?.[2] ?? input.sliceThickness, 1),
    ],
    origin: vector3(input.origin, [0, 0, 0]),
    direction: direction3(input.direction),
  }
}

// ── World ↔ Voxel ──

/**
 * Convert a point from world coordinates (mm) to voxel index space.
 */
export function worldToVoxel(
  point: { x: number; y: number; z: number },
  geometry: VolumeGeometry,
): { x: number; y: number; z: number } {
  const invDir = invertMat3x3(geometry.direction)
  if (!invDir) return { x: 0, y: 0, z: 0 }

  const offset: Vec3 = [
    point.x - geometry.origin[0],
    point.y - geometry.origin[1],
    point.z - geometry.origin[2],
  ]

  const rawVoxel = mat3MultVec3(invDir, offset)

  return {
    x: rawVoxel[0] / geometry.spacing[0],
    y: rawVoxel[1] / geometry.spacing[1],
    z: rawVoxel[2] / geometry.spacing[2],
  }
}

/**
 * Convert a point from voxel index space to world coordinates (mm).
 */
export function voxelToWorld(
  point: { x: number; y: number; z: number },
  geometry: VolumeGeometry,
): { x: number; y: number; z: number } {
  const scaled: Vec3 = [
    point.x * geometry.spacing[0],
    point.y * geometry.spacing[1],
    point.z * geometry.spacing[2],
  ]

  const worldOffset = mat3MultVec3(geometry.direction, scaled)

  return {
    x: geometry.origin[0] + worldOffset[0],
    y: geometry.origin[1] + worldOffset[1],
    z: geometry.origin[2] + worldOffset[2],
  }
}

/**
 * Compute the round-trip error when converting world → voxel → world.
 * Returns the Euclidean distance (mm) between original and restored points.
 * Should be near-zero for well-conditioned geometry.
 */
export function coordinateRoundTripError(
  point: { x: number; y: number; z: number },
  geometry: VolumeGeometry,
): number {
  const restored = voxelToWorld(worldToVoxel(point, geometry), geometry)
  return vec3Length([
    restored.x - point.x,
    restored.y - point.y,
    restored.z - point.z,
  ])
}
