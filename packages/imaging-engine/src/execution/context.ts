// ── HHOYU Imaging Engine — Execution Context ──
//
// Mutable context object passed through pipeline steps.
// Each step reads/writes fields, then returns the context for chaining.

import type { VolumeGeometry } from '../geometry/coordinate-transform'

export interface ExecutionContext {
  /** Unique request identifier */
  requestId: string

  /** Target volume ID (if applicable) */
  volumeId?: string

  /** Volume geometry (from engine state) */
  geometry?: VolumeGeometry

  // ── Inputs (set before execution) ──
  inputs: Record<string, unknown>

  // ── Intermediate results (populated by steps) ──
  intermediates: Record<string, unknown>

  // ── Outputs (populated by final step) ──
  outputs: Record<string, unknown>

  // ── Metadata ──
  startedAt: number
  stepTimings: Array<{ step: string; elapsedMs: number }>
  currentStep: string
  error?: { code: string; message: string }
}

export function createContext(
  requestId: string,
  inputs: Record<string, unknown> = {},
): ExecutionContext {
  return {
    requestId,
    inputs,
    intermediates: {},
    outputs: {},
    startedAt: Date.now(),
    stepTimings: [],
    currentStep: '',
  }
}
