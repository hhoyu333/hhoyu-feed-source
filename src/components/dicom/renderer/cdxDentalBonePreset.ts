// ── CDX Dental Bone Preset ──
//
// Absolute HU-based transfer functions for dental CBCT.
// Three intensity levels: standard, soft, hardBone.
//
// Source: reconstructed from CDX-VIEW3DViewer Bone.lpfx binary,
// calibrated against medical HU standards for head/neck CT.
//   docs/cdx-reference/VRPreset/CT/Default_Preset/Bone/Bone.lpfx

import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction'
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction'

// ── Standard dental bone (medium opacity gradient) ──
export const CDX_DENTAL_BONE_OPACITY_POINTS: [number, number][] = [
  [-1536, 0], [-800, 0], [-500, 0], [-300, 0],
  [-100, 0.005], [0, 0.01], [100, 0.02],
  [200, 0.08], [300, 0.18], [400, 0.28],
  [500, 0.38], [600, 0.45], [800, 0.55],
  [1000, 0.65], [1200, 0.72], [1500, 0.78],
  [2000, 0.82], [2500, 0.70], [3071, 0.50],
]

export const CDX_DENTAL_BONE_COLOR_POINTS: [number, number, number, number][] = [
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

// ── Hard bone (suppress soft tissue / FOV padding) ──
export const CDX_HARD_BONE_OPACITY: [number, number][] = [
  [-1536, 0], [-500, 0], [100, 0], [250, 0],
  [450, 0.04], [700, 0.16], [1000, 0.35],
  [1500, 0.65], [2500, 0.9], [3071, 0.8],
]

// ── Property (shared across presets, derived from Bone.lpfx) ──
export const CDX_DENTAL_PROPERTY = {
  ambient: 0.20, diffuse: 0.70, specular: 0.10,
  specularPower: 10, shade: true,
}

export const CDX_DENTAL_MAPPER = {
  sampleDistance: 0.5, blendMode: 'composite' as const,
}

// ── Types ──
export type CdxPresetMode = 'standard' | 'hardBone'

export interface CdxTransferResult {
  otf: any; ctf: any; otfSize: number; ctfSize: number; mode: CdxPresetMode
}

// ── Builders ──
/** Build opacity and color transfer functions. */
export function createCdxDentalBoneTransfer(
  low: number, high: number, mode: CdxPresetMode = 'standard',
): CdxTransferResult {
  const opacityPoints = mode === 'hardBone' ? CDX_HARD_BONE_OPACITY : CDX_DENTAL_BONE_OPACITY_POINTS

  const otf = vtkPiecewiseFunction.newInstance()
  for (const [hu, alpha] of opacityPoints) {
    if (hu >= low && hu <= high) otf.addPoint(hu, alpha)
  }
  otf.addPoint(low, 0)
  otf.addPoint(high, 0.50)

  const ctf = vtkColorTransferFunction.newInstance()
  for (const [hu, r, g, b] of CDX_DENTAL_BONE_COLOR_POINTS) {
    if (hu >= low && hu <= high) ctf.addRGBPoint(hu, r, g, b)
  }
  ctf.addRGBPoint(low, 0, 0, 0)
  ctf.addRGBPoint(high, 0.92, 0.94, 1.0)

  return { otf, ctf, otfSize: otf.getSize?.() ?? 0, ctfSize: ctf.getSize?.() ?? 0, mode }
}

/** Apply CDX dental bone property settings. */
export function applyCdxDentalProperty(property: any): void {
  property.setShade(CDX_DENTAL_PROPERTY.shade)
  property.setAmbient(CDX_DENTAL_PROPERTY.ambient)
  property.setDiffuse(CDX_DENTAL_PROPERTY.diffuse)
  property.setSpecular(CDX_DENTAL_PROPERTY.specular)
  property.setSpecularPower(CDX_DENTAL_PROPERTY.specularPower)
  property.setInterpolationTypeToLinear()
  // CRITICAL: disable gradient opacity to prevent FOV edges from glowing
  property.setUseGradientOpacity?.(0, false)
}

/** Apply CDX dental bone mapper settings. */
export function applyCdxDentalMapper(mapper: any): void {
  mapper.setSampleDistance?.(CDX_DENTAL_MAPPER.sampleDistance)
  mapper.setBlendModeToComposite?.()
}

// ── Scalar histogram / inspector ──
export interface VolumeHistogram {
  min: number; max: number; length: number
  p01: number; p05: number; p10: number; p50: number
  p90: number; p95: number; p99: number; p995: number
  topBins: { scalar: number; count: number }[]
}

export function computeVolumeHistogram(scalarData: ArrayLike<number>): VolumeHistogram | null {
  const length = scalarData?.length ?? 0
  if (!length) return null
  const stride = Math.max(1, Math.floor(length / 100_000))
  const samples: number[] = []
  for (let i = 0; i < length; i += stride) {
    samples.push(scalarData[i])
  }
  samples.sort((a, b) => a - b)
  const q = (p: number) => samples[Math.floor((samples.length - 1) * p)]

  // Top-20 frequent bins
  const binMap = new Map<number, number>()
  for (const v of samples) {
    const bin = Math.round(v / 10) * 10
    binMap.set(bin, (binMap.get(bin) ?? 0) + 1)
  }
  const topBins = [...binMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)
    .map(([k, v]) => ({ scalar: k, count: v }))

  return {
    min: samples[0], max: samples[samples.length - 1], length,
    p01: q(0.01), p05: q(0.05), p10: q(0.10), p50: q(0.50),
    p90: q(0.90), p95: q(0.95), p99: q(0.99), p995: q(0.995),
    topBins,
  }
}
