import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction'
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction'

export type CbctRenderingStyle = 'clinical' | 'bone' | 'softTissue' | 'highDensity' | 'metalSuppression' | 'nerveFocus'
export type CbctRenderQuality = 'balanced' | 'fine'
export type CbctBlendMode = 'composite' | 'mip' | 'minip' | 'average'

type TransferPoint = [number, number, number, number]
type OpacityPoint = [number, number]
type ScalarStats = {
  min: number
  max: number
  p01: number
  p10: number
  p35: number
  p50: number
  p62: number
  p70: number
  p78: number
  p86: number
  p94: number
  p98: number
  p995: number
  rawLike: boolean
}
type StyleDefinition = {
  label: string
  colors: TransferPoint[]
  opacity: OpacityPoint[]
  ambient: number
  diffuse: number
  specular: number
  specularPower: number
  gradient: [number, number, number, number]
  sampleDistanceMultiplier: number
}

type AdaptiveTransferDefinition = Pick<StyleDefinition, 'colors' | 'opacity' | 'gradient'>
const scalarStatsCache = new WeakMap<object, ScalarStats | null>()
const viewportRenderFrames = new WeakMap<object, number>()

function scheduleViewportRender(viewport: any) {
  if (!viewport?.render) return
  if (typeof window === 'undefined' || !window.requestAnimationFrame) {
    viewport.render()
    return
  }
  if (viewportRenderFrames.has(viewport)) return
  const frame = window.requestAnimationFrame(() => {
    viewportRenderFrames.delete(viewport)
    viewport.render()
  })
  viewportRenderFrames.set(viewport, frame)
}

export const CBCT_RENDERING_STYLES: Record<CbctRenderingStyle, StyleDefinition> = {
  clinical: {
    label: '标准骨窗',
    colors: [
      [-1000, 0, 0, 0],
      [-160, 0.035, 0.016, 0.006],
      [120, 0.23, 0.08, 0.025],
      [300, 0.55, 0.24, 0.07],
      [470, 0.78, 0.42, 0.13],
      [680, 0.93, 0.62, 0.25],
      [920, 1, 0.78, 0.45],
      [1350, 1, 0.9, 0.66],
      [1900, 1, 0.97, 0.84],
      [2500, 1, 1, 0.95],
      [3600, 0.96, 0.98, 1],
    ],
    opacity: [
      [-1000, 0],
      [120, 0],
      [260, 0.002],
      [380, 0.011],
      [500, 0.04],
      [650, 0.12],
      [820, 0.28],
      [1050, 0.48],
      [1400, 0.68],
      [1900, 0.84],
      [2600, 0.94],
      [3600, 0.98],
    ],
    ambient: 0.28,
    diffuse: 0.76,
    specular: 0.36,
    specularPower: 42,
    gradient: [8, 0.48, 150, 1],
    sampleDistanceMultiplier: 0.36,
  },
  bone: {
    label: '高清骨窗',
    colors: [
      [-1000, 0, 0, 0],
      [240, 0.18, 0.09, 0.035],
      [410, 0.62, 0.31, 0.1],
      [560, 0.86, 0.52, 0.2],
      [760, 1, 0.72, 0.36],
      [1080, 1, 0.86, 0.58],
      [1650, 1, 0.96, 0.82],
      [2450, 1, 1, 0.96],
      [3600, 0.95, 0.98, 1],
    ],
    opacity: [
      [-1000, 0],
      [300, 0],
      [420, 0.018],
      [520, 0.08],
      [630, 0.22],
      [760, 0.46],
      [950, 0.68],
      [1250, 0.82],
      [1800, 0.93],
      [2800, 0.98],
    ],
    ambient: 0.22,
    diffuse: 0.82,
    specular: 0.46,
    specularPower: 52,
    gradient: [6, 0.66, 120, 1],
    sampleDistanceMultiplier: 0.3,
  },
  softTissue: {
    label: '柔和沟通图',
    colors: [
      [-1000, 0, 0, 0],
      [-120, 0.045, 0.02, 0.01],
      [120, 0.25, 0.1, 0.035],
      [340, 0.58, 0.28, 0.1],
      [560, 0.82, 0.52, 0.22],
      [850, 0.96, 0.72, 0.42],
      [1300, 1, 0.88, 0.68],
      [2200, 1, 0.96, 0.86],
      [3400, 0.96, 0.98, 1],
    ],
    opacity: [
      [-1000, 0],
      [180, 0],
      [320, 0.002],
      [470, 0.016],
      [640, 0.06],
      [860, 0.17],
      [1150, 0.34],
      [1700, 0.52],
      [2500, 0.68],
    ],
    ambient: 0.38,
    diffuse: 0.68,
    specular: 0.2,
    specularPower: 24,
    gradient: [10, 0.38, 170, 0.9],
    sampleDistanceMultiplier: 0.48,
  },
  highDensity: {
    label: '牙釉质 / 植体',
    colors: [
      [-1000, 0, 0, 0],
      [700, 0.72, 0.69, 0.63],
      [1100, 0.94, 0.91, 0.82],
      [1550, 1, 0.98, 0.9],
      [2150, 1, 1, 1],
      [2900, 0.7, 0.8, 0.92],
      [4000, 0.97, 0.99, 1],
    ],
    opacity: [
      [-1000, 0],
      [650, 0],
      [900, 0.025],
      [1200, 0.13],
      [1650, 0.44],
      [2150, 0.78],
      [2850, 0.97],
    ],
    ambient: 0.24,
    diffuse: 0.7,
    specular: 0.72,
    specularPower: 78,
    gradient: [12, 0.28, 120, 1],
    sampleDistanceMultiplier: 0.5,
  },
  metalSuppression: {
    label: '植体伪影抑制',
    colors: [
      [-1000, 0, 0, 0],
      [260, 0.34, 0.25, 0.2],
      [520, 0.72, 0.62, 0.5],
      [880, 0.92, 0.84, 0.68],
      [1450, 0.98, 0.94, 0.84],
      [2300, 0.78, 0.83, 0.9],
      [4000, 0.64, 0.7, 0.8],
    ],
    opacity: [
      [-1000, 0],
      [300, 0],
      [480, 0.025],
      [680, 0.18],
      [980, 0.52],
      [1450, 0.76],
      [2200, 0.58],
      [3200, 0.34],
      [4000, 0.24],
    ],
    ambient: 0.34,
    diffuse: 0.66,
    specular: 0.2,
    specularPower: 24,
    gradient: [12, 0.48, 170, 1],
    sampleDistanceMultiplier: 0.44,
  },
  nerveFocus: {
    label: '神经管周围',
    colors: [
      [-1000, 0, 0, 0],
      [-80, 0.18, 0.08, 0.08],
      [180, 0.48, 0.28, 0.2],
      [380, 0.78, 0.62, 0.42],
      [620, 0.96, 0.86, 0.64],
      [1100, 1, 0.96, 0.82],
      [2200, 0.92, 0.95, 1],
    ],
    opacity: [
      [-1000, 0],
      [100, 0],
      [230, 0.006],
      [360, 0.025],
      [520, 0.09],
      [720, 0.24],
      [1050, 0.52],
      [1800, 0.78],
    ],
    ambient: 0.32,
    diffuse: 0.74,
    specular: 0.18,
    specularPower: 22,
    gradient: [8, 0.5, 150, 1],
    sampleDistanceMultiplier: 0.42,
  },
}

export const CBCT_BLEND_MODES: Record<CbctBlendMode, string> = {
  composite: '写实体绘制',
  mip: 'MIP',
  minip: 'MinIP',
  average: '平均投影',
}

function quantile(sorted: number[], q: number) {
  if (!sorted.length) return 0
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)))
  return sorted[index]
}

function getVolumeScalarStats(viewport: any): ScalarStats | null {
  const imageData = viewport?.getDefaultActor?.()?.actor?.getMapper?.()?.getInputData?.()
  const scalars = imageData?.getPointData?.()?.getScalars?.()
  const scalarData = scalars?.getData?.()
  const length = scalarData?.length ?? 0
  if (!length) return null
  if (typeof scalarData === 'object' && scalarStatsCache.has(scalarData)) {
    if (import.meta.env.DEV) console.log('[HHOYU Imaging Perf] ScalarStats cache hit')
    return scalarStatsCache.get(scalarData) ?? null
  }

  const startedAt = performance.now()
  const stride = Math.max(1, Math.floor(length / 120000))
  const samples: number[] = []
  for (let index = 0; index < length; index += stride) {
    const value = Number(scalarData[index])
    if (Number.isFinite(value)) samples.push(value)
  }
  if (samples.length < 32) {
    if (typeof scalarData === 'object') scalarStatsCache.set(scalarData, null)
    return null
  }

  samples.sort((a, b) => a - b)
  const min = samples[0]
  const max = samples[samples.length - 1]
  const stats = {
    min,
    max,
    p01: quantile(samples, 0.01),
    p10: quantile(samples, 0.1),
    p35: quantile(samples, 0.35),
    p50: quantile(samples, 0.5),
    p62: quantile(samples, 0.62),
    p70: quantile(samples, 0.7),
    p78: quantile(samples, 0.78),
    p86: quantile(samples, 0.86),
    p94: quantile(samples, 0.94),
    p98: quantile(samples, 0.98),
    p995: quantile(samples, 0.995),
    rawLike: min >= -50 && max > 2500,
  }
  if (typeof scalarData === 'object') scalarStatsCache.set(scalarData, stats)
  if (import.meta.env.DEV) {
    console.log('[HHOYU Imaging Perf] ScalarStats cache miss', {
      durationMs: Math.round(performance.now() - startedAt),
      samples: samples.length,
    })
  }
  return stats
}

function orderedColorPoints(points: TransferPoint[]): TransferPoint[] {
  let previous = -Number.MAX_VALUE
  return points.map(([value, red, green, blue]) => {
    const next = Math.max(value, previous + 0.001)
    previous = next
    return [next, red, green, blue]
  })
}

function orderedOpacityPoints(points: OpacityPoint[]): OpacityPoint[] {
  let previous = -Number.MAX_VALUE
  return points.map(([value, alpha]) => {
    const next = Math.max(value, previous + 0.001)
    previous = next
    return [next, alpha]
  })
}

function resolveAdaptiveTransferDefinition(
  style: CbctRenderingStyle,
  definition: StyleDefinition,
  stats: ScalarStats | null,
): AdaptiveTransferDefinition {
  if (!stats?.rawLike) {
    return {
      colors: definition.colors,
      opacity: definition.opacity,
      gradient: definition.gradient,
    }
  }

  if (style === 'bone') {
    return {
      colors: orderedColorPoints([
        [stats.p01, 0, 0, 0],
        [stats.p50, 0.12, 0.055, 0.02],
        [stats.p62, 0.44, 0.18, 0.055],
        [stats.p70, 0.76, 0.38, 0.12],
        [stats.p78, 1, 0.63, 0.28],
        [stats.p86, 1, 0.8, 0.5],
        [stats.p94, 1, 0.93, 0.76],
        [stats.p98, 1, 0.99, 0.94],
        [stats.p995, 0.96, 0.98, 1],
      ]),
      opacity: orderedOpacityPoints([
        [stats.p01, 0],
        [stats.p62, 0],
        [stats.p62, 0.012],
        [stats.p70, 0.07],
        [stats.p78, 0.22],
        [stats.p86, 0.48],
        [stats.p94, 0.72],
        [stats.p98, 0.9],
        [stats.p995, 0.98],
      ]),
      gradient: [Math.max(4, (stats.max - stats.min) * 0.004), 0.66, Math.max(80, (stats.max - stats.min) * 0.03), 1],
    }
  }

  if (style === 'softTissue') {
    return {
      colors: orderedColorPoints([
        [stats.p01, 0, 0, 0],
        [stats.p35, 0.055, 0.025, 0.012],
        [stats.p62, 0.35, 0.15, 0.05],
        [stats.p70, 0.66, 0.34, 0.14],
        [stats.p78, 0.92, 0.6, 0.32],
        [stats.p86, 1, 0.76, 0.5],
        [stats.p94, 1, 0.9, 0.72],
        [stats.p98, 1, 0.96, 0.86],
      ]),
      opacity: orderedOpacityPoints([
        [stats.p01, 0],
        [stats.p62, 0],
        [stats.p70, 0.015],
        [stats.p78, 0.065],
        [stats.p86, 0.18],
        [stats.p94, 0.38],
        [stats.p98, 0.58],
        [stats.p995, 0.7],
      ]),
      gradient: [Math.max(8, (stats.max - stats.min) * 0.005), 0.38, Math.max(120, (stats.max - stats.min) * 0.04), 0.9],
    }
  }

  return {
    colors: orderedColorPoints([
      [stats.p01, 0, 0, 0],
      [stats.p35, 0.035, 0.016, 0.006],
      [stats.p62, 0.24, 0.085, 0.028],
      [stats.p70, 0.56, 0.24, 0.075],
      [stats.p78, 0.83, 0.47, 0.17],
      [stats.p86, 1, 0.68, 0.33],
      [stats.p94, 1, 0.86, 0.62],
      [stats.p98, 1, 0.97, 0.86],
      [stats.p995, 0.96, 0.98, 1],
    ]),
    opacity: orderedOpacityPoints([
      [stats.p01, 0],
      [stats.p62, 0],
      [stats.p70, 0.008],
      [stats.p78, 0.045],
      [stats.p86, 0.16],
      [stats.p94, 0.42],
      [stats.p98, 0.72],
      [stats.p995, 0.9],
    ]),
    gradient: [Math.max(6, (stats.max - stats.min) * 0.004), 0.5, Math.max(100, (stats.max - stats.min) * 0.035), 1],
  }
}

export function resetCbctCameraToFront(viewport: any) {
  if (!viewport) return
  // Match Cornerstone's coronal orientation so 3D dental views open face-on.
  viewport.setCamera({
    viewPlaneNormal: [0, -1, 0],
    viewUp: [0, 0, 1],
  })
  viewport.resetCamera()
  scheduleViewportRender(viewport)
}

export function setCbctRenderQuality(
  viewport: any,
  style: CbctRenderingStyle = 'clinical',
  quality: CbctRenderQuality = 'fine',
  interacting = false,
) {
  const definition = CBCT_RENDERING_STYLES[style]
  const mapper = viewport?.getDefaultActor?.()?.actor?.getMapper?.()
  const property = viewport?.getDefaultActor?.()?.actor?.getProperty?.()
  const multiplier = interacting
    ? Math.max(1.25, definition.sampleDistanceMultiplier * 3.2)
    : quality === 'fine'
      ? definition.sampleDistanceMultiplier
      : Math.max(0.72, definition.sampleDistanceMultiplier * 1.8)

  viewport?.setSampleDistanceMultiplier?.(multiplier)
  viewport?.setProperties?.({ sampleDistanceMultiplier: multiplier })
  mapper?.setAutoAdjustSampleDistances?.(true)
  property?.setComputeNormalFromOpacity?.(quality === 'fine' && !interacting)
  scheduleViewportRender(viewport)
}

export function applyCbctBlendMode(viewport: any, blendMode: CbctBlendMode) {
  const mapper = viewport?.getDefaultActor?.()?.actor?.getMapper?.()
  if (!mapper) return
  if (blendMode === 'mip') mapper.setBlendModeToMaximumIntensity?.()
  else if (blendMode === 'minip') mapper.setBlendModeToMinimumIntensity?.()
  else if (blendMode === 'average') mapper.setBlendModeToAverageIntensity?.()
  else mapper.setBlendModeToComposite?.()
  scheduleViewportRender(viewport)
}

export function applyCbctRenderingStyle(
  viewport: any,
  style: CbctRenderingStyle = 'clinical',
  quality: CbctRenderQuality = 'fine',
) {
  // Live: called by PanoramicViewer (全景 / 植入 3D) after the volume is set.
  // Previously this body referenced undefined symbols (resolveTransferDefinition,
  // property, quality) left over from the MPR removal, so every call threw and was
  // swallowed by the catch — the panoramic/implant volume rendered with no transfer
  // function. Reconstructed using the symbols that exist in this module. (S4)
  try {
    const definition = CBCT_RENDERING_STYLES[style] ?? CBCT_RENDERING_STYLES.clinical
    const transfer = resolveAdaptiveTransferDefinition(style, definition, getVolumeScalarStats(viewport))
    const property = viewport?.getDefaultActor?.()?.actor?.getProperty?.()
    if (!property) {
      if (import.meta.env.DEV) console.warn('[CBCT] applyCbctRenderingStyle: no volume property on viewport')
      return
    }

    let colors: any, opacity: any
    try { colors = vtkColorTransferFunction.newInstance() } catch { return }
    try { opacity = vtkPiecewiseFunction.newInstance() } catch { return }
    try { transfer.colors.forEach(([value, red, green, blue]) => { colors.addRGBPoint(value, red, green, blue) }) } catch {}
    try { transfer.opacity.forEach(([value, alpha]) => { opacity.addPoint(value, alpha) }) } catch {}

    property.setRGBTransferFunction(0, colors)
    property.setScalarOpacity(0, opacity)
    property.setShade(true)
    property.setAmbient(definition.ambient)
    property.setDiffuse(definition.diffuse)
    property.setSpecular(definition.specular)
    property.setSpecularPower(definition.specularPower)
    property.setUseGradientOpacity(0, true)
    property.setGradientOpacityMinimumValue(0, transfer.gradient[0])
    property.setGradientOpacityMinimumOpacity(0, transfer.gradient[1])
    property.setGradientOpacityMaximumValue(0, transfer.gradient[2])
    property.setGradientOpacityMaximumOpacity(0, transfer.gradient[3])

    setCbctRenderQuality(viewport, style, quality)
  } catch (e) {
    if (import.meta.env.DEV) console.warn('[CBCT] applyCbctRenderingStyle failed:', e)
  }
}
