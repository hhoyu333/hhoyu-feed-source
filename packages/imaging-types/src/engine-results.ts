// ── HHOYU Imaging Engine — Result Types ──
// DO NOT import React, VTK, Electron, or any runtime modules.

import type { ImagingRequestId, ImagingEngineCommandType } from './engine-commands'
import type { ImagingEngineErrorCode } from './engine-errors'

/**
 * Standardized engine response envelope.
 * Every command returns this shape — the caller matches on `requestId`.
 */
export interface ImagingEngineResult<T = unknown> {
  /** Echoes the originating command's requestId */
  requestId: ImagingRequestId

  /** Echoes the originating command's type */
  type: ImagingEngineCommandType

  /** true when no error occurred */
  ok: boolean

  /** Present only when ok === false */
  error?: {
    code: ImagingEngineErrorCode
    message: string
    detail?: Record<string, unknown>
    recoverable: boolean
  }

  /** Command-specific payload (present only when ok === true) */
  data?: T

  /** Wall-clock time from command dispatch to response, in milliseconds */
  elapsedMs: number
}

/**
 * Reusable progress payload.
 * Used for long-running operations (loadSeries, cpr.generate, etc.).
 */
export interface ImagingEngineProgress {
  /** Percentage (0-100), may be -1 if indeterminate */
  percentage: number

  /** Human-readable status (zh-CN or en) */
  status: string

  /** Units completed (e.g. frames loaded) */
  completed: number

  /** Total units expected */
  total: number
}
