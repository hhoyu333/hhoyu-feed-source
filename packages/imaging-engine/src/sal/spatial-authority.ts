// ── SAL: Spatial Authority Layer ──
// Single entry point for all spatial operations in HHOYU.
// All modules must import from here — NO local coordinate transforms allowed.
//
// Architecture:
//   coordinate-types.ts — explicit frame types + interfaces
//   frame-registry.ts   — volume registration + metadata store
//   transform-engine.ts — the ONLY transform function in the system
//   spatial-validator.ts — cross-pipeline consistency, flip detection
//   spatial-middleware.ts — Phase 1 (log) → Phase 2 (warn) → Phase 3 (enforce)
//
// Migration:
//   Phase 1: setSalPhase('log')     — record all transforms, no blocking
//   Phase 2: setSalPhase('warning') — warn on non-SAL transforms
//   Phase 3: setSalPhase('enforce') — dead stop, SAL is mandatory

// ── Types ──
export type {
  SpatialFrame,
  SpatialPoint,
  SpatialTransform,
  VolumeSpatialMetadata,
  SpatialValidationResult,
  SalPhase,
} from './coordinate-types'

// ── Registry ──
export {
  registerVolume,
  unregisterVolume,
  getVolumeMetadata,
  isRegistered,
  setSalPhase,
  getSalPhase,
  getRegistry,
  compareVolumes,
} from './frame-registry'

// ── Transform Engine ──
export {
  transformSpatialPoint,
  createSpatialPoint,
} from './transform-engine'

// ── Validator ──
export {
  validateSpatialConsistency,
  crossPipelineConsistency,
  detectFlip,
} from './spatial-validator'

// ── Middleware ──
export {
  spatialMiddleware,
  salTransform,
  getTrackedOps,
  getBypassedOps,
} from './spatial-middleware'

// ── Debug ──
import { getRegistry, getSalPhase } from './frame-registry'
import { validateSpatialConsistency } from './spatial-validator'

;(window as any).sal = {
  phase: () => getSalPhase(),
  volumes: () => Array.from(getRegistry().keys()),
  validate: (vid: string) => validateSpatialConsistency(vid),
}
