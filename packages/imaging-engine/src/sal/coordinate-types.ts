// ── SAL: Coordinate Types ──
// Explicit spatial frames — NO implicit coordinate systems allowed.
// Every spatial point must declare its frame at the type level.

/** All spatial frames in the HHOYU system */
export type SpatialFrame =
  | 'DICOM_LPS'        // Raw DICOM LPS coordinates (original)
  | 'VOXEL_INDEX'       // Integer voxel indices (i, j, k)
  | 'ENGINE_WORLD'      // Engine's unified world space (mm, LPS-aligned)
  | 'VTK_WORLD'          // VTK.js world coordinates (from vtkImageData)
  | 'CORNERSTONE_INDEX'  // Cornerstone3D volume indices
  | 'DISPLAY_CANVAS'     // Pixel coordinates on a canvas/viewport

/** A point in a specific spatial frame */
export interface SpatialPoint {
  x: number
  y: number
  z: number
  frame: SpatialFrame
  volumeId: string
}

/** A spatial transform function signature */
export type SpatialTransform = (point: SpatialPoint, target: SpatialFrame) => SpatialPoint

/** Volume registration metadata */
export interface VolumeSpatialMetadata {
  origin: [number, number, number]      // DICOM origin (LPS mm)
  spacing: [number, number, number]      // DICOM spacing (mm per voxel)
  direction: [number, number, number,
              number, number, number,
              number, number, number]     // 3x3 direction cosine matrix (LPS)
  dimensions: [number, number, number]    // voxel count (dimX, dimY, dimZ)
  frame: 'DICOM_LPS'
}

/** Result of a spatial consistency validation */
export interface SpatialValidationResult {
  volumeId: string
  isValid: boolean
  driftDetected: boolean
  maxDriftMm: number
  mismatches: string[]
  /** Per-frame check results */
  frames: Record<SpatialFrame, { registered: boolean; originDeltaMm?: number }>
}

/** SAL migration phase */
export type SalPhase = 'log' | 'warning' | 'enforce'
