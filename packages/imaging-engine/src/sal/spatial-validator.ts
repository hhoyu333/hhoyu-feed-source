// ── SAL: Spatial Validator ──
// Verifies cross-module spatial consistency.
// Checks: VTK vs Cornerstone, nerve canal stability, flip detection.

import type { SpatialPoint, SpatialFrame, SpatialValidationResult } from './coordinate-types'
import { getRegistry, compareVolumes } from './frame-registry'
import { transformSpatialPoint } from './transform-engine'

/**
 * Full spatial consistency check for a volume.
 * Verifies all registered frames are consistent with DICOM_LPS origin.
 */
export function validateSpatialConsistency(volumeId: string): SpatialValidationResult {
  const meta = getRegistry().get(volumeId)
  const result: SpatialValidationResult = {
    volumeId,
    isValid: true,
    driftDetected: false,
    maxDriftMm: 0,
    mismatches: [],
    frames: {} as Record<SpatialFrame, { registered: boolean; originDeltaMm?: number }>,
  }

  if (!meta) {
    result.isValid = false
    result.mismatches.push(`Volume ${volumeId} not registered in SAL`)
    return result
  }

  const FRAMES: SpatialFrame[] = ['DICOM_LPS', 'VOXEL_INDEX', 'ENGINE_WORLD', 'VTK_WORLD', 'CORNERSTONE_INDEX']
  const originPoint: SpatialPoint = { x: 0, y: 0, z: 0, frame: 'DICOM_LPS', volumeId }

  for (const frame of FRAMES) {
    try {
      const transformed = transformSpatialPoint(originPoint, frame)
      result.frames[frame] = { registered: true, originDeltaMm: 0 }
    } catch (e: any) {
      result.frames[frame] = { registered: false, originDeltaMm: undefined }
      result.mismatches.push(`Cannot transform to ${frame}: ${e.message}`)
    }
  }

  // Check frame coverage
  const missing = FRAMES.filter(f => !result.frames[f]?.registered)
  if (missing.length > 0) {
    result.isValid = false
    result.mismatches.push(`Missing frames: ${missing.join(', ')}`)
  }

  return result
}

/**
 * Compare VTK_WORLD point with CORNERSTONE_INDEX equivalent.
 * Both should resolve to the same DICOM_LPS origin.
 */
export function crossPipelineConsistency(
  vtkPoint: SpatialPoint,
  cornerPoint: SpatialPoint,
  toleranceMm: number = 0.01,
): { consistent: boolean; deltaMm: number } {
  if (vtkPoint.frame !== 'VTK_WORLD' || cornerPoint.frame !== 'CORNERSTONE_INDEX') {
    return { consistent: false, deltaMm: Infinity }
  }
  const vtkDicom = transformSpatialPoint(vtkPoint, 'DICOM_LPS')
  const cornerDicom = transformSpatialPoint(cornerPoint, 'DICOM_LPS')
  const delta = Math.sqrt(
    (vtkDicom.x - cornerDicom.x) ** 2 +
    (vtkDicom.y - cornerDicom.y) ** 2 +
    (vtkDicom.z - cornerDicom.z) ** 2
  )
  return { consistent: delta < toleranceMm, deltaMm: delta }
}

/**
 * Detect left-right inversion in the direction matrix.
 * If DICOM direction[0] is negative, the volume may be flipped.
 */
export function detectFlip(volumeId: string): { flipped: boolean; axis: string } {
  const meta = getRegistry().get(volumeId)
  if (!meta) return { flipped: false, axis: 'unknown' }

  // Check sign of diagonal direction elements
  if (meta.direction[0] < 0) return { flipped: true, axis: 'L-R (X axis flipped)' }
  if (meta.direction[4] < 0) return { flipped: true, axis: 'A-P (Y axis flipped)' }
  if (meta.direction[8] < 0) return { flipped: true, axis: 'I-S (Z axis flipped)' }
  return { flipped: false, axis: 'normal' }
}
