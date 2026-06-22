// ── HHOYU Imaging Engine — MPR Crosshair State ──
//
// Medical-grade crosshair synchronization for Axial/Sagittal/Coronal.
// Engine owns the state; UI reads via render.buildMprDescriptor + interaction events.

export interface CrosshairState {
  /** World-space position (mm) */
  worldPosition: [number, number, number]
  /** Slice indices (voxel space) */
  axialIndex: number
  sagittalIndex: number
  coronalIndex: number
  /** Whether crosshair is active */
  active: boolean
}

export interface MprViewportOverlay {
  /** Current slice index / total slices */
  sliceLabel: string      // e.g. "Axial 225/450"
  /** Crosshair line positions (viewport-relative percentages) */
  horizontalLine: number  // 0-1, as fraction of viewport height
  verticalLine: number    // 0-1, as fraction of viewport width
  /** Current HU value at crosshair */
  huValue: number
  /** Orientation labels */
  directions: {
    top: string     // e.g. "A" (anterior)
    bottom: string  // e.g. "P" (posterior)
    left: string    // e.g. "R" (right)
    right: string   // e.g. "L" (left)
  }
}

/**
 * Compute crosshair state from patient-world coordinates.
 */
export function computeCrosshair(
  worldPos: [number, number, number],
  dims: [number, number, number],
  spacing: [number, number, number],
  origin: [number, number, number],
): CrosshairState {
  // Voxel indices from world position
  const axialIdx = Math.round((worldPos[2] - origin[2]) / Math.max(0.01, spacing[2]))
  const sagittalIdx = Math.round((worldPos[0] - origin[0]) / Math.max(0.01, spacing[0]))
  const coronalIdx = Math.round((worldPos[1] - origin[1]) / Math.max(0.01, spacing[1]))

  return {
    worldPosition: worldPos,
    axialIndex: Math.max(0, Math.min(dims[2] - 1, axialIdx)),
    sagittalIndex: Math.max(0, Math.min(dims[0] - 1, sagittalIdx)),
    coronalIndex: Math.max(0, Math.min(dims[1] - 1, coronalIdx)),
    active: true,
  }
}

/**
 * Generate viewport overlay labels for all 3 MPR planes.
 */
export function computeMprOverlays(
  crosshair: CrosshairState,
  dims: [number, number, number],
): {
  axial: MprViewportOverlay
  sagittal: MprViewportOverlay
  coronal: MprViewportOverlay
} {
  const [dx, dy, dz] = dims

  return {
    axial: {
      sliceLabel: `Axial ${crosshair.axialIndex + 1}/${dz}`,
      horizontalLine: crosshair.coronalIndex / Math.max(1, dy - 1),
      verticalLine: crosshair.sagittalIndex / Math.max(1, dx - 1),
      huValue: 0, // filled by renderer
      directions: { top: 'A', bottom: 'P', left: 'R', right: 'L' },
    },
    sagittal: {
      sliceLabel: `Sagittal ${crosshair.sagittalIndex + 1}/${dx}`,
      horizontalLine: crosshair.axialIndex / Math.max(1, dz - 1),
      verticalLine: crosshair.coronalIndex / Math.max(1, dy - 1),
      huValue: 0,
      directions: { top: 'S', bottom: 'I', left: 'A', right: 'P' },
    },
    coronal: {
      sliceLabel: `Coronal ${crosshair.coronalIndex + 1}/${dy}`,
      horizontalLine: crosshair.axialIndex / Math.max(1, dz - 1),
      verticalLine: crosshair.sagittalIndex / Math.max(1, dx - 1),
      huValue: 0,
      directions: { top: 'S', bottom: 'I', left: 'R', right: 'L' },
    },
  }
}
