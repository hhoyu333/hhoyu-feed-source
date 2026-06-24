// ── Bone Window Style Presets ──
// Each preset modifies shading, lighting, and rendering on top of the CDX TF base.
// The CDX TF handles opacity/color — presets control presentation quality.

export type BoneWindowStyle =
  | 'standardBone' | 'highDefinitionBone' | 'softCommunication'
  | 'ultraBone' | 'dentalBone' | 'densityPerspective'
  | 'implantPlanning' | 'transparentBone' | 'soft'

export interface StylePreset {
  label: string
  labelZh: string
  sampleDistance: number
  ambient: number
  diffuse: number
  specular: number
  specularPower: number
  shade: boolean
  globalOpacityScale: number
  meshOpacity: number
  nerveOpacity: number
}

export const STYLE_PRESETS: Record<BoneWindowStyle, StylePreset> = {
  standardBone: {
    label: 'Standard', labelZh: '标准骨窗',
    sampleDistance: 1.0, ambient: 0.20, diffuse: 0.70, specular: 0.10, specularPower: 10,
    shade: true, globalOpacityScale: 1.0, meshOpacity: 1.0, nerveOpacity: 1.0,
  },
  highDefinitionBone: {
    label: 'HD', labelZh: '高清骨窗',
    sampleDistance: 0.5, ambient: 0.15, diffuse: 0.80, specular: 0.20, specularPower: 15,
    shade: true, globalOpacityScale: 1.0, meshOpacity: 1.0, nerveOpacity: 1.0,
  },
  softCommunication: {
    label: 'Soft', labelZh: '柔和沟通图',
    sampleDistance: 1.5, ambient: 0.30, diffuse: 0.50, specular: 0.05, specularPower: 5,
    shade: true, globalOpacityScale: 0.85, meshOpacity: 0.9, nerveOpacity: 0.9,
  },
  ultraBone: {
    label: 'Ultra', labelZh: 'Ultra Bone',
    sampleDistance: 0.5, ambient: 0.10, diffuse: 0.85, specular: 0.30, specularPower: 20,
    shade: true, globalOpacityScale: 1.0, meshOpacity: 1.0, nerveOpacity: 1.0,
  },
  dentalBone: {
    label: 'Dental', labelZh: 'Dental Bone',
    sampleDistance: 0.7, ambient: 0.20, diffuse: 0.75, specular: 0.15, specularPower: 12,
    shade: true, globalOpacityScale: 1.0, meshOpacity: 1.0, nerveOpacity: 1.0,
  },
  densityPerspective: {
    label: 'Density', labelZh: '密度透视沟通',
    sampleDistance: 1.0, ambient: 0.25, diffuse: 0.60, specular: 0.10, specularPower: 8,
    shade: true, globalOpacityScale: 0.60, meshOpacity: 0.5, nerveOpacity: 1.0,
  },
  implantPlanning: {
    label: 'Implant', labelZh: 'Implant Planning',
    sampleDistance: 0.7, ambient: 0.20, diffuse: 0.65, specular: 0.15, specularPower: 10,
    shade: true, globalOpacityScale: 0.50, meshOpacity: 0.4, nerveOpacity: 1.0,
  },
  transparentBone: {
    label: 'Transparent', labelZh: 'Transparent Bone',
    sampleDistance: 1.2, ambient: 0.35, diffuse: 0.45, specular: 0.05, specularPower: 5,
    shade: true, globalOpacityScale: 0.35, meshOpacity: 0.25, nerveOpacity: 1.0,
  },
  soft: {
    label: 'Soft', labelZh: '柔和',
    sampleDistance: 1.5, ambient: 0.30, diffuse: 0.50, specular: 0.05, specularPower: 5,
    shade: true, globalOpacityScale: 0.85, meshOpacity: 0.9, nerveOpacity: 0.9,
  },
}

/**
 * Apply a style preset to volume property and mapper.
 * Called after CDX TF is applied — modifies presentation only.
 */
export function applyStylePreset(property: any, mapper: any, style: BoneWindowStyle) {
  const preset = STYLE_PRESETS[style] ?? STYLE_PRESETS.standardBone
  property.setAmbient(preset.ambient)
  property.setDiffuse(preset.diffuse)
  property.setSpecular(preset.specular)
  property.setSpecularPower(preset.specularPower)
  property.setShade(preset.shade)
  if (mapper?.setSampleDistance) {
    mapper.setSampleDistance(preset.sampleDistance)
  }
}
