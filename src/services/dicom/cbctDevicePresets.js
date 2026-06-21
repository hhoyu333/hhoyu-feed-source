const SETTINGS_PATH = 'settings/cbct-device-presets.json'
const DEFAULT_MAX_VOXELS = 96 * 1024 * 1024

const DEFAULT_CONFIG = {
  version: 1,
  default: {
    targetSpacingMm: null,
    minimumSpacingMm: 0.3,
    maxVoxelCount: DEFAULT_MAX_VOXELS,
  },
  devices: {},
}

function finitePositive(value) {
  return Number.isFinite(Number(value)) && Number(value) > 0
}

function volumeValue(volume, camelKey, snakeKey) {
  return volume?.[camelKey] ?? volume?.[snakeKey]
}

function estimatedDims(volume, targetSpacingMm) {
  return ['x', 'y', 'z'].map(axis => {
    const upper = axis.toUpperCase()
    const dim = Number(volumeValue(volume, `dim${upper}`, `dim_${axis}`))
    const spacing = Number(volumeValue(volume, `spacing${upper}`, `spacing_${axis}`))
    return Math.round(((Math.max(1, dim) - 1) * spacing) / targetSpacingMm) + 1
  })
}

function voxelCount(dims) {
  return dims.reduce((total, dim) => total * dim, 1)
}

export async function loadCbctDevicePresets(fsApi) {
  const saved = await fsApi.loadJson(SETTINGS_PATH)
  if (saved?.version === 1 && saved.default && saved.devices) return saved
  await fsApi.saveJson(SETTINGS_PATH, DEFAULT_CONFIG)
  return DEFAULT_CONFIG
}

export function resolveCbctDevicePreset(config, series) {
  const manufacturer = String(series?.manufacturer || '').trim().toLowerCase()
  const device = manufacturer ? config.devices?.[manufacturer] : null
  return { ...config.default, ...(device || {}), manufacturer: manufacturer || 'default' }
}

export function createIsotropicPlan(volume, preset) {
  const sourceSpacing = ['x', 'y', 'z'].map(axis => Number(volumeValue(volume, `spacing${axis.toUpperCase()}`, `spacing_${axis}`)))
  const sourceDims = ['x', 'y', 'z'].map(axis => Number(volumeValue(volume, `dim${axis.toUpperCase()}`, `dim_${axis}`)))
  if (!sourceSpacing.every(finitePositive) || !sourceDims.every(finitePositive)) {
    return { shouldResample: false, reason: 'invalid source spacing', sourceSpacing }
  }

  const preferredSpacing = finitePositive(preset?.targetSpacingMm)
    ? Number(preset.targetSpacingMm)
    : Math.max(Number(preset?.minimumSpacingMm) || 0.3, Math.min(...sourceSpacing))
  const maxVoxelCount = finitePositive(preset?.maxVoxelCount)
    ? Number(preset.maxVoxelCount)
    : DEFAULT_MAX_VOXELS

  let targetSpacingMm = preferredSpacing
  let outputDims = estimatedDims(volume, targetSpacingMm)
  const preferredVoxelCount = voxelCount(outputDims)
  if (preferredVoxelCount > maxVoxelCount) {
    targetSpacingMm *= Math.cbrt(preferredVoxelCount / maxVoxelCount)
    targetSpacingMm = Math.ceil(targetSpacingMm * 1000) / 1000
    outputDims = estimatedDims(volume, targetSpacingMm)
    while (voxelCount(outputDims) > maxVoxelCount) {
      targetSpacingMm = Math.ceil((targetSpacingMm + 0.001) * 1000) / 1000
      outputDims = estimatedDims(volume, targetSpacingMm)
    }
  }

  return {
    shouldResample: sourceSpacing.some(spacing => Math.abs(spacing - targetSpacingMm) > 0.001),
    reason: preferredVoxelCount > maxVoxelCount ? 'limited by maxVoxelCount' : 'source-derived spacing',
    sourceSpacing,
    targetSpacingMm,
    outputDims,
    outputVoxelCount: voxelCount(outputDims),
    manufacturer: preset?.manufacturer || 'default',
  }
}
