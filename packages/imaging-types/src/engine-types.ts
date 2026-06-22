// ── HHOYU Imaging Engine — Domain Types ──
// Base imaging types shared across all layers.
// DO NOT import React, VTK, Electron, or any runtime modules.

// ──────────────── 3D Primitives ────────────────

export interface Point3D {
  x: number
  y: number
  z: number
}

export type Vector3D = Point3D

export type Matrix3x3 = [
  number, number, number,
  number, number, number,
  number, number, number,
]

// ──────────────── Volume ────────────────

export interface VolumeGeometry {
  dimensions: [number, number, number]
  spacing: [number, number, number]
  origin: [number, number, number]
  direction: Matrix3x3
}

export interface VolumeMetadata {
  handleId: string
  seriesInstanceUid: string
  sliceCount: number
  rows: number
  columns: number
  bitsAllocated: number
  pixelRepresentation: number
  geometry: VolumeGeometry
  estimatedMemoryBytes: number
}

// ──────────────── DICOM ────────────────

export interface DicomSeriesInfo {
  seriesInstanceUid: string
  seriesNumber: string
  seriesDescription: string
  studyInstanceUid?: string
  studyDescription?: string
  patientName?: string
  patientId?: string
  modality: string
  manufacturer?: string
  studyDate?: string
  sliceCount: number
  rows: number
  columns: number
  bitsAllocated: number
}

export interface DicomScanEntry {
  seriesInstanceUid: string
  seriesNumber: string
  seriesDescription: string
  modality: string
  sliceCount: number
  filePaths: string[]
  totalSizeBytes: number
  metadata?: DicomSeriesInfo
}

export interface DicomScanResult {
  series: Record<string, DicomScanEntry>
  totalFiles: number
  totalSizeBytes: number
  errors: string[]
}

// ──────────────── MPR ────────────────

export type MprPlane = 'axial' | 'coronal' | 'sagittal'

export interface MprPlaneState {
  plane: MprPlane
  index: number
  origin: [number, number, number]
  normal: [number, number, number]
  spacing: [number, number]
  dimensions: [number, number]
}

export interface MprTripleResult {
  axial: MprPlaneState
  coronal: MprPlaneState
  sagittal: MprPlaneState
}

// ──────────────── CPR ────────────────

export interface CprCurvePoint {
  x: number
  y: number
  z: number
  /** Optional curve index for arch-registered points */
  curveIndex?: number
}

export interface CprRequest {
  handleId: string
  curvePoints: CprCurvePoint[]
  stripWidthMm: number
  outputHeightPx: number
  projectionMode: 'mip' | 'average'
  surfaceOffsetMm?: number
  crossSectionAngleDeg?: number
}

export interface CprResult {
  imageData: ArrayBuffer
  width: number
  height: number
}

// ──────────────── Nerve Canal ────────────────

export interface NerveCanalPoint {
  position: Point3D
  sliceIndex?: number
  radius: number
}

export interface NerveCanalCurve {
  side: 'left' | 'right'
  points: NerveCanalPoint[]
  interpolatedPoints: Point3D[]
}

export interface NerveCanalUpdateRequest {
  handleId: string
  side: 'left' | 'right'
  points: NerveCanalPoint[]
  radius: number
  visible: boolean
}

export interface DistanceToCanalResult {
  distanceMm: number
  closestPointOnCanal: Point3D
  warning: boolean
}

// ──────────────── Implant ────────────────

export interface ImplantPlanState {
  id: string
  seriesInstanceUid: string
  label: string
  entry: Point3D | null
  apex: Point3D | null
  diameterMm: number
  visible: boolean
}

// ──────────────── Measurement ────────────────

export type MeasurementType = 'length' | 'angle' | 'roi_area'

export interface MeasurementRequest {
  type: MeasurementType
  points: Point3D[]
}

export interface MeasurementResult {
  type: MeasurementType
  value: number
  unit: 'mm' | 'mm²' | '°'
  points: Point3D[]
}

// ──────────────── Screenshot / Export ────────────────

export type ExportFormat = 'webp' | 'jpeg' | 'png'

export interface ScreenshotRequest {
  workspace: 'mpr' | 'interactive-3d' | 'patient-mode'
  format: ExportFormat
  quality: number          // 0–1
  maxWidth?: number        // default 1920
  aspectRatio?: 'free' | '16:9'
}

export interface StlExportOptions {
  threshold?: number
  smoothingIterations?: number
  decimationReduction?: number
  fileName?: string
}

// ──────────────── GPU ────────────────

export interface GpuStatus {
  vendor: string
  renderer: string
  webgl2: boolean
  webgpu: boolean
  memoryMB: number
  hardwareAcceleration: boolean
}
