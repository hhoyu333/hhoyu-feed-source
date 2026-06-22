// ── SAL: Frame Registry ──
// Registers every volume's spatial metadata.
// All spatial operations reference this registry as the single source of truth.
// Phase 1: log only. Phase 2: warn on drift. Phase 3: enforce.

import type { VolumeSpatialMetadata, SpatialFrame, SpatialPoint, SalPhase } from './coordinate-types'

/** All registered volumes: volumeId → metadata */
const registry = new Map<string, VolumeSpatialMetadata>()

/** Phase mode — controls SAL behavior */
let phase: SalPhase = 'log'
let transformLog: Array<{ ts: number; from: SpatialFrame; to: SpatialFrame; volumeId: string }> = []
const MAX_LOG = 200

export function setSalPhase(p: SalPhase) { phase = p }

export function registerVolume(volumeId: string, metadata: VolumeSpatialMetadata): void {
  if (registry.has(volumeId) && phase !== 'log') {
    console.warn(`[SAL] Volume ${volumeId} re-registered in ${phase} mode`)
    return
  }
  registry.set(volumeId, metadata)
  if (phase !== 'enforce') console.log(`[SAL] Registered volume: ${volumeId}`)
}

export function unregisterVolume(volumeId: string): void {
  registry.delete(volumeId)
}

export function getVolumeMetadata(volumeId: string): VolumeSpatialMetadata | undefined {
  return registry.get(volumeId)
}

export function isRegistered(volumeId: string): boolean {
  return registry.has(volumeId)
}

export function logTransform(volumeId: string, from: SpatialFrame, to: SpatialFrame): void {
  transformLog.push({ ts: performance.now(), from, to, volumeId })
  if (transformLog.length > MAX_LOG) transformLog.shift()
}

export function getRegistry(): ReadonlyMap<string, VolumeSpatialMetadata> {
  return registry
}

export function getTransformLog(): ReadonlyArray<{ ts: number; from: SpatialFrame; to: SpatialFrame; volumeId: string }> {
  return transformLog
}

export function getSalPhase(): SalPhase {
  return phase
}

/** Check if two volumes' spatial metadata are consistent (within tolerance) */
export function compareVolumes(a: string, b: string, toleranceMm: number = 0.01): { consistent: boolean; deltaMm: number } {
  const ma = registry.get(a)
  const mb = registry.get(b)
  if (!ma || !mb) return { consistent: false, deltaMm: Infinity }

  let maxDelta = 0
  for (let i = 0; i < 3; i++) {
    const dOrigin = Math.abs(ma.origin[i] - mb.origin[i])
    const dSpacing = Math.abs(ma.spacing[i] - mb.spacing[i])
    const dDim = Math.abs(ma.dimensions[i] - mb.dimensions[i])
    maxDelta = Math.max(maxDelta, dOrigin, dSpacing * ma.dimensions[i], dDim * Math.min(ma.spacing[i], mb.spacing[i]))
  }
  // Check direction matrix
  for (let i = 0; i < 9; i++) {
    maxDelta = Math.max(maxDelta, Math.abs(ma.direction[i] - mb.direction[i]))
  }
  return { consistent: maxDelta < toleranceMm, deltaMm: maxDelta }
}
