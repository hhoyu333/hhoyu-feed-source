import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray'
import type {
  ImagingVolume,
  Matrix3x3,
  VolumeGeometry,
} from './contracts'
import {
  getCornerstoneRuntime,
  type CornerstoneRuntime,
} from './dicomDataService'

type VolumeEntry = {
  refs: number
  promise: Promise<any>
  imageSignature: string
  cleanupTimer: ReturnType<typeof setTimeout> | null
  core: CornerstoneRuntime['core']
  estimatedBytes: number
}

export type CornerstoneVolumeLease = {
  core: CornerstoneRuntime['core']
  volume: any
  volumeId: string
  release: () => void
}

export type ImagingVolumeLoadProgress = {
  framesProcessed: number
  framesLoaded: number
  totalNumFrames: number
  failedFrames: number
  percentage: number
}

export class ImagingVolumeLoadError extends Error {
  code: 'INCOMPLETE' | 'MISSING_RENDER_DATA' | 'INVALID_VOLUME'
  progress?: ImagingVolumeLoadProgress

  constructor(
    code: ImagingVolumeLoadError['code'],
    message: string,
    progress?: ImagingVolumeLoadProgress,
  ) {
    super(message)
    this.name = 'ImagingVolumeLoadError'
    this.code = code
    this.progress = progress
  }
}

type AcquireOptions = {
  volumeId: string
  imageIds: string[]
  runtime?: CornerstoneRuntime
  warmup?: boolean
  retentionMs?: number
}

const volumeEntries = new Map<string, VolumeEntry>()
const DEFAULT_RETENTION_MS = 60_000
const perfEnabled = import.meta.env.DEV

function logVolumeSnapshot(reason: string) {
  if (!perfEnabled) return
  const entries = Array.from(volumeEntries.values())
  console.log('[HHOYU Imaging Perf] Cornerstone volumes', {
    reason,
    count: entries.length,
    active: entries.filter(entry => entry.refs > 0).length,
    estimatedMB: (entries.reduce((total, entry) => total + entry.estimatedBytes, 0) / 1024 / 1024).toFixed(1),
  })
}

function hashText(value: string) {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function imageIdsSignature(imageIds: string[]) {
  return `${imageIds.length}-${hashText(imageIds.join('\n'))}`
}

export function createSeriesVolumeId(
  seriesInstanceUid: string | undefined,
  imageIds: string[],
  context = '',
) {
  const identity = (seriesInstanceUid?.trim() || imageIds.join('\n')) + context
  return `cornerstoneStreamingImageVolume:hhoyu-series-${hashText(identity)}`
}

function removeVolume(core: CornerstoneRuntime['core'], volumeId: string) {
  try {
    if (core.cache.getVolumeLoadObject(volumeId)) {
      core.cache.removeVolumeLoadObject(volumeId)
    }
  } catch {
    // The cache may already have been cleared by a compatibility purge.
  }
}

export async function acquireCornerstoneVolume({
  volumeId,
  imageIds,
  runtime,
  warmup = true,
  retentionMs = DEFAULT_RETENTION_MS,
}: AcquireOptions): Promise<CornerstoneVolumeLease> {
  if (!volumeId) throw new Error('Volume ID is required')
  if (imageIds.length < 2) throw new Error('A volume requires at least two images')

  const resolvedRuntime = runtime || await getCornerstoneRuntime()
  const { core } = resolvedRuntime
  const imageSignature = imageIdsSignature(imageIds)
  let entry = volumeEntries.get(volumeId)

  if (entry && entry.imageSignature !== imageSignature) {
    if (entry.refs > 0) {
      throw new Error(`Volume ${volumeId} is already in use by a different image series`)
    }
    if (entry.cleanupTimer) clearTimeout(entry.cleanupTimer)
    volumeEntries.delete(volumeId)
    removeVolume(entry.core, volumeId)
    entry = undefined
  }

  if (!entry) {
    const promise = (async () => {
      if (warmup) {
        await core.imageLoader.loadAndCacheImage(
          imageIds[Math.floor(imageIds.length / 2)],
        )
      }
      return core.volumeLoader.createAndCacheVolume(volumeId, { imageIds })
    })()
    entry = {
      refs: 0,
      promise,
      imageSignature,
      cleanupTimer: null,
      core,
      estimatedBytes: 0,
    }
    volumeEntries.set(volumeId, entry)
    promise.catch(() => {
      if (volumeEntries.get(volumeId) === entry) {
        volumeEntries.delete(volumeId)
      }
    })
  }

  if (entry.cleanupTimer) {
    clearTimeout(entry.cleanupTimer)
    entry.cleanupTimer = null
  }
  entry.refs += 1
  const volume = await entry.promise
  const scalarData = volume?.imageData?.getPointData?.()?.getScalars?.()?.getData?.()
  if (scalarData?.byteLength) entry.estimatedBytes = Number(scalarData.byteLength)
  logVolumeSnapshot('acquire')
  let released = false

  return {
    core,
    volume,
    volumeId,
    release: () => {
      if (released) return
      released = true
      const current = volumeEntries.get(volumeId)
      if (!current) {
        removeVolume(core, volumeId)
        return
      }
      current.refs = Math.max(0, current.refs - 1)
      if (current.refs === 0) {
        const cleanup = () => {
          const retained = volumeEntries.get(volumeId)
          if (retained !== current || retained.refs > 0) return
          volumeEntries.delete(volumeId)
          removeVolume(retained.core, volumeId)
          logVolumeSnapshot('release')
        }
        if (retentionMs <= 0) cleanup()
        else current.cleanupTimer = setTimeout(cleanup, retentionMs)
      }
    },
  }
}

export async function releaseCornerstoneVolume(volumeId: string) {
  const { core } = await getCornerstoneRuntime()
  const entry = volumeEntries.get(volumeId)
  if (entry?.cleanupTimer) clearTimeout(entry.cleanupTimer)
  volumeEntries.delete(volumeId)
  removeVolume(core, volumeId)
  logVolumeSnapshot('forced release')
}

function toFiniteTuple(
  value: unknown,
  length: number,
  label: string,
): number[] {
  if (!value || typeof (value as ArrayLike<number>).length !== 'number') {
    throw new ImagingVolumeLoadError('INVALID_VOLUME', `${label} 缺失`)
  }
  const result = Array.from(value as ArrayLike<number>, Number)
  if (result.length !== length || result.some(item => !Number.isFinite(item))) {
    throw new ImagingVolumeLoadError('INVALID_VOLUME', `${label} 无效`)
  }
  return result
}

function resolveGeometry(volume: any): VolumeGeometry {
  const dimensions = toFiniteTuple(volume?.dimensions, 3, '体数据尺寸')
  const spacing = toFiniteTuple(volume?.spacing, 3, '体素间距')
  const origin = toFiniteTuple(volume?.origin, 3, '体数据原点')
  const direction = toFiniteTuple(volume?.direction, 9, '体数据方向')

  if (dimensions.some(value => !Number.isInteger(value) || value <= 0)) {
    throw new ImagingVolumeLoadError('INVALID_VOLUME', '体数据尺寸必须为正整数')
  }
  if (spacing.some(value => value <= 0)) {
    throw new ImagingVolumeLoadError('INVALID_VOLUME', '体素间距必须大于 0')
  }

  // ── Z-spacing sanity check ──
  const zSpacing = spacing[2]
  const sliceCount = dimensions[2]
  const xySize = Math.max(dimensions[0], dimensions[1]) * Math.max(spacing[0], spacing[1])
  const zExtent = zSpacing * (sliceCount - 1)

  // If z-extent is < 10% of xy extent but sliceCount > 100, z-spacing is likely wrong
  if (sliceCount > 100 && zExtent < xySize * 0.10) {
    console.warn(
      '[VolumeGeometry] z-spacing anomaly:',
      `zExtent=${zExtent.toFixed(1)}mm, xyExtent≈${xySize.toFixed(1)}mm, slices=${sliceCount}, zSpacing=${zSpacing}`,
      '— this may cause a "stacked cylinder" artifact. Check DICOM SliceThickness vs SpacingBetweenSlices.'
    )
  }

  const determinant =
    direction[0] * (direction[4] * direction[8] - direction[5] * direction[7])
    - direction[1] * (direction[3] * direction[8] - direction[5] * direction[6])
    + direction[2] * (direction[3] * direction[7] - direction[4] * direction[6])
  if (Math.abs(determinant) < 1e-8) {
    throw new ImagingVolumeLoadError('INVALID_VOLUME', '体数据方向矩阵不可逆')
  }

  return {
    dimensions: dimensions as VolumeGeometry['dimensions'],
    spacing: spacing as VolumeGeometry['spacing'],
    origin: origin as VolumeGeometry['origin'],
    direction: direction as Matrix3x3,
  }
}

// Log geometry on every volume load for diagnostics
function logVolumeGeometry(volumeId: string, geo: VolumeGeometry) {
  const [dx, dy, dz] = geo.dimensions
  const [sx, sy, sz] = geo.spacing
  console.log(
    `[HHOYU Imaging Perf] Volume Geometry: ${volumeId}`,
    `\n  dims=${dx}×${dy}×${dz}`,
    `\n  spacing=${sx}×${sy}×${sz}mm`,
    `\n  origin=[${geo.origin.map(v => v.toFixed(1)).join(',')}]`,
    `\n  zExtent=${(sz * (dz - 1)).toFixed(1)}mm`,
    `\n  xyExtent=${((dx - 1) * sx).toFixed(0)}×${((dy - 1) * sy).toFixed(0)}mm`,
  )
}

function resolveNumberOfComponents(
  volume: any,
  scalars: any,
  scalarData: ArrayLike<number>,
  geometry: VolumeGeometry,
) {
  const reported = Number(scalars?.getNumberOfComponents?.())
  if (Number.isInteger(reported) && reported > 0) return reported

  const voxelCount = geometry.dimensions.reduce((total, value) => total * value, 1)
  const inferred = scalarData.length / voxelCount
  if (Number.isInteger(inferred) && inferred > 0 && inferred <= 4) return inferred

  const additional = Number(volume?.additionalDetails?.numberOfComponents)
  if (Number.isInteger(additional) && additional > 0) return additional
  return 1
}

export function createImagingVolumeFromCornerstone(
  volume: any,
  seriesInstanceUid: string,
): ImagingVolume | null {
  const imageData = volume?.imageData
  if (!imageData) return null
  const geometry = resolveGeometry(volume)
  logVolumeGeometry(String(volume?.volumeId || 'unknown'), geometry)
  const pointData = imageData.getPointData?.()
  let scalars = pointData?.getScalars?.()
  let scalarData = scalars?.getData?.()

  if (!scalarData?.length) {
    const values = volume?.voxelManager?.getCompleteScalarDataArray?.()
    if (values?.length) {
      // Zero-copy: vtkDataArray stores a reference to the TypedArray (Float32Array)
      // from Cornerstone3D's internal store. Do NOT use Array.from() or new Float32Array()
      // here — it would duplicate ~768MB per CBCT volume.
      if (import.meta.env.DEV && !(values instanceof Float32Array || values instanceof Int16Array || values instanceof Uint8Array)) {
        console.warn('[Memory] volumeDataService: voxelManager.getCompleteScalarDataArray() returned non-TypedArray — potential copy', typeof values, values.constructor?.name)
      }
      const numberOfComponents = resolveNumberOfComponents(
        volume,
        null,
        values,
        geometry,
      )
      scalars = vtkDataArray.newInstance({
        name: 'Pixels',
        values,
        numberOfComponents,
      })
      pointData?.setScalars?.(scalars)
      imageData.modified?.()
      scalarData = values
    }
  }

  if (!scalars || !scalarData?.length) return null
  const numberOfComponents = resolveNumberOfComponents(
    volume,
    scalars,
    scalarData,
    geometry,
  )
  const scalarType =
    volume?.dataType
    || scalars?.getDataType?.()
    || scalarData?.constructor?.name
    || 'unknown'

  imageData.modified?.()
  return {
    id: String(volume?.volumeId || ''),
    seriesInstanceUid,
    geometry,
    scalarType: String(scalarType),
    scalarData,
    numberOfComponents,
    source: 'cornerstone',
    resampled: false,
    renderData: imageData,
  }
}

function normalizeLoadProgress(
  loadStatus: any,
  expectedFrames: number,
): ImagingVolumeLoadProgress {
  const framesProcessed = Math.max(0, Number(loadStatus?.framesProcessed) || 0)
  const framesLoaded = Math.max(0, Number(loadStatus?.framesLoaded) || 0)
  const totalNumFrames = Math.max(
    1,
    Number(loadStatus?.totalNumFrames) || expectedFrames,
  )
  return {
    framesProcessed,
    framesLoaded,
    totalNumFrames,
    failedFrames: Math.max(0, framesProcessed - framesLoaded),
    percentage: Math.min(100, Math.round((framesProcessed / totalNumFrames) * 100)),
  }
}

export async function loadImagingVolume(
  lease: CornerstoneVolumeLease,
  options: {
    seriesInstanceUid: string
    expectedFrames: number
    onProgress?: (progress: ImagingVolumeLoadProgress) => void
  },
): Promise<ImagingVolume> {
  const readyVolume = createImagingVolumeFromCornerstone(
    lease.volume,
    options.seriesInstanceUid,
  )
  if (readyVolume) return readyVolume

  return new Promise((resolve, reject) => {
    lease.volume.load((loadStatus: any) => {
      const progress = normalizeLoadProgress(loadStatus, options.expectedFrames)
      options.onProgress?.(progress)
      if (progress.framesProcessed < progress.totalNumFrames) return
      if (progress.framesLoaded < progress.totalNumFrames) {
        reject(new ImagingVolumeLoadError(
          'INCOMPLETE',
          `体数据载入不完整：成功 ${progress.framesLoaded}/${progress.totalNumFrames} 个切片`,
          progress,
        ))
        return
      }

      try {
        const imagingVolume = createImagingVolumeFromCornerstone(
          lease.volume,
          options.seriesInstanceUid,
        )
        if (!imagingVolume) {
          reject(new ImagingVolumeLoadError(
            'MISSING_RENDER_DATA',
            '体数据已载入，但没有生成可用于 VTK.js 渲染的像素数据',
            progress,
          ))
          return
        }
        resolve(imagingVolume)
      } catch (error) {
        reject(error)
      }
    })
  })
}

export function getVolumeServiceSnapshot() {
  return Array.from(volumeEntries, ([volumeId, entry]) => ({
    volumeId,
    refs: entry.refs,
    retained: entry.refs === 0,
    imageSignature: entry.imageSignature,
  }))
}
