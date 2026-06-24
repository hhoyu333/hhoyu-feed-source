// ── HHOYU Imaging Engine — Volume Binder ──
//
// Converts EngineState VolumeModel → VTK-compatible volume descriptor.
// All output is pure data — the renderer creates VTK actors from this.

import type { VolumeModel } from '../io/volume-model'
import type { VtkRenderPreset, VtkQualityProfile } from './vtk-descriptors'

/** Complete descriptor for a VTK.js volume renderer */
export interface VtkVolumeDescriptor {
  /** Volume identity */
  volumeId: string

  /** Geometry (for vktImageData construction) */
  dimensions: [number, number, number]
  spacing: [number, number, number]
  origin: [number, number, number]
  direction: [number, number, number, number, number, number, number, number, number]

  /** Metadata */
  scalarType: 'Int16' | 'Uint8' | 'Float32'
  numberOfComponents: number
  bitsAllocated: number
  estimatedMemoryBytes: number

  /** Rendering defaults */
  recommendedQuality: VtkQualityProfile
  recommendedPreset: VtkRenderPreset
}

// ── Built-in presets ──

const BONE_PRESET: VtkRenderPreset = {
  id: 'bone', label: '骨窗',
  colors: [[-1000,0,0,0],[250,0.45,0.36,0.18],[700,0.86,0.77,0.49],[1500,1,0.94,0.72],[3200,0.96,0.98,0.96]],
  opacity: [[-1000,0],[250,0],[650,0],[950,0.07],[1500,0.46],[2800,0.88]],
  gradient: [18, 0.65, 180, 1],
  lighting: { ambient:0.24, diffuse:0.8, specular:0.26, specularPower:36, computeNormalFromOpacity:true, volumetricScatteringBlending:0.035, globalIlluminationReach:0.22 },
  sampleDistanceMultiplier: 0.8,
}

const HIGH_QUALITY: VtkQualityProfile = {
  id: 'high', sampleDistanceMm: 0.22, imageSampleDistance: 1, maximumSamplesPerRay: 4000, autoAdjustSampleDistances: false,
}

const STANDARD: VtkQualityProfile = {
  id: 'standard', sampleDistanceMm: 0.45, imageSampleDistance: 1, maximumSamplesPerRay: 2000, autoAdjustSampleDistances: true,
}

const FAST: VtkQualityProfile = {
  id: 'fast', sampleDistanceMm: 0.9, imageSampleDistance: 1.35, maximumSamplesPerRay: 1000, autoAdjustSampleDistances: true,
}

/**
 * Build a VTK volume descriptor from a VolumeModel.
 * This is the ONLY path from EngineState to VTK rendering.
 */
export function buildVolumeDescriptor(model: VolumeModel): VtkVolumeDescriptor {
  const mega = 1024 * 1024

  // Quality: auto-select based on memory
  const recommendedQuality = model.estimatedMemoryBytes < 64 * mega ? HIGH_QUALITY
    : model.estimatedMemoryBytes < 256 * mega ? STANDARD
    : FAST

  // Scalar type: based on bitsAllocated
  const bits = model.metadata.bitsAllocated
  const scalarType = bits <= 8 ? 'Uint8' as const
    : bits <= 16 ? 'Int16' as const
    : 'Float32' as const

  return {
    volumeId: model.volumeId,
    dimensions: model.geometry.dimensions,
    spacing: model.geometry.spacing,
    origin: model.geometry.origin,
    direction: model.geometry.direction,
    scalarType,
    numberOfComponents: 1,
    bitsAllocated: model.metadata.bitsAllocated,
    estimatedMemoryBytes: model.estimatedMemoryBytes,
    recommendedQuality,
    recommendedPreset: BONE_PRESET,
  }
}
