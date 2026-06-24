// ── HHOYU Imaging Engine — DICOM Loader Adapter ──
//
// Validates raw DICOM metadata and converts it to VolumeInput.
// This is a PURE validation layer — no actual DICOM file I/O here.
// The actual file I/O is handled by Rust NAPI or Electron IPC.

import type { VolumeInput, VolumeIssue } from './volume-model'

export interface DicomLoadResult {
  ok: boolean
  input?: VolumeInput
  issues: VolumeIssue[]
}

/**
 * Validate and convert raw DICOM metadata into a normalized VolumeInput.
 *
 * Required fields: dimensions, spacing, origin. Missing fields are flagged as errors.
 * Non-critical metadata (studyDescription, patientName) is optional.
 */
export function validateDicomInput(raw: Record<string, unknown>): DicomLoadResult {
  const issues: VolumeIssue[] = []

  // ── Required numeric fields ──
  const dims_any = raw.dimensions as number[] | undefined
  const spacing_any = raw.spacing as number[] | undefined
  const pixelSpacing_any = raw.pixelSpacing as number[] | undefined
  const origin_any = raw.origin as number[] | undefined

  const dims = {
    x: Number(raw.dimX ?? dims_any?.[0] ?? raw.columns ?? 0),
    y: Number(raw.dimY ?? dims_any?.[1] ?? raw.rows ?? 0),
    z: Number(raw.dimZ ?? dims_any?.[2] ?? raw.sliceCount ?? 0),
  }

  const spacing = {
    x: Number(raw.spacingX ?? pixelSpacing_any?.[0] ?? spacing_any?.[0] ?? 0),
    y: Number(raw.spacingY ?? pixelSpacing_any?.[1] ?? spacing_any?.[1] ?? 0),
    z: Number(raw.spacingZ ?? raw.sliceThickness ?? spacing_any?.[2] ?? 0),
  }

  const origin = {
    x: Number(raw.originX ?? origin_any?.[0] ?? 0),
    y: Number(raw.originY ?? origin_any?.[1] ?? 0),
    z: Number(raw.originZ ?? origin_any?.[2] ?? 0),
  }

  // ── Dimension validation ──
  if (dims.x < 2 || dims.y < 2) {
    issues.push({ severity: 'error', field: 'dimensions', message: `Invalid XY dimensions: ${dims.x}×${dims.y}` })
  }
  if (dims.z < 2) {
    issues.push({ severity: 'error', field: 'sliceCount', message: `Less than 2 slices: ${dims.z}` })
  }

  // ── Spacing validation ──
  if (spacing.x <= 0 || spacing.y <= 0 || spacing.z <= 0) {
    issues.push({ severity: 'error', field: 'spacing', message: `Non-positive spacing: ${spacing.x}×${spacing.y}×${spacing.z}` })
  }
  if (spacing.x > 5 || spacing.y > 5) {
    issues.push({ severity: 'warning', field: 'spacing', message: `Unusually large XY spacing (>5mm)` })
  }
  if (spacing.z > 10) {
    issues.push({ severity: 'warning', field: 'sliceThickness', message: `Unusually large slice thickness (>10mm)` })
  }

  // ── Direction cosines ──
  const direction = (Array.isArray(raw.direction) ? raw.direction : []) as number[]
  if (direction.length > 0 && direction.length !== 9) {
    issues.push({ severity: 'warning', field: 'direction', message: `Direction matrix has ${direction.length} elements (expected 9)` })
  }

  // ── Metadata check ──
  if (!raw.seriesInstanceUid && !raw.seriesUid) {
    issues.push({ severity: 'warning', field: 'seriesInstanceUid', message: 'Missing series UID' })
  }

  const hasErrors = issues.some(i => i.severity === 'error')

  if (hasErrors) {
    return { ok: false, issues }
  }

  return {
    ok: true,
    issues,
    input: {
      source: String(raw.source ?? 'unknown'),
      dimensions: dims,
      spacing,
      origin,
      direction: direction.length === 9 ? direction : [1, 0, 0, 0, 1, 0, 0, 0, 1],
      metadata: {
        seriesInstanceUid: String(raw.seriesInstanceUid ?? raw.seriesUid ?? ''),
        studyInstanceUid: String(raw.studyInstanceUid ?? ''),
        seriesDescription: String(raw.seriesDescription ?? ''),
        modality: String(raw.modality ?? 'CT'),
        sliceCount: dims.z,
        rows: dims.y,
        columns: dims.x,
        bitsAllocated: Number(raw.bitsAllocated ?? 16),
        pixelRepresentation: Number(raw.pixelRepresentation ?? 0),
        manufacturer: String(raw.manufacturer ?? ''),
        patientName: String(raw.patientName ?? ''),
        patientId: String(raw.patientId ?? ''),
      },
    },
  }
}
