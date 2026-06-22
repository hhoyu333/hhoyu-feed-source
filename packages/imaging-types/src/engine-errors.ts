// ── HHOYU Imaging Engine — Error Types ──
// DO NOT import React, VTK, Electron, or any runtime modules.

/** Machine-readable error codes */
export type ImagingEngineErrorCode =
  // ── Engine ──
  | 'ENGINE_NOT_INITIALIZED'
  | 'ENGINE_ALREADY_INITIALIZED'
  | 'ENGINE_SHUTDOWN'

  // ── Volume ──
  | 'VOLUME_NOT_FOUND'
  | 'VOLUME_ALREADY_LOADED'
  | 'VOLUME_LOAD_INCOMPLETE'
  | 'VOLUME_INSUFFICIENT_SLICES'
  | 'VOLUME_INVALID_DIMENSIONS'

  // ── DICOM ──
  | 'DICOM_PARSE_ERROR'
  | 'DICOM_MISSING_SERIES_UID'
  | 'DICOM_UNSUPPORTED_TRANSFER_SYNTAX'

  // ── Slice / MPR ──
  | 'SLICE_OUT_OF_BOUNDS'
  | 'SLICE_PLANE_INVALID'

  // ── CPR / Panoramic ──
  | 'CPR_INSUFFICIENT_POINTS'
  | 'CPR_ARCH_NOT_DETECTED'

  // ── Nerve Canal ──
  | 'NERVE_INSUFFICIENT_POINTS'
  | 'NERVE_OUTSIDE_VOLUME'

  // ── Measurement ──
  | 'MEASURE_INVALID_POINTS'

  // ── Export ──
  | 'EXPORT_INVALID_FORMAT'
  | 'EXPORT_SIZE_EXCEEDED'

  // ── System ──
  | 'TIMEOUT'
  | 'INTERNAL_ERROR'
  | 'GPU_OUT_OF_MEMORY'
  | 'GPU_CONTEXT_LOST'
  | 'NATIVE_MODULE_NOT_FOUND'

/** Structured error returned by the engine */
export interface ImagingEngineError {
  /** Machine-readable error code */
  code: ImagingEngineErrorCode

  /** Human-readable message (zh-CN or en) */
  message: string

  /** Optional structured detail (e.g. failed slice index) */
  detail?: Record<string, unknown>

  /** Whether the caller can retry with the same parameters */
  recoverable: boolean
}

/** Narrowed error with typed detail */
export interface ImagingEngineTypedError<T extends Record<string, unknown> = Record<string, unknown>>
  extends ImagingEngineError {
  detail?: T
}
