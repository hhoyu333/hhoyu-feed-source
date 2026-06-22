// ── Clinical Material System — Medical PBR ──
//
// 9 anatomically accurate material presets for CBCT visualization.
// Each material maps to a MeshDescriptor.source and provides VTK.js
// property parameters (ambient/diffuse/specular/opacity).
//
// For full PBR (roughness/metalness/subsurface), the VTK.js shader
// would need custom GLSL. These parameters are the closest VTK.js
// Phong-model approximation.

export type ClinicalMaterialId =
  | 'enamel'
  | 'dentin'
  | 'bone_cortical'
  | 'bone_cancellous'
  | 'implant_metal'
  | 'nerve'
  | 'soft_tissue'
  | 'restoration'
  | 'airway'

export interface ClinicalMaterial {
  id: ClinicalMaterialId
  label: string
  labelZh: string

  // ── Phong approximation of PBR ──
  color: [number, number, number]   // diffuse color (0-1)
  ambient: number                    // ambient coefficient
  diffuse: number                    // diffuse coefficient
  specular: number                   // specular intensity
  specularPower: number              // shininess
  opacity: number                    // 0-1

  // ── PBR hints (for custom shader) ──
  pbr: {
    roughness: number                // 0 = mirror, 1 = matte
    metalness: number                // 0 = dielectric, 1 = metal
    subsurface: number               // 0-1 scattering
    emissive: [number, number, number]  // self-illumination
  }

  // ── Rendering hints ──
  renderMode: 'surface' | 'wireframe'
  ssaoStrength: number               // 0-1, how strongly SSAO affects this material
  edgeEnhance: boolean               // whether to apply depth-based edge detection
  bloomContribution: number          // 0-1, bloom pass multiplier
  depthBias: boolean                 // always render on top (for nerve, implant)
}

export const CLINICAL_MATERIALS: Record<ClinicalMaterialId, ClinicalMaterial> = {
  enamel: {
    id: 'enamel', label: 'Enamel', labelZh: '牙釉质',
    color: [0.94, 0.92, 0.88], ambient: 0.22, diffuse: 0.78, specular: 0.55, specularPower: 64, opacity: 0.85,
    pbr: { roughness: 0.15, metalness: 0.02, subsurface: 0.35, emissive: [0, 0, 0] },
    renderMode: 'surface', ssaoStrength: 0.3, edgeEnhance: true, bloomContribution: 0.05, depthBias: false,
  },
  dentin: {
    id: 'dentin', label: 'Dentin', labelZh: '牙本质',
    color: [0.88, 0.84, 0.76], ambient: 0.28, diffuse: 0.72, specular: 0.28, specularPower: 32, opacity: 0.9,
    pbr: { roughness: 0.35, metalness: 0.01, subsurface: 0.15, emissive: [0, 0, 0] },
    renderMode: 'surface', ssaoStrength: 0.5, edgeEnhance: true, bloomContribution: 0, depthBias: false,
  },
  bone_cortical: {
    id: 'bone_cortical', label: 'Cortical Bone', labelZh: '皮质骨',
    color: [0.92, 0.89, 0.84], ambient: 0.24, diffuse: 0.82, specular: 0.20, specularPower: 24, opacity: 0.95,
    pbr: { roughness: 0.45, metalness: 0, subsurface: 0.05, emissive: [0, 0, 0] },
    renderMode: 'surface', ssaoStrength: 0.9, edgeEnhance: true, bloomContribution: 0, depthBias: false,
  },
  bone_cancellous: {
    id: 'bone_cancellous', label: 'Cancellous Bone', labelZh: '松质骨',
    color: [0.78, 0.72, 0.62], ambient: 0.32, diffuse: 0.68, specular: 0.08, specularPower: 8, opacity: 0.75,
    pbr: { roughness: 0.75, metalness: 0, subsurface: 0.10, emissive: [0, 0, 0] },
    renderMode: 'surface', ssaoStrength: 1.0, edgeEnhance: false, bloomContribution: 0, depthBias: false,
  },
  implant_metal: {
    id: 'implant_metal', label: 'Implant (Titanium)', labelZh: '植体（钛合金）',
    color: [0.72, 0.74, 0.78], ambient: 0.15, diffuse: 0.45, specular: 0.95, specularPower: 128, opacity: 1.0,
    pbr: { roughness: 0.08, metalness: 1.0, subsurface: 0, emissive: [0, 0, 0] },
    renderMode: 'surface', ssaoStrength: 0.1, edgeEnhance: true, bloomContribution: 0.4, depthBias: false,
  },
  nerve: {
    id: 'nerve', label: 'Nerve Canal', labelZh: '神经管',
    color: [0.95, 0.08, 0.08], ambient: 0.40, diffuse: 0.60, specular: 0.10, specularPower: 8, opacity: 0.92,
    pbr: { roughness: 0.60, metalness: 0, subsurface: 0, emissive: [0.15, 0.01, 0.01] },
    renderMode: 'surface', ssaoStrength: 0, edgeEnhance: false, bloomContribution: 0.6, depthBias: true,
  },
  soft_tissue: {
    id: 'soft_tissue', label: 'Soft Tissue', labelZh: '软组织',
    color: [0.55, 0.58, 0.65], ambient: 0.38, diffuse: 0.62, specular: 0.06, specularPower: 4, opacity: 0.30,
    pbr: { roughness: 0.85, metalness: 0, subsurface: 0.20, emissive: [0, 0, 0] },
    renderMode: 'surface', ssaoStrength: 0.2, edgeEnhance: false, bloomContribution: 0, depthBias: false,
  },
  restoration: {
    id: 'restoration', label: 'Restoration', labelZh: '修复体',
    color: [0.90, 0.87, 0.82], ambient: 0.20, diffuse: 0.75, specular: 0.45, specularPower: 48, opacity: 0.90,
    pbr: { roughness: 0.22, metalness: 0.05, subsurface: 0.10, emissive: [0, 0, 0] },
    renderMode: 'surface', ssaoStrength: 0.3, edgeEnhance: true, bloomContribution: 0.02, depthBias: false,
  },
  airway: {
    id: 'airway', label: 'Airway', labelZh: '气道',
    color: [0.45, 0.52, 0.60], ambient: 0.35, diffuse: 0.65, specular: 0.04, specularPower: 2, opacity: 0.20,
    pbr: { roughness: 0.90, metalness: 0, subsurface: 0, emissive: [0, 0, 0] },
    renderMode: 'surface', ssaoStrength: 0.1, edgeEnhance: false, bloomContribution: 0, depthBias: false,
  },
}

export function getMaterial(id: ClinicalMaterialId): ClinicalMaterial {
  return CLINICAL_MATERIALS[id]
}

export function getMaterialByMeshSource(source: string): ClinicalMaterial {
  switch (source) {
    case 'nerve-canal': return CLINICAL_MATERIALS.nerve
    case 'implant': return CLINICAL_MATERIALS.implant_metal
    case 'cpr-arch': return CLINICAL_MATERIALS.bone_cortical
    default: return CLINICAL_MATERIALS.bone_cancellous
  }
}
