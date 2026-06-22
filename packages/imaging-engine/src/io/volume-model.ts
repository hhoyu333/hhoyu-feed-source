// ── HHOYU Imaging Engine — Volume Model ──
//
// Standardized internal representation for all medical image volumes.
// This is the single format that enters the compute kernel.
// Everything above this file (DICOM, ITK, NIfTI) must convert to this model first.

import type { VolumeGeometry } from '../geometry/coordinate-transform'

export interface VolumeModel {
  /** Unique identifier (seriesInstanceUid or generated UUID) */
  volumeId: string

  /** DICOM or equivalent metadata */
  metadata: VolumeMetadata

  /** Standardized geometry (spacing, origin, direction, dimensions) */
  geometry: VolumeGeometry

  /** Estimated memory footprint in bytes */
  estimatedMemoryBytes: number

  /** Whether the volume has been validated and normalized */
  normalized: boolean

  /** ISO 8601 timestamp of creation */
  createdAt: string
}

export interface VolumeMetadata {
  /** DICOM Series Instance UID */
  seriesInstanceUid?: string

  /** DICOM Study Instance UID */
  studyInstanceUid?: string

  /** Human-readable series description */
  seriesDescription?: string

  /** Modality (CT, MR, etc.) */
  modality?: string

  /** Number of slices in the series */
  sliceCount: number

  /** Pixel matrix dimensions per slice */
  rows: number
  columns: number

  /** Bits per pixel (8, 16, 32) */
  bitsAllocated: number

  /** Pixel representation (0 = unsigned, 1 = signed) */
  pixelRepresentation: number

  /** Manufacturer name */
  manufacturer?: string

  /** Patient name (anonymized if needed) */
  patientName?: string
  patientId?: string
}

/**
 * Raw input from any DICOM loader.
 * This is what the adapter layer receives before normalization.
 */
export interface VolumeInput {
  /** Source path or identifier for diagnostics */
  source: string

  /** Raw dimensions from the source */
  dimensions: { x: number; y: number; z: number }

  /** Raw spacing (mm per voxel) */
  spacing: { x: number; y: number; z: number }

  /** Raw origin (world-coordinate of voxel [0,0,0]) */
  origin: { x: number; y: number; z: number }

  /** Direction cosine matrix (flattened 3×3) */
  direction: number[]

  /** Optional DICOM metadata */
  metadata?: Partial<VolumeMetadata>
}

/**
 * Validation issue found during normalization.
 */
export interface VolumeIssue {
  severity: 'error' | 'warning'
  field: string
  message: string
  autoFixed?: boolean
}
