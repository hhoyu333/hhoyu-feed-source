// ── HHOYU Imaging Engine — Render Config ──
//
// Quality and preset selection for VTK rendering.
// Dynamic LOD: adjusts sample distance based on volume size.
// Medical-grade safety: hard caps maximumSamplesPerRay.

import type { VolumeModel } from '../io/volume-model'
import type { VtkQualityProfile } from './vtk-descriptors'

export interface RenderConfig {
  quality: VtkQualityProfile
  interacting: boolean
  ghostBoneVisible: boolean
  ghostBoneOpacity: number
  clippingDepth: number
  roiActive: boolean
  canUseHighQuality: boolean
  /** Actual GPU-safe sample count after LOD clamping */
  safeSampleCount: number
  /** Volume size category: small | medium | large | xlarge */
  volumeSizeCategory: 'small' | 'medium' | 'large' | 'xlarge'
}

// ── Base profiles ──

const FAST_PROFILE: VtkQualityProfile = {
  id: 'fast', sampleDistanceMm: 0.9, imageSampleDistance: 1.35, maximumSamplesPerRay: 1500, autoAdjustSampleDistances: true,
}

const STANDARD_PROFILE: VtkQualityProfile = {
  id: 'standard', sampleDistanceMm: 0.45, imageSampleDistance: 1, maximumSamplesPerRay: 3000, autoAdjustSampleDistances: true,
}

const HIGH_PROFILE: VtkQualityProfile = {
  id: 'high', sampleDistanceMm: 0.22, imageSampleDistance: 1, maximumSamplesPerRay: 6000, autoAdjustSampleDistances: false,
}

const SCREENSHOT_PROFILE: VtkQualityProfile = {
  id: 'screenshot', sampleDistanceMm: 0.12, imageSampleDistance: 1, maximumSamplesPerRay: 6000, autoAdjustSampleDistances: false,
}

// ── GPU-safe hard cap ──
const GPU_SAFE_MAX_STEPS = 6000

/** Clamp a profile's maximumSamplesPerRay to GPU-safe bounds */
function clampProfile(profile: VtkQualityProfile, steps: number): VtkQualityProfile {
  return {
    ...profile,
    maximumSamplesPerRay: Math.min(profile.maximumSamplesPerRay, GPU_SAFE_MAX_STEPS, steps),
  }
}

export const QUALITIES = {
  fast: FAST_PROFILE,
  standard: STANDARD_PROFILE,
  high: HIGH_PROFILE,
  screenshot: SCREENSHOT_PROFILE,
} as const

/**
 * Compute the maximum diagonal ray steps for a volume.
 * Used for LOD decisions and GPU-safety clamping.
 */
export function computeMaxSteps(model: VolumeModel, sampleDistanceMm: number): number {
  const dims = model.geometry.dimensions
  const spacing = model.geometry.spacing
  // World-space diagonal: sum of edge lengths × spacing
  const diagonalMm = dims[0] * spacing[0] + dims[1] * spacing[1] + dims[2] * spacing[2]
  return Math.ceil(diagonalMm / Math.max(0.01, sampleDistanceMm))
}

/**
 * Select the appropriate quality profile with dynamic LOD.
 *
 * LOD rules (based on total voxel count):
 *   small:  < 50M voxels  → high quality allowed
 *   medium: 50-150M       → standard ceiling
 *   large:  150-400M      → fast ceiling, forced auto-adjust
 *   xlarge: > 400M        → ultra-fast (1.2mm sample), strict cap
 */
export function selectQualityProfile(
  model: VolumeModel,
  options: {
    requested?: 'fast' | 'standard' | 'high' | 'screenshot'
    interacting?: boolean
    ghostBoneVisible?: boolean
    clippingDepth?: number
    roiActive?: boolean
  } = {},
): RenderConfig {
  const dims = model.geometry.dimensions
  const voxels = dims[0] * dims[1] * dims[2]
  const interacted = options.interacting ?? false
  const ghost = options.ghostBoneVisible ?? false
  const mega = 1024 * 1024

  // ── Volume size classification ──
  let volumeSizeCategory: RenderConfig['volumeSizeCategory'] = 'small'
  if (voxels > 400_000_000) volumeSizeCategory = 'xlarge'      // > 800×800×625
  else if (voxels > 150_000_000) volumeSizeCategory = 'large'   // > 800×800×235
  else if (voxels > 50_000_000) volumeSizeCategory = 'medium'   // > 800×800×78

  const canUseHigh = voxels < 50_000_000 && model.estimatedMemoryBytes < 512 * mega

  // ── Quality selection with LOD ──
  let qualityKey: keyof typeof QUALITIES = 'standard'
  if (options.requested === 'screenshot') {
    qualityKey = 'screenshot'
  } else if (interacted) {
    qualityKey = volumeSizeCategory === 'xlarge' ? 'fast' : 'fast'
  } else if (volumeSizeCategory === 'xlarge') {
    qualityKey = 'fast'
  } else if (volumeSizeCategory === 'large') {
    qualityKey = options.requested === 'high' ? 'standard' : (options.requested === 'fast' ? 'fast' : 'standard')
  } else if (options.requested === 'high' && canUseHigh) {
    qualityKey = 'high'
  } else if (options.requested === 'fast') {
    qualityKey = 'fast'
  } else if (canUseHigh) {
    qualityKey = 'high'
  }

  const baseProfile = QUALITIES[qualityKey]

  // ── Compute safe step count ──
  const rawSteps = computeMaxSteps(model, baseProfile.sampleDistanceMm)
  const safeSteps = Math.min(rawSteps, GPU_SAFE_MAX_STEPS)

  // ── If profile's maxSteps would be exceeded, degrade ──
  let profile = baseProfile
  if (safeSteps > baseProfile.maximumSamplesPerRay) {
    // Downgrade one tier
    if (qualityKey === 'high') {
      qualityKey = 'standard'
      profile = QUALITIES.standard
    } else if (qualityKey === 'standard') {
      qualityKey = 'fast'
      profile = QUALITIES.fast
    }
  }

  const finalProfile = clampProfile(profile, safeSteps)

  return {
    quality: finalProfile,
    interacting: interacted,
    ghostBoneVisible: ghost,
    ghostBoneOpacity: 0.18,
    clippingDepth: options.clippingDepth ?? 0,
    roiActive: options.roiActive ?? false,
    canUseHighQuality: canUseHigh,
    safeSampleCount: safeSteps,
    volumeSizeCategory,
  }
}
