// ── Rendering Profile System ──
// Each bone preset has its own OTF/CTF + everything.
// Lazy pool initialization — no module-level VTK.js calls (HMR-safe).

import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction'
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction'

export type BoneProfile =
  | 'standardBone' | 'highDefinitionBone' | 'softCommunication'
  | 'ultraBone' | 'dentalBone' | 'densityPerspective'
  | 'implantPlanning' | 'transparentBone'
  | 'paperQuality' | 'patientComm'

export type QualityProfile = 'fast' | 'standard' | 'high' | 'screenshot'

export interface RenderingProfile {
  opacityPoints: [number, number][]
  colorPoints: [number, number, number, number][]
  sampleDistance: number
  shade: boolean
  ambient: number; diffuse: number; specular: number; specularPower: number
  gradientOpacity: boolean
  meshOpacity: number; nerveOpacity: number
  ghostOpacity: number; backgroundOpacity: number
  globalOpacityScale?: number
}

const BASE_OTF: [number, number][] = [
  [-1536, 0], [-800, 0], [-500, 0.01], [-300, 0.03],
  [-100, 0.08], [0, 0.12], [100, 0.25], [200, 0.45],
  [300, 0.65], [500, 0.85], [700, 0.95], [1000, 1.0], [1500, 1.0], [3071, 1.0],
]

const BASE_CTF: [number, number, number, number][] = [
  [-1536, 0.05, 0.02, 0.01], [-500, 0.08, 0.04, 0.02],
  [-100, 0.15, 0.08, 0.04], [0, 0.25, 0.16, 0.10],
  [100, 0.50, 0.38, 0.25], [300, 0.72, 0.58, 0.40],
  [500, 0.85, 0.72, 0.52], [1000, 0.92, 0.88, 0.82],
  [1500, 0.95, 0.93, 0.90], [3071, 1.0, 1.0, 1.0],
]

function scaleOtf(base: [number, number][], scale: number): [number, number][] {
  return base.map(([hu, a]) => [hu, a * scale] as [number, number])
}

const PROFILES: Record<BoneProfile, RenderingProfile> = {
  standardBone: {
    opacityPoints: BASE_OTF, colorPoints: BASE_CTF,
    sampleDistance: 1.0, shade: true,
    ambient: 0.20, diffuse: 0.70, specular: 0.10, specularPower: 20,
    gradientOpacity: false, meshOpacity: 0.85, nerveOpacity: 1.0,
    ghostOpacity: 0.20, backgroundOpacity: 1.0,
  },
  highDefinitionBone: {
    opacityPoints: BASE_OTF, colorPoints: BASE_CTF,
    sampleDistance: 0.5, shade: true,
    ambient: 0.12, diffuse: 0.80, specular: 0.22, specularPower: 30,
    gradientOpacity: true, meshOpacity: 0.90, nerveOpacity: 1.0,
    ghostOpacity: 0.15, backgroundOpacity: 1.0,
  },
  softCommunication: {
    opacityPoints: scaleOtf(BASE_OTF, 0.75), colorPoints: BASE_CTF,
    sampleDistance: 1.5, shade: true,
    ambient: 0.30, diffuse: 0.50, specular: 0.05, specularPower: 10,
    gradientOpacity: false, meshOpacity: 0.70, nerveOpacity: 0.80,
    ghostOpacity: 0.30, backgroundOpacity: 1.0,
  },
  ultraBone: {
    opacityPoints: BASE_OTF, colorPoints: BASE_CTF,
    sampleDistance: 0.4, shade: true,
    ambient: 0.08, diffuse: 0.85, specular: 0.35, specularPower: 40,
    gradientOpacity: true, meshOpacity: 0.95, nerveOpacity: 1.0,
    ghostOpacity: 0.10, backgroundOpacity: 1.0,
  },
  dentalBone: {
    opacityPoints: [
      [-1536, 0], [-800, 0], [-300, 0.01], [0, 0.02],
      [200, 0.15], [350, 0.50], [500, 0.75], [700, 0.90],
      [1000, 1.0], [1500, 1.0], [3071, 1.0],
    ],
    colorPoints: [
      [-1536, 0.02, 0.01, 0.0], [0, 0.10, 0.06, 0.03],
      [200, 0.40, 0.30, 0.20], [500, 0.75, 0.65, 0.50],
      [1000, 0.90, 0.88, 0.85], [1500, 0.95, 0.93, 0.90],
      [3071, 1.0, 1.0, 1.0],
    ],
    sampleDistance: 0.6, shade: true,
    ambient: 0.18, diffuse: 0.75, specular: 0.18, specularPower: 20,
    gradientOpacity: false, meshOpacity: 0.80, nerveOpacity: 1.0,
    ghostOpacity: 0.10, backgroundOpacity: 1.0,
  },
  densityPerspective: {
    opacityPoints: scaleOtf(BASE_OTF, 0.55), colorPoints: BASE_CTF,
    sampleDistance: 1.0, shade: true,
    ambient: 0.25, diffuse: 0.60, specular: 0.10, specularPower: 15,
    gradientOpacity: false, meshOpacity: 0.50, nerveOpacity: 1.0,
    ghostOpacity: 0.40, backgroundOpacity: 1.0, globalOpacityScale: 0.55,
  },
  implantPlanning: {
    opacityPoints: scaleOtf(BASE_OTF, 0.45), colorPoints: BASE_CTF,
    sampleDistance: 0.7, shade: true,
    ambient: 0.20, diffuse: 0.65, specular: 0.15, specularPower: 20,
    gradientOpacity: false, meshOpacity: 0.30, nerveOpacity: 1.0,
    ghostOpacity: 0.50, backgroundOpacity: 1.0, globalOpacityScale: 0.45,
  },
  transparentBone: {
    opacityPoints: scaleOtf(BASE_OTF, 0.30), colorPoints: BASE_CTF,
    sampleDistance: 1.2, shade: true,
    ambient: 0.35, diffuse: 0.45, specular: 0.05, specularPower: 10,
    gradientOpacity: false, meshOpacity: 0.15, nerveOpacity: 1.0,
    ghostOpacity: 0.60, backgroundOpacity: 1.0, globalOpacityScale: 0.30,
  },
  soft: {
    opacityPoints: scaleOtf(BASE_OTF, 0.85), colorPoints: BASE_CTF,
    sampleDistance: 1.2, shade: true,
    ambient: 0.25, diffuse: 0.55, specular: 0.08, specularPower: 15,
    gradientOpacity: false, meshOpacity: 0.75, nerveOpacity: 0.90,
    ghostOpacity: 0.25, backgroundOpacity: 1.0,
  },
  paperQuality: {
    opacityPoints: BASE_OTF, colorPoints: BASE_CTF,
    sampleDistance: 0.3, shade: true,
    ambient: 0.14, diffuse: 0.92, specular: 0.32, specularPower: 52,
    gradientOpacity: true, meshOpacity: 0.95, nerveOpacity: 1.0,
    ghostOpacity: 0.08, backgroundOpacity: 1.0,
  },
  patientComm: {
    opacityPoints: scaleOtf(BASE_OTF, 0.85), colorPoints: BASE_CTF,
    sampleDistance: 0.5, shade: true,
    ambient: 0.28, diffuse: 0.82, specular: 0.20, specularPower: 28,
    gradientOpacity: true, meshOpacity: 0.90, nerveOpacity: 1.0,
    ghostOpacity: 0.12, backgroundOpacity: 1.0,
  },
}

export const QUALITY: Record<QualityProfile, { sampleDistance: number; label: string }> = {
  fast:        { sampleDistance: 1.5, label: '快速' },
  standard:    { sampleDistance: 1.0, label: '标准' },
  high:        { sampleDistance: 0.5, label: '高清' },
  screenshot:  { sampleDistance: 0.25, label: '截图级' },
}

// ── Lazy TF Pool — no module-level VTK.js calls (HMR safe) ──
const tfPool = new Map<BoneProfile, { otf: any; ctf: any }>()

function buildTfForProfile(profile: BoneProfile) {
  const p = PROFILES[profile]
  // Build fresh instances every time — VTK.js HMR may break prototypes
  let otf: any, ctf: any
  try { otf = vtkPiecewiseFunction.newInstance() } catch { otf = { getSize: () => 0, getNodeValue: () => {}, addPoint: () => {} } }
  try { ctf = vtkColorTransferFunction.newInstance() } catch { ctf = { getSize: () => 0, getNodeValue: () => {}, addRGBPoint: () => {} } }
  try {
    for (const [hu, a] of p.opacityPoints) otf.addPoint(hu, a)
    for (const [hu, r, g, b] of p.colorPoints) ctf.addRGBPoint(hu, r, g, b)
  } catch { /* silent — use empty TF as fallback */ }
  return { otf, ctf }
}

function getCachedTf(profile: BoneProfile) {
  if (tfPool.has(profile)) return tfPool.get(profile)!
  try {
    const entry = buildTfForProfile(profile)
    tfPool.set(profile, entry)
    return entry
  } catch {
    // Ultimate fallback: empty but valid TF objects
    const fallback = buildTfForProfile('standardBone')
    tfPool.set(profile, fallback)
    return fallback
  }
}

export function applyRenderingProfile(property: any, mapper: any, profile: BoneProfile) {
  const p = PROFILES[profile] ?? PROFILES.standardBone
  const cached = getCachedTf(profile)
  property.setScalarOpacity(0, cached.otf)
  property.setRGBTransferFunction(0, cached.ctf)
  property.setAmbient(p.ambient)
  property.setDiffuse(p.diffuse)
  property.setSpecular(p.specular)
  property.setSpecularPower(p.specularPower)
  property.setShade(p.shade)
  property.setUseGradientOpacity?.(0, p.gradientOpacity)
  property.setInterpolationTypeToLinear()
  if (mapper?.setSampleDistance) mapper.setSampleDistance(p.sampleDistance)
  return { otf: cached.otf, ctf: cached.ctf, profile: p }
}

export function getProfile(profile: BoneProfile): RenderingProfile {
  return PROFILES[profile] ?? PROFILES.standardBone
}
