// ── HHOYU Imaging Engine — Volume Normalizer ──
//
// Standardizes spacing, origin, and direction from raw DICOM input.
// Outputs a validated VolumeModel ready for engine ingestion.

import type { VolumeInput, VolumeModel, VolumeMetadata, VolumeIssue } from './volume-model'
import { createVolumeGeometry, type VolumeGeometry } from '../geometry/coordinate-transform'

export interface NormalizeResult {
  ok: boolean
  model?: VolumeModel
  issues: VolumeIssue[]
}

/**
 * Normalize a validated VolumeInput into a standardized VolumeModel.
 * - Ensures direction matrix is 3×3 identity or valid rotation
 * - Ensures spacing values are positive
 * - Creates VolumeGeometry via the frozen compute kernel
 * - Estimates memory footprint
 */
export function normalizeVolume(input: VolumeInput, volumeId: string): NormalizeResult {
  const issues: VolumeIssue[] = []

  // ── Geometry normalization via compute kernel ──
  const geometry = createVolumeGeometry({
    dimensions: [input.dimensions.x, input.dimensions.y, input.dimensions.z],
    spacing: [input.spacing.x, input.spacing.y, input.spacing.z],
    origin: [input.origin.x, input.origin.y, input.origin.z],
    direction: input.direction,
  })

  // ── Post-normalization validation ──
  if (geometry.dimensions.some(d => d <= 1)) {
    issues.push({ severity: 'error', field: 'geometry.dimensions', message: `Invalid: ${geometry.dimensions}` })
  }
  if (geometry.spacing.some(s => s <= 0)) {
    issues.push({ severity: 'error', field: 'geometry.spacing', message: `Non-positive spacing` })
  }

  // ── Memory estimation ──
  const voxels = geometry.dimensions[0] * geometry.dimensions[1] * geometry.dimensions[2]
  const bytesPerVoxel = (input.metadata?.bitsAllocated ?? 16) / 8
  const estimatedMemoryBytes = voxels * bytesPerVoxel

  if (estimatedMemoryBytes > 4 * 1024 * 1024 * 1024) {
    issues.push({ severity: 'warning', field: 'memory', message: `Volume exceeds 4GB: ${(estimatedMemoryBytes / 1024 / 1024 / 1024).toFixed(1)}GB` })
  }

  const hasErrors = issues.some(i => i.severity === 'error')
  if (hasErrors) {
    return { ok: false, issues }
  }

  // ── Build VolumeModel ──
  const baseMeta = input.metadata ?? {}
  const metadata: VolumeMetadata = {
    seriesInstanceUid: baseMeta.seriesInstanceUid,
    studyInstanceUid: baseMeta.studyInstanceUid,
    seriesDescription: baseMeta.seriesDescription,
    modality: baseMeta.modality ?? 'CT',
    sliceCount: geometry.dimensions[2],
    rows: geometry.dimensions[1],
    columns: geometry.dimensions[0],
    bitsAllocated: baseMeta.bitsAllocated ?? 16,
    pixelRepresentation: baseMeta.pixelRepresentation ?? 0,
    manufacturer: baseMeta.manufacturer,
    patientName: baseMeta.patientName,
    patientId: baseMeta.patientId,
  }

  const model: VolumeModel = {
    volumeId,
    metadata,
    geometry,
    estimatedMemoryBytes,
    normalized: true,
    createdAt: new Date().toISOString(),
  }

  return { ok: true, model, issues }
}
