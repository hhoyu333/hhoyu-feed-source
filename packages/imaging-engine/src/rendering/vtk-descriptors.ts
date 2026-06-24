// ── HHOYU Imaging Engine — VTK Descriptors ──
//
// Data structures consumed by the VTK.js rendering pipeline.
// These are PURE DATA — no VTK.js import, no WebGL, no GPU objects.
// The renderer (Electron/React) creates actual VTK actors from these.

/** Color transfer function point: [scalar_value, r, g, b] */
export type ColorPoint = [number, number, number, number]

/** Opacity transfer function point: [scalar_value, alpha] */
export type OpacityPoint = [number, number]

/** Lighting coefficients for VTK volume property */
export interface VtkLighting {
  ambient: number
  diffuse: number
  specular: number
  specularPower: number
  computeNormalFromOpacity: boolean
  volumetricScatteringBlending: number
  globalIlluminationReach: number
}

/** A complete VTK rendering preset */
export interface VtkRenderPreset {
  id: string
  label: string
  colors: ColorPoint[]
  opacity: OpacityPoint[]
  gradient: [number, number, number, number]
  lighting: VtkLighting
  sampleDistanceMultiplier: number
}

/** Quality profile for VTK volume mapper */
export interface VtkQualityProfile {
  id: 'fast' | 'standard' | 'high' | 'screenshot'
  sampleDistanceMm: number
  imageSampleDistance: number
  maximumSamplesPerRay: number
  autoAdjustSampleDistances: boolean
}

/** Camera state for VTK renderer */
export interface VtkCameraState {
  position: [number, number, number]
  focalPoint: [number, number, number]
  viewUp: [number, number, number]
  parallelProjection: boolean
  parallelScale?: number
}
