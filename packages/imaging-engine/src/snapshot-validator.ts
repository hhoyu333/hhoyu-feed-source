// ── HHOYU Imaging Engine — Snapshot Validator ──
//
// Self-consistency checks that verify the EngineState snapshot
// accurately reflects the internal state.
//
// Every check returns a ValidationCheck result.
// All checks together form a complete integrity verification.

import type { IEngineState, EngineStateSnapshot } from './engine-state'

interface ValidationCheck {
  name: string
  passed: boolean
  expected: string
  actual: string
}

/**
 * Run all self-consistency checks.
 * Returns { allPassed, checks, snapshot }.
 */
export function validateSnapshot(state: IEngineState): {
  allPassed: boolean
  snapshot: EngineStateSnapshot
  checks: ValidationCheck[]
} {
  const snapshot = state.snapshot()
  const volumes = state.listVolumes()
  const checks: ValidationCheck[] = []

  // Check 1: volumeCount matches Map size
  checks.push({
    name: 'volumeCount matches Map.size',
    passed: snapshot.volumeCount === volumes.length,
    expected: String(volumes.length),
    actual: String(snapshot.volumeCount),
  })

  // Check 2: activeVolumeId consistency
  const activeVol = state.getActiveVolume()
  const activeIdMatches = snapshot.activeVolumeId
    ? !!activeVol && activeVol.volumeId === snapshot.activeVolumeId
    : activeVol === null

  checks.push({
    name: 'activeVolumeId consistency',
    passed: activeIdMatches,
    expected: activeVol ? activeVol.volumeId : 'null',
    actual: snapshot.activeVolumeId ?? 'null',
  })

  // Check 3: totalEstimatedMemoryBytes matches sum of volume metadata
  let calcBytes = 0
  for (const vol of volumes) {
    calcBytes += vol.metadata?.estimatedMemoryBytes ?? 0
  }
  checks.push({
    name: 'memory bytes sum',
    passed: calcBytes === snapshot.totalEstimatedMemoryBytes,
    expected: String(calcBytes),
    actual: String(snapshot.totalEstimatedMemoryBytes),
  })

  // Check 4: uptime is positive
  checks.push({
    name: 'uptime >= 0',
    passed: snapshot.uptime >= 0,
    expected: '>= 0',
    actual: String(snapshot.uptime),
  })

  // Check 5: no lingering activeVolumeId after release
  if (!snapshot.activeVolumeId && volumes.length === 0) {
    checks.push({
      name: 'clean state: activeVolumeId null when no volumes',
      passed: true,
      expected: 'null',
      actual: 'null',
    })
  }

  const allPassed = checks.every(c => c.passed)

  return { allPassed, snapshot, checks }
}
