// ── Mesh LOD Controller ──
//
// Camera-distance based Level-of-Detail switching.
// Since vtkDecimatePro is NOT available in vtk.js:
//   HIGH   = full extraction (camera < 50 units)
//   MEDIUM = image data downsampled 2x before extraction
//   LOW    = downsampled 4x, or hidden (>150 units)
//
// Wire to camera movement: compute distance → request LOD → swap actor.

export type MeshLOD = 'high' | 'medium' | 'low'

export interface LodState {
  currentLod: MeshLOD
  distance: number
  changed: boolean
}

let lastDistance = 0
let lastLod: MeshLOD = 'high'

/**
 * Compute LOD level from camera distance to focal point.
 */
export function computeLod(distance: number): MeshLOD {
  if (distance < 50) return 'high'
  if (distance < 150) return 'medium'
  return 'low'
}

/**
 * Check if LOD needs switching based on current distance.
 */
export function getLodState(distance: number): LodState {
  const lod = computeLod(distance)
  const previous = lastLod
  const changed = lod !== previous
  lastDistance = distance
  lastLod = lod
  return { currentLod: lod, distance, changed }
}

/**
 * Get downsampling factor for a given LOD level.
 */
export function getLodDownsampleFactor(lod: MeshLOD): number {
  switch (lod) {
    case 'high': return 1
    case 'medium': return 2
    case 'low': return 4
  }
}

/**
 * Get the current LOD (for scene queries).
 */
export function getCurrentLod(): MeshLOD {
  return lastLod
}

/**
 * Reset LOD state.
 */
export function resetLod(): void {
  lastDistance = 0
  lastLod = 'high'
}
