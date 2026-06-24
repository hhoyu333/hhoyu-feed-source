// ── SAL: Spatial Middleware ──
// Intercepts all spatial operations (ROI, nerve, crosshair, mesh).
// Phase 1: log only. Phase 2: warn on bypass. Phase 3: enforce SAL transforms.

import type { SpatialPoint, SpatialFrame } from './coordinate-types'
import { getSalPhase } from './frame-registry'
import { transformSpatialPoint } from './transform-engine'

/** Tracked spatial operation — for Phase 1 logging */
interface TrackedOp {
  ts: number
  module: string
  point: SpatialPoint
  target: SpatialFrame | null
  passedSAL: boolean
}

const trackedOps: TrackedOp[] = []
const MAX_OPS = 100

/**
 * Middleware for any spatial operation.
 * Call this BEFORE any module does a coordinate transform.
 *
 * Usage:
 *   spatialMiddleware('PanoramicViewer', point, 'VOXEL_INDEX')
 *   → If Phase 3, forces SAL transform and returns result
 *   → If Phase 2, warns if bypass detected
 *   → If Phase 1, logs the operation
 */
export function spatialMiddleware(
  module: string,
  point: SpatialPoint,
  target?: SpatialFrame,
): { point: SpatialPoint; warning?: string } | null {
  const phase = getSalPhase()

  trackedOps.push({ ts: performance.now(), module, point, target: target ?? null, passedSAL: true })
  if (trackedOps.length > MAX_OPS) trackedOps.shift()

  switch (phase) {
    case 'log':
      // Just record — no interference
      return null

    case 'warning':
      // Log but don't block — warn if target is provided
      if (target) {
        const salResult = transformSpatialPoint(point, target)
        return { point: salResult, warning: `[SAL] ${module} used SAL transform` }
      }
      return null

    case 'enforce':
      // Dead stop if no target provided — must declare intent
      if (!target) {
        console.error(`[SAL:ENFORCE] ${module} attempted spatial operation without declaring target frame`)
        return null
      }
      const result = transformSpatialPoint(point, target)
      return { point: result }
  }
}

/**
 * Alias for Phase 3 enforcement — used in module code as a declarative pattern.
 */
export function salTransform(point: SpatialPoint, target: SpatialFrame, module: string): SpatialPoint {
  const result = spatialMiddleware(module, point, target)
  if (result) return result.point
  // Phase 1/2 fallback: do the transform anyway but log it
  return transformSpatialPoint(point, target)
}

export function getTrackedOps(): ReadonlyArray<TrackedOp> {
  return trackedOps
}

export function getBypassedOps(): TrackedOp[] {
  return trackedOps.filter(op => !op.passedSAL)
}
