export type VtkVolumeRenderQuality = 'fast' | 'standard' | 'high' | 'screenshot'

export type VtkVolumeQualityProfile = {
  id: VtkVolumeRenderQuality
  label: string
  hint: string
  voxelStepMultiplier: number
  minimumSampleDistanceMm: number
  maximumSampleDistanceMm: number
  imageSampleDistance: number
  maximumSamplesPerRay: number
  autoAdjustSampleDistances: boolean
}

export type AppliedVtkVolumeQuality = {
  quality: VtkVolumeRenderQuality
  interacting: boolean
  minimumVoxelSpacingMm: number
  sampleDistanceMm: number
  imageSampleDistance: number
  maximumSamplesPerRay: number
  autoAdjustSampleDistances: boolean
}

// vtk.js currently clamps maximumSamplesPerRay to 4000. Computing a smaller
// sample distance from a larger budget makes long CBCT rays terminate early.
const VTK_MAXIMUM_SAMPLES_PER_RAY = 4000
const VTK_SAFE_RAY_BUDGET = VTK_MAXIMUM_SAMPLES_PER_RAY - 10

export const VTK_VOLUME_QUALITY_PROFILES: Record<VtkVolumeRenderQuality, VtkVolumeQualityProfile> = {
  fast: {
    id: 'fast',
    label: '快速',
    hint: '交互优先，适合大体数据旋转定位',
    voxelStepMultiplier: 4,
    minimumSampleDistanceMm: 0.9,
    maximumSampleDistanceMm: 2,
    imageSampleDistance: 1.35,
    maximumSamplesPerRay: 2600,
    autoAdjustSampleDistances: true,
  },
  standard: {
    id: 'standard',
    label: '标准',
    hint: '按实际体素间距采样，兼顾清晰和流畅',
    voxelStepMultiplier: 1.8,
    minimumSampleDistanceMm: 0.45,
    maximumSampleDistanceMm: 1.1,
    imageSampleDistance: 1,
    maximumSamplesPerRay: 4000,
    autoAdjustSampleDistances: true,
  },
  high: {
    id: 'high',
    label: '高清',
    hint: '静止后使用亚体素采样，强化皮质骨和牙根边界',
    voxelStepMultiplier: 0.8,
    minimumSampleDistanceMm: 0.22,
    maximumSampleDistanceMm: 0.55,
    imageSampleDistance: 1,
    maximumSamplesPerRay: VTK_MAXIMUM_SAMPLES_PER_RAY,
    autoAdjustSampleDistances: false,
  },
  screenshot: {
    id: 'screenshot',
    label: '截图级',
    hint: '最细亚体素采样，仅建议静止截图时使用',
    voxelStepMultiplier: 0.45,
    minimumSampleDistanceMm: 0.12,
    maximumSampleDistanceMm: 0.3,
    imageSampleDistance: 1,
    maximumSamplesPerRay: VTK_MAXIMUM_SAMPLES_PER_RAY,
    autoAdjustSampleDistances: false,
  },
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function resolveMinimumSpacing(mapper: any) {
  const spacing = mapper?.getInputData?.()?.getSpacing?.()
  if (!spacing?.length) return 0.5
  const finiteSpacing = Array.from(spacing as ArrayLike<number>)
    .map(Number)
    .filter(value => Number.isFinite(value) && value > 0)
  return finiteSpacing.length ? Math.min(...finiteSpacing) : 0.5
}

export function applyVtkVolumeQuality(
  mapper: any,
  quality: VtkVolumeRenderQuality,
  interacting = false,
): AppliedVtkVolumeQuality {
  const selected = VTK_VOLUME_QUALITY_PROFILES[quality]
  const profile = interacting ? VTK_VOLUME_QUALITY_PROFILES.fast : selected
  const minimumVoxelSpacingMm = resolveMinimumSpacing(mapper)
  const spacingBasedDistance = minimumVoxelSpacingMm * profile.voxelStepMultiplier
  const bounds = mapper?.getInputData?.()?.getBounds?.()
  const diagonalMm = bounds?.length
    ? Math.hypot(bounds[1] - bounds[0], bounds[3] - bounds[2], bounds[5] - bounds[4])
    : 0
  const maximumSamplesPerRay = Math.min(
    profile.maximumSamplesPerRay,
    VTK_MAXIMUM_SAMPLES_PER_RAY,
  )
  const rayBudgetFloor = diagonalMm > 0
    ? diagonalMm / Math.min(maximumSamplesPerRay, VTK_SAFE_RAY_BUDGET)
    : 0
  const sampleDistanceMm = Math.max(
    rayBudgetFloor,
    clamp(
      spacingBasedDistance,
      profile.minimumSampleDistanceMm,
      profile.maximumSampleDistanceMm,
    ),
  )

  mapper.setSampleDistance(sampleDistanceMm)
  mapper.setImageSampleDistance?.(profile.imageSampleDistance)
  mapper.setMaximumSamplesPerRay?.(maximumSamplesPerRay)
  mapper.setAutoAdjustSampleDistances?.(profile.autoAdjustSampleDistances)
  mapper.setInitialInteractionScale?.(1)
  mapper.setInteractionSampleDistanceFactor?.(interacting ? 2.2 : 1)

  return {
    quality,
    interacting,
    minimumVoxelSpacingMm,
    sampleDistanceMm,
    imageSampleDistance: profile.imageSampleDistance,
    maximumSamplesPerRay,
    autoAdjustSampleDistances: profile.autoAdjustSampleDistances,
  }
}
