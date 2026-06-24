// ── HHOYU Imaging Core — Internal Contracts ──
//
// These types are being migrated to the shared packages/imaging-types package.
// New code should import from '@hhoyu/imaging-types' instead.
//
// Plan:
//   Batch A Step 2 — mark all overlapping types as @deprecated
//   Batch D       — remove after all consumers have migrated
//
// Current consumers (as of 2026-06-14):
//   - src/imaging/core/volumeDataService.ts
//   - src/imaging/core/imagingCoordinateService.ts
//   - src/imaging/core/index.ts (barrel re-export)
//   - src/components/dicom/VtkJsBoneWindowViewer.tsx

// ═══════════════════════════════════════════════════
// ├ Deprecated Section — migrating to packages/imaging-types
// ═══════════════════════════════════════════════════

/**
 * @deprecated Use `Point3D` from `@hhoyu/imaging-types` (packages/imaging-types/src/engine-types.ts)
 */
export type Point3D = {
  x: number
  y: number
  z: number
}

/**
 * @deprecated Use `Vector3D` from `@hhoyu/imaging-types`
 */
export type Vector3D = Point3D

/**
 * @deprecated Use `Matrix3x3` from `@hhoyu/imaging-types`
 */
export type Matrix3x3 = [
  number, number, number,
  number, number, number,
  number, number, number,
]

/**
 * @deprecated Use `VolumeGeometry` from `@hhoyu/imaging-types`
 */
export type VolumeGeometry = {
  dimensions: [number, number, number]
  spacing: [number, number, number]
  origin: [number, number, number]
  direction: Matrix3x3
}

/**
 * @deprecated Use `VolumeMetadata` from `@hhoyu/imaging-types`.
 * Note: `ImagingVolume` contains `renderData: unknown` (runtime binding)
 * which will be handled by the engine abstraction layer.
 */
export type ImagingVolumeSource =
  | 'cornerstone'
  | 'native-itk'
  | 'native-vtk'
  | 'derived'

/**
 * @deprecated Use `VolumeMetadata` from `@hhoyu/imaging-types`.
 * Note: `renderData` / `scalarData` / `numberOfComponents` / `source` / `resampled`
 * are runtime bindings that will be managed by the engine's volume-manager.
 */
export type ImagingVolume = {
  id: string
  seriesInstanceUid: string
  geometry: VolumeGeometry
  scalarType: string
  scalarData: ArrayLike<number>
  numberOfComponents: number
  source: ImagingVolumeSource
  resampled: boolean
  renderData: unknown
  nativeHandleId?: string
}

/**
 * @deprecated Use `NerveCanalPoint` from `@hhoyu/imaging-types`.
 * Key difference: engine-types uses `Point3D` directly (not nested under `.position`).
 * Adapter layer will handle the conversion.
 */
export type NerveCanalPoint = {
  position: Point3D
  sliceIndex?: number
  radius: number
}

/**
 * @deprecated Use `NerveCanalCurve` from `@hhoyu/imaging-types`
 */
export type NerveCanalPath = {
  id: string
  seriesInstanceUid: string
  side: 'left' | 'right'
  points: NerveCanalPoint[]
  radius: number
  visible: boolean
}

/**
 * @deprecated Use `ImplantPlanState` from `@hhoyu/imaging-types`.
 * Key difference: engine-types uses `Point3D` (not separate entry/apex nullable fields).
 */
export type ImplantPlanningItem = {
  id: string
  seriesInstanceUid: string
  label: string
  entry: Point3D | null
  apex: Point3D | null
  diameter: number
  visible: boolean
}

/**
 * @deprecated Use `ImagingMeasurement` from `@hhoyu/imaging-types`
 */
export type ImagingMeasurement = {
  id: string
  seriesInstanceUid: string
  type: 'length' | 'angle' | 'roi_area'
  points: Point3D[]
  value: number
  unit: 'mm' | 'mm2' | 'degree'
  label?: string
}

// ═══════════════════════════════════════════════════
// ├ Non-overlapping types — no engine-types equivalent yet
//    These will be reviewed in Batch C/D.
// ═══════════════════════════════════════════════════

export type ImagingCameraState = {
  position: Point3D
  focalPoint: Point3D
  viewUp: Vector3D
  parallelProjection: boolean
  parallelScale?: number
}

export type ImagingCrosshairState = {
  position: Point3D
  sourceViewportId: string
  updatedAt: number
}

export type ImagingCaptureKind = 'mpr' | 'interactive-3d' | 'patient-mode'

export type ImagingCaptureMetadata = {
  seriesInstanceUid: string
  kind: ImagingCaptureKind
  workspace: string
  camera?: ImagingCameraState
  crosshair?: ImagingCrosshairState
  preset?: string
  cutawayDirection?: string
  cutawayDepth?: number
}
