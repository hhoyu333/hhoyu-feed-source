// ── Mesh Quality Presets ──
// Single source of truth for all mesh extraction quality parameters.
// Imported by VtkNativeMeshExtractor and MeshPipelineController.

export type MeshQualityMode = 'fast' | 'balanced' | 'clinical' | 'diagnostic' | 'preview'

export interface MeshQualityConfig {
  label: string
  thresholdBias: number
  smoothIterations: number
  featureAngle: number
  passBand: number
  holeFilling: boolean
  holeSize: number
  islandCleanup: boolean
  minIslandFraction: number
  decimation: boolean
  targetReduction: number
}

export const MESH_QUALITY: Record<MeshQualityMode, MeshQualityConfig> = {
  fast: {
    label: '快速',
    thresholdBias: 120,
    smoothIterations: 15,
    featureAngle: 60,
    passBand: 0.06,
    holeFilling: false,
    holeSize: 2.0,
    islandCleanup: false,
    minIslandFraction: 0.05,
    decimation: true,
    targetReduction: 0.35,
  },
  balanced: {
    label: '标准',
    thresholdBias: 50,
    smoothIterations: 50,
    featureAngle: 45,
    passBand: 0.04,
    holeFilling: true,
    holeSize: 3.0,
    islandCleanup: true,
    minIslandFraction: 0.02,
    decimation: true,
    targetReduction: 0.15,
  },
  clinical: {
    label: '精细',
    thresholdBias: 20,
    smoothIterations: 80,
    featureAngle: 30,
    passBand: 0.03,
    holeFilling: true,
    holeSize: 2.5,
    islandCleanup: true,
    minIslandFraction: 0.01,
    decimation: false,
    targetReduction: 0.0,
  },
  // Legacy presets (backward compatible)
  diagnostic: {
    label: '诊断 (旧)',
    thresholdBias: 120,
    smoothIterations: 35,
    featureAngle: 30,
    passBand: 0.04,
    holeFilling: false,
    holeSize: 0,
    islandCleanup: false,
    minIslandFraction: 0,
    decimation: false,
    targetReduction: 0,
  },
  preview: {
    label: '预览 (旧)',
    thresholdBias: 0,
    smoothIterations: 15,
    featureAngle: 60,
    passBand: 0.06,
    holeFilling: false,
    holeSize: 0,
    islandCleanup: false,
    minIslandFraction: 0,
    decimation: false,
    targetReduction: 0,
  },
}

export function getMeshQualityConfig(mode: MeshQualityMode): MeshQualityConfig {
  return MESH_QUALITY[mode] ?? MESH_QUALITY.balanced
}
