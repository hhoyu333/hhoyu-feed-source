// ── HHOYU Imaging Shared Types (barrel) ──
// Consumed by: Electron renderer, Rust napi-rs bindings, server API
// DO NOT import platform-specific modules into this file.

// ── Re-exports from engine-* (new Batch A types) ──
export type {
  ImagingRequestId,
  ImagingEngineCommandType,
  ImagingEngineCommand,
} from './engine-commands'

export type {
  ImagingEngineErrorCode,
  ImagingEngineError,
  ImagingEngineTypedError,
} from './engine-errors'

export type {
  ImagingEngineResult,
  ImagingEngineProgress,
} from './engine-results'

// ── Domain types (consolidated from engine-types.ts) ──
export type {
  Vector3D,
  Matrix3x3,
  VolumeGeometry,
  VolumeMetadata,
  DicomSeriesInfo,
  DicomScanEntry,
  DicomScanResult,
  MprPlane,
  MprPlaneState,
  MprTripleResult,
  CprCurvePoint,
  CprRequest,
  CprResult,
  NerveCanalPoint,
  NerveCanalCurve,
  NerveCanalUpdateRequest,
  DistanceToCanalResult,
  ImplantPlanState,
  MeasurementType,
  MeasurementRequest,
  MeasurementResult,
  ScreenshotRequest,
  StlExportOptions,
  ExportFormat,
  GpuStatus,
} from './engine-types'

// ─────────────────────────────────────────────────
// Legacy types — maintained for backward compatibility
// These will be removed in Batch A Step 2.
// ─────────────────────────────────────────────────

/** @deprecated Migrate to `engine-types.ts`. Keep for backward compatibility. */
export type { Point3D } from './engine-types'

/** 3D Point in world coordinates (mm) */
export interface Point3DLegacy {
  x: number
  y: number
  z: number
}

/** 3D Vector */
export interface Vector3DLegacy {
  x: number
  y: number
  z: number
}

/** MPR plane identifiers */
export type MprPlaneLegacy = 'axial' | 'coronal' | 'sagittal'

/** ── DICOM Metadata ── */

export interface DicomSeriesMetadata {
  seriesInstanceUid: string
  seriesNumber: string
  seriesDescription: string
  modality: string
  manufacturer: string
  rows: number
  columns: number
  bitsAllocated: number
  bitsStored: number
  pixelRepresentation: number
  sliceCount: number
  spacingRow: number
  spacingCol: number
  sliceThickness: number
  imageOrientation: number[]
  imagePosition: number[]
  volumeSizeBytes: number
  estimatedMemoryMB: number
}

export interface SeriesScanEntry {
  seriesInstanceUid: string
  seriesNumber: string
  seriesDescription: string
  modality: string
  sliceCount: number
  filePaths: string[]
  totalSizeBytes: number
  metadata?: DicomSeriesMetadata
}

export interface SeriesScanResult {
  series: Record<string, SeriesScanEntry>
  totalFiles: number
  totalSizeBytes: number
  errors: string[]
}

/** ── Loaded Series Handle ── */

export interface LoadedSeriesHandle {
  handleId: string
  metadata: DicomSeriesMetadata
  sliceCount: number
  axialSize: [number, number]
}

/** ── Slice Data ── */

export interface SliceBuffer {
  plane: MprPlaneLegacy
  index: number
  width: number
  height: number
  pixelData: ArrayBuffer
  bitsAllocated: number
  windowCenter: number
  windowWidth: number
  position: Point3DLegacy
  spacing: [number, number]
}

/** ── Volume ── */

export type VolumeQuality = 'fast' | 'standard' | 'high'

export interface VolumePreviewBuffer {
  dimensions: [number, number, number]
  spacing: [number, number, number]
  data: ArrayBuffer
  bitsAllocated: number
}

/** ── Measurements ── */

export interface MeasurementResultLegacy {
  type: 'length' | 'angle' | 'roi_area'
  value: number
  unit: string
  points: Point3DLegacy[]
}

export interface ImagingMeasurement {
  id?: string
  type: 'length' | 'angle' | 'roi_area'
  points: Point3DLegacy[]
  value: number
  unit: string
  label: string
  createdAt?: string
}

/** ── Nerve Canal ── */

export interface NerveCanalPointLegacy {
  position: Point3DLegacy
  sliceIndex: number
  radius: number
}

export interface NerveCanalCurveLegacy {
  side: 'left' | 'right'
  points: NerveCanalPointLegacy[]
  interpolatedPoints: Point3DLegacy[]
}

export interface DistanceResult {
  distance: number
  closestPointOnCanal: Point3DLegacy
  warning: boolean
}

export interface ImagingNerveCanal {
  id?: string
  side: 'left' | 'right'
  points: NerveCanalPointLegacy[]
  createdAt?: string
}

/** ── Export / Assets ── */

export interface ExportConfig {
  quality: number
  maxWidth: number
  includeThumbnail: boolean
  thumbnailSize: number
  format: 'webp' | 'jpeg' | 'png'
}

export interface CaseAssetBundle {
  cover?: ArrayBuffer
  axial?: ArrayBuffer
  coronal?: ArrayBuffer
  sagittal?: ArrayBuffer
  volume3d?: ArrayBuffer
  measurements: ImagingMeasurement[]
  nerveCanals: ImagingNerveCanal[]
  anonymizedMetadata: Partial<DicomSeriesMetadata>
}

/** ── GPU / Performance ── */

export interface GpuStatusLegacy {
  vendor: string
  renderer: string
  webgl2: boolean
  webgpu: boolean
  memoryMB: number
  hardwareAcceleration: boolean
}

export type PerformanceProfile = 'fast' | 'standard' | 'high'

/** ── Cloud API Types ── */

export interface ImagingCaseCreate {
  localCaseId: string
  seriesMetadata: Partial<DicomSeriesMetadata>
  visibility: 'private' | 'shared'
  source: 'pc_client'
  anonymized: boolean
}

export interface ImagingCase {
  id: number
  localCaseId: string
  user_id: number
  visibility: string
  source: string
  anonymized: boolean
  assetCount: number
  created_at: string
  updated_at: string
}

export type ImagingAssetType =
  | 'dicom_cover'
  | 'cbct_slice'
  | 'cbct_mpr'
  | 'cbct_3d'
  | 'cbct_measurement'
  | 'cbct_canal'

export interface ImagingAsset {
  id: number
  caseId: number
  assetType: ImagingAssetType
  url: string
  thumbnailUrl: string
  metadata?: Record<string, unknown>
  createdAt: string
}
