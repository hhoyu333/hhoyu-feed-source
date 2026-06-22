// ── CDX Dental Bone Transfer Function ──
// Single source of truth for CBCT volume TF.
// Used by VtkJsBoneWindowViewer via useVtkTransferFunction().
//
// DO NOT MODIFY percentile-based presets for CBCT — the CDX preset
// uses absolute HU thresholds and is applied via applyCdxTF().

import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction'
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction'

const CDX_OTF: [number, number][] = [
  [-1536, 0], [-800, 0], [-500, 0], [-300, 0],
  [-100, 0.005], [0, 0.01], [100, 0.02],
  [200, 0.08], [300, 0.18], [400, 0.28],
  [500, 0.38], [600, 0.45], [800, 0.55],
  [1000, 0.65], [1200, 0.72], [1500, 0.78],
  [2000, 0.82], [2500, 0.70], [3071, 0.50],
]

const CDX_CTF: [number, number, number, number][] = [
  [-1536, 0,0,0], [-800, 0,0,0], [-500, 0,0,0],
  [-300, 0.03,0.02,0.01], [-100, 0.08,0.06,0.03],
  [0, 0.12,0.09,0.05], [100, 0.18,0.14,0.08],
  [200, 0.30,0.22,0.12], [300, 0.45,0.34,0.18],
  [400, 0.58,0.46,0.26], [500, 0.70,0.58,0.36],
  [600, 0.78,0.66,0.44], [800, 0.85,0.76,0.56],
  [1000, 0.90,0.83,0.66], [1200, 0.94,0.88,0.74],
  [1500, 0.97,0.93,0.82], [2000, 0.99,0.96,0.88],
  [2500, 0.96,0.97,1.0], [3071, 0.92,0.94,1.0],
]

/**
 * Apply CDX dental bone transfer function to a vtkVolumeProperty.
 * Sets OTF, CTF, shading, lighting, and gradientOpacity in one call.
 * Returns {otf, ctf} for storage in state.transferFunctions.
 */
export function applyCdxTF(property: any, low: number, high: number) {
  // @dead-code: applyCdxTF replaced by applyRenderingProfile (lazy pool).
  // Retained for future reference. VTK.js calls guarded against HMR.
  try {
  const otf = vtkPiecewiseFunction.newInstance()
  for (const [hu, a] of CDX_OTF) { if (hu >= low && hu <= high) otf.addPoint(hu, a) }
  otf.addPoint(low, 0); otf.addPoint(high, 0.50)
  const ctf = vtkColorTransferFunction.newInstance()
  for (const [hu, r, g, b] of CDX_CTF) { if (hu >= low && hu <= high) ctf.addRGBPoint(hu, r, g, b) }
  ctf.addRGBPoint(low, 0, 0, 0); ctf.addRGBPoint(high, 0.92, 0.94, 1.0)
  property.setScalarOpacity(0, otf)
  property.setRGBTransferFunction(0, ctf)
  property.setShade(true)
  property.setAmbient(0.20); property.setDiffuse(0.70)
  property.setSpecular(0.10); property.setSpecularPower(10)
  property.setInterpolationTypeToLinear()
  property.setUseGradientOpacity?.(0, false)
  return { otf, ctf }
  } catch { /* dead code — replaced by applyRenderingProfile */ }
}
