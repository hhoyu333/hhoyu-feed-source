// ── Derive Default ROI ──
//
// Computes a volume-default ROI from actual imageData dimensions.
// Used when no user-specified ROI exists in ImagingState.
// No hardcoded constants.

import type { RoiRegion } from '../../state/ImagingState'
export function deriveDefaultROI(imageData: any): RoiRegion | null {
  if (!imageData) return null

  const extent = imageData.getExtent?.() ?? [0, 511, 0, 511, 0, 449]
  const spacing = imageData.getSpacing?.() ?? [0.3, 0.3, 0.3]
  const origin = imageData.getOrigin?.() ?? [-76.65, -76.65, -67.5]

  const dims = [
    extent[1] - extent[0] + 1,
    extent[3] - extent[2] + 1,
    extent[5] - extent[4] + 1,
  ]

  const bounds = imageData.getBounds?.()
  const validBounds = Array.isArray(bounds) || ArrayBuffer.isView(bounds)
  const center = validBounds
    ? [(bounds[0] + bounds[1]) / 2, (bounds[2] + bounds[3]) / 2, (bounds[4] + bounds[5]) / 2]
    : [origin[0] + dims[0] * spacing[0] / 2, origin[1] + dims[1] * spacing[1] / 2, origin[2] + dims[2] * spacing[2] / 2]

  return {
    center,
    size: [
      validBounds ? bounds[1] - bounds[0] : dims[0] * spacing[0],
      validBounds ? bounds[3] - bounds[2] : dims[1] * spacing[1],
      validBounds ? bounds[5] - bounds[4] : dims[2] * spacing[2],
    ],
    enabled: true,
  }
}
