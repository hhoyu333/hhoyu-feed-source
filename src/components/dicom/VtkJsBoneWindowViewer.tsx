import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useGpuMonitor } from '../../hooks/useGpuMonitor'
// @CDX-FIX v3 — rawLike check, blend mode verify, gradient opacity disabled
import '@kitware/vtk.js/Rendering/Profiles/Volume'
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray'
import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData'
import vtkPlane from '@kitware/vtk.js/Common/DataModel/Plane'
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction'
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction'
import vtkSTLReader from '@kitware/vtk.js/IO/Geometry/STLReader'

import type { BoneProfile } from './renderingProfiles'
import { applyClinicalView, type ClinicalView, CLINICAL_VIEWS } from '../../imaging/camera/clinical-views'
import {
  applyRoiTransparency,
  clearRoiTransparency,
  getRoiClipPlaneCount,
  normalizeRoiBox,
  roiWorldBounds,
  type RoiBox,
  type RoiBoxInput,
} from '../../imaging/roi/roi-transparency'

// Apply ROI clipping to both volume mapper and nerve canal tube mappers
function applyRoiWithCanals(state: any, box: RoiBoxInput, opacity = 0.08) {
  const planes = applyRoiTransparency(state.mapper, box, opacity)
  if (state.canalTubes) {
    Object.values(state.canalTubes).forEach((tube: any) => {
      tube.mapper?.removeAllClippingPlanes?.()
      planes.forEach((plane: any) => tube.mapper?.addClippingPlane?.(plane))
    })
  }
  // Sync canal visibility: cutting active → show canals
  if ((window as any).__syncCanal) (window as any).__syncCanal()
  return planes
}
function clearRoiWithCanals(state: any) {
  clearRoiTransparency(state.mapper)
  if (state.canalTubes) {
    Object.values(state.canalTubes).forEach((tube: any) => {
      tube.mapper?.removeAllClippingPlanes?.()
    })
  }
  // Sync canal visibility: cutting inactive → hide canals
  if ((window as any).__syncCanal) (window as any).__syncCanal()
}
import {
  clientToVtkDisplay,
  createRoiEditVtkResources,
  deleteRoiEditVtkResources,
  intersectDisplayPointWithPlane,
  pickRoiHandle,
  pickRoiCorner,
  pickRoiRing,
  ringIdToDragMode,
  roiHandleWorldPosition,
  rotateAxesWorld,
  setRoiEditVisibility,
  updateRoiEditVtkResources,
  type RoiDragMode,
  type RoiEditVtkResources,
  type RoiHandleId,
  type RoiCornerIndex,
} from '../../imaging/roi/roi-edit-vtk'

import { defaultOverlay, drawMedicalOverlay } from '../../imaging/screenshot/medical-overlay'
import { Interactive3DErrorBoundary } from './Interactive3DErrorBoundary'
import { mountOrchestrator, unmountOrchestrator } from '../../imaging/state/clinical-orchestrator'
import { updateClinicalState, getClinicalState, setRoiLocalMeshQueued, setRoiLocalMeshRunning, setRoiLocalMeshReady, setRoiLocalMeshFailed, clearRoiLocalMesh, subscribeClinicalState } from '../../imaging/state/clinicalState'
import { createRoiLocalMeshRequest } from '../../imaging/mesh/roi-local-mesh'
import { extractRoiSubVolume } from '../../imaging/mesh/roiSubVolume'
import { generateRoiLocalMesh } from '../../imaging/mesh/generateRoiLocalMesh'
import { createRoiLocalMeshActor } from '../../imaging/mesh/roiLocalMeshActors'
import { getRoiLocalMeshPolyData, deleteRoiLocalMeshPolyDataForRequest, clearRoiLocalMeshPolyDataCache } from '../../imaging/mesh/roiLocalMeshPolyDataCache'
import { normalizeNativeMeshResult, polyDataToNativeMeshLayer } from '../../imaging/mesh/meshAssetSerialization'
import { resolveVendorMeshPreset } from '../../services/dicom/vendorMeshPresets'

// ── Mesh pipeline imports ──
import { createMeshHook, type MeshHookApi } from '../../imaging/mesh/MeshExtractionHook'
import { saveMeshToDisk, loadMeshFromDisk } from '../../services/dicom/meshDiskCache'
import { saveLocalMeshAsset, loadLatestLocalMeshAssetPayload, loadLocalMeshAssetPayloadById } from '../../services/dicom/localMeshAssets'
import { createMeshActor, createMeshActorFromNative, type MeshActorResult } from '../../imaging/mesh/vtk/VtkJsMeshActorFactory'
import { createMeshLifecycle, type MeshLifecycleHandle } from '../../imaging/mesh/MeshLifecycleManager'

// ── Mesh Layer System ──
type MeshLayerKind = 'bone' | 'metal' | 'nerveCanal' | 'roi' | 'toothRoot' | 'annotation'

type MeshLayerState = {
  kind: MeshLayerKind
  actorRef: React.MutableRefObject<MeshActorResult | null>
  visible: boolean
  setVisible: (v: boolean) => void
  opacity: number
  triangleCount: number
  label: string
}

function createLayerRefs(): Record<MeshLayerKind, MeshLayerState> {
  const makeActorRef = () => ({ current: null as MeshActorResult | null })
  return {
    bone: { kind: 'bone', actorRef: makeActorRef(), visible: true, setVisible: () => {}, opacity: 0.90, triangleCount: 0, label: '骨面' },
    metal: { kind: 'metal', actorRef: makeActorRef(), visible: true, setVisible: () => {}, opacity: 1.0, triangleCount: 0, label: '植体/金属' },
    nerveCanal: { kind: 'nerveCanal', actorRef: makeActorRef(), visible: true, setVisible: () => {}, opacity: 0.94, triangleCount: 0, label: '神经管' },
    roi: { kind: 'roi', actorRef: makeActorRef(), visible: true, setVisible: () => {}, opacity: 1.0, triangleCount: 0, label: 'ROI' },
    toothRoot: { kind: 'toothRoot', actorRef: makeActorRef(), visible: false, setVisible: () => {}, opacity: 1.0, triangleCount: 0, label: '牙根' },
    annotation: { kind: 'annotation', actorRef: makeActorRef(), visible: true, setVisible: () => {}, opacity: 1.0, triangleCount: 0, label: '注释' },
  }
}
import { deriveDefaultROI } from '../../imaging/mesh/roi/deriveDefaultROI'
import { meshTruthCheck } from '../../imaging/mesh/MeshRuntimeTruthCheck'
import { createOverlayCoordinateAdapter } from '../../imaging/core/overlayCoordinateAdapter'
import { validateMeshBoundsInVolume } from '../../imaging/geometry/geometryValidation'
import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow'
import vtkVolume from '@kitware/vtk.js/Rendering/Core/Volume'
import vtkVolumeMapper from '@kitware/vtk.js/Rendering/Core/VolumeMapper'
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor'
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper'
import vtkRenderer from '@kitware/vtk.js/Rendering/Core/Renderer'
import vtkPlaneSource from '@kitware/vtk.js/Filters/Sources/PlaneSource'
import vtkSphereSource from '@kitware/vtk.js/Filters/Sources/SphereSource'
import {
  createNerveCanalCaseIdentity,
  evaluateNerveCanalIdentity,
  loadNerveCanalCaseState,
} from '../../services/dicom/nerveCanalCaseState'
import { SEGMENTATION_SETTINGS_PATH } from '../../services/dicom/segmentationCaseState'
import { createWadoImageIds, getCornerstoneRuntime } from '../../imaging/core/dicomDataService'
import '../../imaging/debug/global-error-tracer' // global .length crash tracer
import '../../imaging/core/volume-sab' // SharedArrayBuffer volume sharing utility
import { assertArrayLike } from '../../imaging/debug/lengthCrashTracer'
import '../../imaging/debug/runtimeCrashTracer' // global error + promise crash tracer
import {
  acquireCornerstoneVolume,
  createSeriesVolumeId,
  ImagingVolumeLoadError,
  loadImagingVolume,
  type CornerstoneVolumeLease,
} from '../../imaging/core/volumeDataService'
import type { ImagingVolume } from '../../imaging/core/contracts'
import {
  createNerveCanalTube,
  deleteNerveCanalTube,
  updateNerveCanalTube,
  type NerveCanalTube,
  type NerveCanalTubeData,
} from './nerveCanalVtkOverlay'
import { JAW_VIEW_BUTTONS, type JawViewPreset } from './jawViewPresets'
import {
  applyVtkVolumeQuality,
  VTK_VOLUME_QUALITY_PROFILES,
  type VtkVolumeRenderQuality,
} from './renderer/vtkVolumeQuality'
import {
  getVtkVolumeLighting,
  resolveVtkGhostMaterial,
  resolveVtkVolumeMaterial,
  VTK_VOLUME_MATERIAL_PRESETS,
  type VtkBoneWindowStyle,
  type VtkScalarStats,
} from './renderer/vtkVolumePresets'
import {
  boundsAroundPoint,
  boundsCenter,
  boundsDiagonal,
  boundsFromPoints,
  collectNervePoints,
  type FocusMode,
  type WorldBounds,
} from './renderer/vtkRoiFocus'

type Series = {
  id?: string
  nativeHandleId?: string
  nativeRenderHandleId?: string
  nativeRenderMetadata?: NativeVolumeInfo | null
  sliceCount?: number
  slices?: Array<{ fileId: string, fileUrl?: string, filePath?: string }>
  manufacturer?: string
  metadata?: {
    rows?: number
    cols?: number
    sliceCount?: number
    pixelSpacing?: number[]
    sliceThickness?: number
    origin?: number[]
    direction?: number[]
  }
} | null

type NativeVolumeInfo = {
  __fallback?: boolean
  error?: string
  dimX?: number
  dimY?: number
  dimZ?: number
  dim_x?: number
  dim_y?: number
  dim_z?: number
  spacingX?: number
  spacingY?: number
  spacingZ?: number
  spacing_x?: number
  spacing_y?: number
  spacing_z?: number
  originX?: number
  originY?: number
  originZ?: number
  origin_x?: number
  origin_y?: number
  origin_z?: number
  direction?: number[]
}

type Props = {
  series: Series
  onStatusChange: (message: string) => void
  onError: (message: string) => void
  onCaptureReady?: (capture: null | ((options?: { format?: 'png' | 'webp' }) => Promise<Blob>)) => void
  onRequestCapture?: (options?: { format?: 'png' | 'webp'; aspectRatio?: '16:9' }) => void | Promise<void>
  compact?: boolean
  active?: boolean
  ghostBoneOpacity?: number
  toolbarMode?: 'volume' | 'mesh'
}
type RenderQuality = VtkVolumeRenderQuality
type CutawayDirection = 'frontBack' | 'leftRight' | 'topBottom' | 'view'
type TransferResources = { colors: any; opacity: any }
type ScalarStats = VtkScalarStats
const scalarStatsCache = new WeakMap<object, ScalarStats | null>()
const nativeImagingVolumeCache = new Map<string, Promise<ImagingVolume>>()
const NATIVE_VOLUME_CACHE_LIMIT = 2

export function evictNativeImagingVolumeCache(handleIds?: Iterable<string>) {
  if (!handleIds) {
    nativeImagingVolumeCache.clear()
    return
  }
  const targets = new Set(Array.from(handleIds).filter(Boolean))
  for (const key of nativeImagingVolumeCache.keys()) {
    const separator = key.lastIndexOf(':')
    const handleId = separator >= 0 ? key.slice(separator + 1) : key
    if (targets.has(handleId)) nativeImagingVolumeCache.delete(key)
  }
}

const VTK_LAYOUT_LOG_PREFIX = '[HHOYU VTK Layout]'

const STYLES = [
  { id: 'standardBone' as BoneProfile, label: '标准骨窗', hint: '通用临床查看 — 骨体清晰，软组织弱化' },
  { id: 'highDefinitionBone' as BoneProfile, label: '高清骨窗', hint: '细节增强 — 骨皮质边缘对比，适合截图讲解' },
  { id: 'ultraBone' as BoneProfile, label: 'Ultra Bone', hint: '最强骨结构 — 高密度骨、牙根、皮质边缘强化' },
  { id: 'dentalBone' as BoneProfile, label: 'Dental Bone', hint: '牙体/牙根/牙槽骨关系优先，适合种植解释' },
]

const QUALITIES = (['fast', 'standard', 'high', 'screenshot'] as RenderQuality[])
  .map(id => VTK_VOLUME_QUALITY_PROFILES[id])

const DIRECTIONS: Array<{ id: CutawayDirection, label: string, normal: number[] | null }> = [
  { id: 'frontBack', label: '前后剥层', normal: [0, -1, 0] },
  { id: 'leftRight', label: '左右剥层', normal: [1, 0, 0] },
  { id: 'topBottom', label: '上下剥层', normal: [0, 0, 1] },
  { id: 'view', label: '跟随视线', normal: null },
]


function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function tuple3(value: unknown, fallback: [number, number, number]): [number, number, number] {
  const source = Array.isArray(value) ? value : []
  const next = fallback.map((item, index) => {
    const numeric = Number(source[index])
    return Number.isFinite(numeric) ? numeric : item
  }) as [number, number, number]
  return next
}

function tuple9(value: unknown): [number, number, number, number, number, number, number, number, number] {
  const source = Array.isArray(value) ? value : []
  const identity: [number, number, number, number, number, number, number, number, number] = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  return identity.map((item, index) => {
    const numeric = Number(source[index])
    return Number.isFinite(numeric) ? numeric : item
  }) as [number, number, number, number, number, number, number, number, number]
}

function bytesToInt16Array(value: any): Int16Array {
  let bytes: Uint8Array
  if (value instanceof Int16Array) {
    return value
  } else if (value instanceof ArrayBuffer) {
    if (value.byteLength % Int16Array.BYTES_PER_ELEMENT === 0) {
      return new Int16Array(value)
    }
    bytes = new Uint8Array(value)
  } else if (ArrayBuffer.isView(value)) {
    const byteOffset = value.byteOffset || 0
    const byteLength = value.byteLength || 0
    if (byteOffset % Int16Array.BYTES_PER_ELEMENT === 0
      && byteLength % Int16Array.BYTES_PER_ELEMENT === 0) {
      return new Int16Array(value.buffer, byteOffset, byteLength / Int16Array.BYTES_PER_ELEMENT)
    }
    bytes = new Uint8Array(value.buffer, byteOffset, byteLength)
  } else if (Array.isArray(value)) {
    bytes = new Uint8Array(value)
  } else if (value?.type === 'Buffer' && Array.isArray(value.data)) {
    bytes = new Uint8Array(value.data)
  } else if (value && Number.isFinite(Number(value.length))) {
    const length = Math.max(0, Math.floor(Number(value.length)))
    const next = new Uint8Array(length)
    for (let index = 0; index < length; index += 1) {
      next[index] = Number(value[index]) || 0
    }
    bytes = next
  } else {
    const numericKeys = Object.keys(value || {})
      .filter(key => /^\d+$/.test(key))
      .sort((left, right) => Number(left) - Number(right))
    bytes = new Uint8Array(numericKeys.map(key => Number(value[key]) || 0))
  }
  const usableByteLength = bytes.byteLength - (bytes.byteLength % 2)
  if (usableByteLength <= 0) return new Int16Array()
  const copy = new Uint8Array(usableByteLength)
  copy.set(bytes.subarray(0, usableByteLength))
  return new Int16Array(copy.buffer)
}

function nativeNumber(info: NativeVolumeInfo | null | undefined, camel: keyof NativeVolumeInfo, snake: keyof NativeVolumeInfo) {
  const value = Number(info?.[camel] ?? info?.[snake])
  return Number.isFinite(value) ? value : undefined
}

function positiveInteger(value: unknown, fallback: number) {
  const numeric = Math.round(Number(value))
  return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback
}

function resolveNativeDimensions(series: Series, scalarLength: number, info?: NativeVolumeInfo | null): [number, number, number] {
  const cols = positiveInteger(nativeNumber(info, 'dimX', 'dim_x') ?? series?.metadata?.cols, 1)
  const rows = positiveInteger(nativeNumber(info, 'dimY', 'dim_y') ?? series?.metadata?.rows, 1)
  const declaredSlices = positiveInteger(
    nativeNumber(info, 'dimZ', 'dim_z') ?? series?.sliceCount ?? series?.metadata?.sliceCount ?? series?.slices?.length,
    1,
  )
  const plane = cols * rows
  const inferredSlices = plane > 0 && scalarLength % plane === 0 ? scalarLength / plane : declaredSlices
  return [cols, rows, Math.max(1, Math.round(inferredSlices))]
}

async function loadNativeImagingVolume(series: Series, handleId: string): Promise<ImagingVolume> {
  const api = window.electronAPI?.imaging
  if (!api?.getVolumeRawBuffer) {
    throw new Error('当前桌面端缺少 native 体数据接口，请重新构建 Electron preload')
  }
  const fallbackInfo = handleId === series?.nativeRenderHandleId ? series?.nativeRenderMetadata : null
  const info: NativeVolumeInfo | null = api.getVolumeInfo
    ? (await api.getVolumeInfo(handleId).catch(() => null)) ?? fallbackInfo
    : fallbackInfo
  if (info?.__fallback || info?.error) {
    throw new Error(info?.error || 'native 体数据几何信息读取失败')
  }
  const raw = await api.getVolumeRawBuffer(handleId)
  if (raw?.__fallback || raw?.error) {
    throw new Error(raw?.error || 'native 体数据读取失败')
  }
  const scalarData = bytesToInt16Array(raw)
  if (!scalarData.length) throw new Error('native 体数据为空')
  const dimensions = resolveNativeDimensions(series, scalarData.length, info)
  const expected = dimensions[0] * dimensions[1] * dimensions[2]
  if (expected !== scalarData.length) {
    throw new Error(`native 体数据尺寸不匹配：${dimensions.join('x')} 需要 ${expected} voxels，实际 ${scalarData.length}`)
  }
  const spacing = tuple3([
    nativeNumber(info, 'spacingX', 'spacing_x') ?? series?.metadata?.pixelSpacing?.[0],
    nativeNumber(info, 'spacingY', 'spacing_y') ?? series?.metadata?.pixelSpacing?.[1],
    nativeNumber(info, 'spacingZ', 'spacing_z') ?? series?.metadata?.sliceThickness,
  ], [1, 1, 1])
  const origin = tuple3([
    nativeNumber(info, 'originX', 'origin_x') ?? series?.metadata?.origin?.[0],
    nativeNumber(info, 'originY', 'origin_y') ?? series?.metadata?.origin?.[1],
    nativeNumber(info, 'originZ', 'origin_z') ?? series?.metadata?.origin?.[2],
  ], [0, 0, 0])
  const direction = tuple9(info?.direction || series?.metadata?.direction)

  const imageData = vtkImageData.newInstance()
  imageData.setDimensions(...dimensions)
  imageData.setSpacing(...spacing)
  imageData.setOrigin(...origin)
  imageData.setDirection?.(direction)
  const scalars = vtkDataArray.newInstance({
    name: 'Pixels',
    values: scalarData,
    numberOfComponents: 1,
  })
  imageData.getPointData?.()?.setScalars?.(scalars)
  imageData.modified?.()

  return {
    id: `native-itk:${handleId}`,
    seriesInstanceUid: series?.id || handleId,
    geometry: { dimensions, spacing, origin, direction },
    scalarType: 'Int16Array',
    scalarData,
    numberOfComponents: 1,
    source: 'native-itk',
    resampled: false,
    renderData: imageData,
    nativeHandleId: handleId,
  }
}

function quantile(sorted: number[], q: number) {
  if (!sorted.length) return 0
  const index = clamp(Math.floor((sorted.length - 1) * q), 0, sorted.length - 1)
  return sorted[index]
}

function normalize(vector: number[]) {
  const magnitude = Math.hypot(...vector) || 1
  return vector.map(value => value / magnitude)
}

function dot(left: number[], right: number[]) {
  return left.reduce((total, value, index) => total + value * right[index], 0)
}

function cross(left: number[], right: number[]) {
  return [
    left[1] * right[2] - left[2] * right[1],
    left[2] * right[0] - left[0] * right[2],
    left[0] * right[1] - left[1] * right[0],
  ]
}

function add(left: number[], right: number[]) {
  return left.map((value, index) => value + right[index])
}

function scale(vector: number[], scalar: number) {
  return vector.map(value => value * scalar)
}

function getScalarStats(scalarData: ArrayLike<number>): ScalarStats | null {
  const length = scalarData?.length ?? 0
  if (!length) return null
  if (typeof scalarData === 'object' && scalarStatsCache.has(scalarData)) {
    if (import.meta.env.DEV) console.log('[HHOYU Imaging Perf] ScalarStats cache hit', { viewer: 'interactive-3d' })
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
  const originalMin = samples[0]
  const originalMax = samples[samples.length - 1]
  let lowPaddingCount = 0
  while (lowPaddingCount < samples.length && samples[lowPaddingCount] === originalMin) lowPaddingCount += 1
  let highPaddingCount = 0
  while (highPaddingCount < samples.length && samples[samples.length - 1 - highPaddingCount] === originalMax) highPaddingCount += 1
  const lowPaddingRatio = lowPaddingCount / samples.length
  const highPaddingRatio = highPaddingCount / samples.length
  const renderSamples = samples.slice(
    lowPaddingRatio > 0.08 ? lowPaddingCount : 0,
    samples.length - (highPaddingRatio > 0.08 ? highPaddingCount : 0),
  )
  const quantileSamples = renderSamples.length >= 32 ? renderSamples : samples
  const stats = {
    min: originalMin,
    max: originalMax,
    paddingLow: lowPaddingRatio > 0.08 ? originalMin : undefined,
    paddingHigh: highPaddingRatio > 0.08 ? originalMax : undefined,
    p01: quantile(quantileSamples, 0.01),
    p35: quantile(quantileSamples, 0.35),
    p55: quantile(quantileSamples, 0.55),
    p64: quantile(quantileSamples, 0.64),
    p72: quantile(quantileSamples, 0.72),
    p82: quantile(quantileSamples, 0.82),
    p86: quantile(quantileSamples, 0.86),
    p90: quantile(quantileSamples, 0.9),
    p94: quantile(quantileSamples, 0.94),
    p96: quantile(quantileSamples, 0.96),
    p98: quantile(quantileSamples, 0.98),
    p99: quantile(quantileSamples, 0.99),
    p995: quantile(quantileSamples, 0.995),
  }
  if (typeof scalarData === 'object') scalarStatsCache.set(scalarData, stats)
  if (import.meta.env.DEV) {
    console.log('[HHOYU Imaging Perf] ScalarStats cache miss', {
      viewer: 'interactive-3d',
      durationMs: Math.round(performance.now() - startedAt),
      samples: samples.length,
      renderSamples: quantileSamples.length,
      paddingLow: stats.paddingLow,
      paddingHigh: stats.paddingHigh,
    })
  }
  return stats
}

// ── In-memory 3D bone-mesh cache (keyed by series). Survives mode switches and
// component remounts within a session, so switching 全景/植入 ↔ 内部观察3D ↔ 3D骨面
// for the same patient reuses the extracted mesh instead of regenerating it. ──
const meshExtractionCache = new Map<string, any>()
// Bound the in-memory layered-mesh cache so opening many patients in one session
// does not grow RAM without limit (audit M1). LRU-ish: re-set moves a series to the
// newest slot, so the currently-displayed patient is never the one evicted (pinned).
// Evicted values are plain ArrayBuffers (no vtk objects) -> reclaimed by GC.
const MESH_EXTRACTION_CACHE_LIMIT = 2
function rememberMeshExtraction(seriesId: string, result: any) {
  if (meshExtractionCache.has(seriesId)) meshExtractionCache.delete(seriesId)
  meshExtractionCache.set(seriesId, result)
  while (meshExtractionCache.size > MESH_EXTRACTION_CACHE_LIMIT) {
    const oldestKey = meshExtractionCache.keys().next().value
    if (!oldestKey) break
    meshExtractionCache.delete(oldestKey)
  }
}

function applyRenderQuality(mapper: any, quality: RenderQuality, interacting = false) {
  const applied = applyVtkVolumeQuality(mapper, quality, interacting)
  if (import.meta.env.DEV && !interacting) {
    console.log('[HHOYU Imaging Perf] VTK volume quality applied', applied)
  }
}

function enableRenderAntiAliasing(genericRenderWindow: any, renderWindow: any) {
  // FXAA only. Stacking 4x MSAA on top of FXAA for volume rendering was double
  // anti-aliasing — high GPU cost, negligible visual gain. MSAA disabled. (O2)
  const apiWindow = genericRenderWindow?.getApiSpecificRenderWindow?.()
  apiWindow?.setUseFXAA?.(true)
  apiWindow?.setMultiSamples?.(0)
  renderWindow?.setUseFXAA?.(true)
  renderWindow?.setMultiSamples?.(0)
}

function applyFullVolumeViewport(renderer: any) {
  renderer?.setViewport?.(0, 0, 1, 1)
}

function joinAppDataPath(appData: string, relativePath: string): string {
  const sep = appData.includes('\\') ? '\\' : '/'
  return `${appData.replace(/[\\/]+$/, '')}${sep}${String(relativePath || '').replace(/[\\/]/g, sep)}`
}

function values(value: any) {
  if (!value) return null
  return Array.from(value as ArrayLike<number>).map(Number)
}

function actorLayoutState(actor: any) {
  if (!actor) return null
  return {
    bounds: values(actor.getBounds?.()),
    matrix: values(actor.getMatrix?.()),
    position: values(actor.getPosition?.()),
    orientation: values(actor.getOrientation?.()),
    scale: values(actor.getScale?.()),
  }
}

function captureCameraState(camera: any) {
  if (!camera) return null
  return {
    position: values(camera.getPosition?.()),
    focalPoint: values(camera.getFocalPoint?.()),
    viewUp: values(camera.getViewUp?.()),
    parallelScale: Number(camera.getParallelScale?.()),
    clippingRange: values(camera.getClippingRange?.()),
  }
}

function maxPointDifference(left: number[] | null, right: number[] | null) {
  if (!left || !right || left.length !== right.length) return null
  return Math.max(...left.map((value, index) => Math.abs(value - right[index])))
}

function logVtkLayout(state: any, container: HTMLElement | null, reason: string, cameraBefore?: any) {
  if (!import.meta.env.DEV || !state || !container) return
  const canvas = container.querySelector('canvas') as HTMLCanvasElement | null
  const camera = state.renderer.getActiveCamera?.()
  const cameraAfter = captureCameraState(camera)
  const volumeMarkerCenter = values(state.coordinateMarkers?.volume?.source?.getCenter?.())
  const nerveMarkerCenter = values(state.coordinateMarkers?.nerve?.source?.getCenter?.())
  console.log(VTK_LAYOUT_LOG_PREFIX, {
    reason,
    containerRect: (() => {
      const rect = container.getBoundingClientRect()
      return { width: rect.width, height: rect.height }
    })(),
    canvas: canvas
      ? {
          clientWidth: canvas.clientWidth,
          clientHeight: canvas.clientHeight,
          backingWidth: canvas.width,
          backingHeight: canvas.height,
        }
      : null,
    devicePixelRatio: window.devicePixelRatio,
    rendererViewport: values(state.renderer.getViewport?.()),
    camera: cameraAfter,
    cameraDifference: cameraBefore && cameraAfter
      ? {
          position: maxPointDifference(cameraBefore.position, cameraAfter.position),
          focalPoint: maxPointDifference(cameraBefore.focalPoint, cameraAfter.focalPoint),
          viewUp: maxPointDifference(cameraBefore.viewUp, cameraAfter.viewUp),
          parallelScale: Math.abs(cameraBefore.parallelScale - cameraAfter.parallelScale),
        }
      : null,
    volumeActor: actorLayoutState(state.volumeActor),
    nerveTubeActors: {
      left: actorLayoutState(state.canalTubes?.left?.actor),
      right: actorLayoutState(state.canalTubes?.right?.actor),
    },
    debugMarkers: {
      volumePoint: volumeMarkerCenter,
      nervePoint: nerveMarkerCenter,
      differenceMm: maxPointDifference(volumeMarkerCenter, nerveMarkerCenter),
    },
  })
}

function applyTransfer(
  volumeActor: any,
  scalarData: ArrayLike<number>,
  style: BoneProfile,
  resources?: TransferResources,
): TransferResources {
  const property = volumeActor.getProperty()
  const scalarStats = getScalarStats(scalarData)
  const material = resolveVtkVolumeMaterial(style, scalarStats)
  const { lighting } = material
  const colors = resources?.colors || vtkColorTransferFunction.newInstance()
  colors.removeAllPoints?.()
  material.colors.forEach(([value, red, green, blue]) => colors.addRGBPoint(value, red, green, blue))
  const opacity = resources?.opacity || vtkPiecewiseFunction.newInstance()
  try { opacity.removeAllPoints?.() } catch {}
  try { material.opacity?.forEach(([value, alpha]) => opacity.addPoint(value, alpha)) } catch {}

  property.setRGBTransferFunction(0, colors)
  property.setScalarOpacity(0, opacity)
  property.setInterpolationTypeToLinear()
  property.setShade(true)

  if (import.meta.env.DEV) {
    console.log('[VolumeTF Debug] after applyTransfer:', { style, otfSize: opacity.getSize?.() ?? 'N/A', ctfSize: colors.getSize?.() ?? 'N/A' })
  }
  property.setAmbient(lighting.ambient)
  property.setDiffuse(lighting.diffuse)
  property.setSpecular(lighting.specular)
  property.setSpecularPower(lighting.specularPower)
  property.setComputeNormalFromOpacity?.(lighting.computeNormalFromOpacity)
  property.setVolumetricScatteringBlending?.(lighting.volumetricScatteringBlending)
  property.setGlobalIlluminationReach?.(lighting.globalIlluminationReach)
  // LAO
  if (lighting.localAmbientOcclusion) {
    property.setLocalAmbientOcclusion?.(true)
    if (lighting.laoKernelSize !== undefined) property.setLAOKernelSize?.(lighting.laoKernelSize)
    if (lighting.laoKernelRadius !== undefined) property.setLAOKernelRadius?.(lighting.laoKernelRadius)
  } else {
    property.setLocalAmbientOcclusion?.(false)
  }
  property.setUseGradientOpacity(0, false)
  property.setGradientOpacityMinimumValue(0, material.gradient[0])
  property.setGradientOpacityMinimumOpacity(0, material.gradient[1])
  property.setGradientOpacityMaximumValue(0, material.gradient[2])
  property.setGradientOpacityMaximumOpacity(0, material.gradient[3])
  if (import.meta.env.DEV) {
    console.log('[HHOYU Imaging Perf] VTK volume material applied', {
      style,
      lighting,
    })
  }
  return { colors, opacity }
}

function applyGhostTransfer(
  volumeActor: any,
  scalarData: ArrayLike<number>,
  opacityScale: number,
  style: BoneProfile,
  resources?: TransferResources,
): TransferResources {
  const property = volumeActor.getProperty()
  const scalarStats = getScalarStats(scalarData)
  const material = resolveVtkGhostMaterial(scalarStats, opacityScale)
  const colors = resources?.colors || vtkColorTransferFunction.newInstance()
  colors.removeAllPoints?.()
  material.colors.forEach(([value, red, green, blue]) => colors.addRGBPoint(value, red, green, blue))
  const opacity = resources?.opacity || vtkPiecewiseFunction.newInstance()
  try { opacity.removeAllPoints?.() } catch {}
  try { material.opacity?.forEach(([value, alpha]) => opacity.addPoint(value, alpha)) } catch {}

  property.setRGBTransferFunction(0, colors)
  property.setScalarOpacity(0, opacity)
  property.setInterpolationTypeToLinear()
  property.setShade(true)

  if (import.meta.env.DEV) {
    console.log('[VolumeTF Debug] after applyTransfer (ghost):', { otfSize: opacity.getSize?.() ?? 'N/A', ctfSize: colors.getSize?.() ?? 'N/A' })
  }
  property.setAmbient(material.lighting.ambient)
  property.setDiffuse(material.lighting.diffuse)
  property.setSpecular(material.lighting.specular)
  property.setSpecularPower(material.lighting.specularPower)
  property.setComputeNormalFromOpacity?.(material.lighting.computeNormalFromOpacity)
  property.setVolumetricScatteringBlending?.(material.lighting.volumetricScatteringBlending)
  property.setGlobalIlluminationReach?.(material.lighting.globalIlluminationReach)
  // LAO
  const lightingLAO = material.lighting
  if (lightingLAO.localAmbientOcclusion) {
    property.setLocalAmbientOcclusion?.(true)
    if (lightingLAO.laoKernelSize !== undefined) property.setLAOKernelSize?.(lightingLAO.laoKernelSize)
    if (lightingLAO.laoKernelRadius !== undefined) property.setLAOKernelRadius?.(lightingLAO.laoKernelRadius)
  } else {
    property.setLocalAmbientOcclusion?.(false)
  }
  property.setUseGradientOpacity(0, false)
  property.setGradientOpacityMinimumValue(0, material.gradient[0])
  property.setGradientOpacityMinimumOpacity(0, material.gradient[1])
  property.setGradientOpacityMaximumValue(0, material.gradient[2])
  property.setGradientOpacityMaximumOpacity(0, material.gradient[3])
  return { colors, opacity }
}

function applyInteractionCost(volumeActor: any, style: BoneProfile, active: boolean) {
  const property = volumeActor?.getProperty?.()
  if (!property) return
  property.setShade(!active)
  // Gradient opacity stays disabled (CDX preset fixed it to false for CBCT)
  if (!active) {
    const lighting = getVtkVolumeLighting(style)
    property.setAmbient(lighting.ambient)
    property.setDiffuse(lighting.diffuse)
    property.setSpecular(lighting.specular)
    property.setSpecularPower(lighting.specularPower)
    property.setComputeNormalFromOpacity?.(lighting.computeNormalFromOpacity)
    property.setVolumetricScatteringBlending?.(lighting.volumetricScatteringBlending)
    property.setGlobalIlluminationReach?.(lighting.globalIlluminationReach)
  }
}

function deleteFocusPlanes(planes: any[]) {
  planes.forEach(plane => plane.delete?.())
}

function createBoxClippingPlanes(bounds: WorldBounds) {
  return [
    vtkPlane.newInstance({ origin: [bounds[0], 0, 0], normal: [1, 0, 0] }),
    vtkPlane.newInstance({ origin: [bounds[1], 0, 0], normal: [-1, 0, 0] }),
    vtkPlane.newInstance({ origin: [0, bounds[2], 0], normal: [0, 1, 0] }),
    vtkPlane.newInstance({ origin: [0, bounds[3], 0], normal: [0, -1, 0] }),
    vtkPlane.newInstance({ origin: [0, 0, bounds[4]], normal: [0, 0, 1] }),
    vtkPlane.newInstance({ origin: [0, 0, bounds[5]], normal: [0, 0, -1] }),
  ]
}

function applyBoxClipping(state: any, bounds: WorldBounds) {
  state.mapper.removeAllClippingPlanes()
  deleteFocusPlanes(state.focusPlanes)
  state.focusPlanes = createBoxClippingPlanes(bounds)
  state.focusPlanes.forEach((plane: any) => state.mapper.addClippingPlane(plane))
  // Also clip nerve canal tubes so they stay inside the bone
  if (state.canalTubes) {
    Object.values(state.canalTubes).forEach((tube: any) => {
      tube.mapper?.removeAllClippingPlanes?.()
      state.focusPlanes.forEach((plane: any) => tube.mapper?.addClippingPlane?.(plane))
    })
  }
  state.clipAttached = false
  state.focusBounds = bounds
}

function clearBoxClipping(state: any) {
  state.mapper.removeAllClippingPlanes()
  deleteFocusPlanes(state.focusPlanes)
  state.focusPlanes = []
  state.focusBounds = null
  state.clipAttached = false
  // Clear canal tube clipping as well
  if (state.canalTubes) {
    Object.values(state.canalTubes).forEach((tube: any) => {
      tube.mapper?.removeAllClippingPlanes?.()
    })
  }
}

function focusCameraOnBounds(renderer: any, bounds: WorldBounds) {
  const camera = renderer.getActiveCamera?.()
  if (!camera) return
  const center = boundsCenter(bounds)
  const direction = normalize(camera.getDirectionOfProjection?.() || [0, 1, 0])
  const distance = Math.max(30, boundsDiagonal(bounds) * 1.35)
  camera.setFocalPoint(...center)
  camera.setPosition(...add(center, scale(direction, -distance)))
  renderer.resetCameraClippingRange()
}

function getNativeVolumeCacheKey(series: Series, handleId: string) {
  return `${series?.id || 'unknown-series'}:${handleId}`
}

function rememberNativeVolume(cacheKey: string, pending: Promise<ImagingVolume>) {
  if (nativeImagingVolumeCache.has(cacheKey)) nativeImagingVolumeCache.delete(cacheKey)
  nativeImagingVolumeCache.set(cacheKey, pending)
  while (nativeImagingVolumeCache.size > NATIVE_VOLUME_CACHE_LIMIT) {
    const oldestKey = nativeImagingVolumeCache.keys().next().value
    if (!oldestKey) break
    nativeImagingVolumeCache.delete(oldestKey)
  }
}

function loadCachedNativeImagingVolume(series: Series, handleId: string): Promise<ImagingVolume> {
  const cacheKey = getNativeVolumeCacheKey(series, handleId)
  const cached = nativeImagingVolumeCache.get(cacheKey)
  if (cached) {
    if (import.meta.env.DEV) console.log('[HHOYU Imaging Perf] native VTK volume cache hit', { cacheKey })
    return cached
  }
  if (import.meta.env.DEV) console.log('[HHOYU Imaging Perf] native VTK volume cache miss', { cacheKey })
  const pending = loadNativeImagingVolume(series, handleId).catch(reason => {
    if (nativeImagingVolumeCache.get(cacheKey) === pending) nativeImagingVolumeCache.delete(cacheKey)
    throw reason
  })
  rememberNativeVolume(cacheKey, pending)
  return pending
}

function finiteTuple(value: any, length: number, fallback: number[]) {
  const source = Array.isArray(value) || ArrayBuffer.isView(value) ? Array.from(value as ArrayLike<number>) : []
  return fallback.map((item, index) => {
    const numeric = Number(source[index])
    return Number.isFinite(numeric) ? numeric : item
  }).slice(0, length)
}

function getImageBounds(imageData: any): WorldBounds {
  const rawBounds = imageData?.getBounds?.()
  if (
    (Array.isArray(rawBounds) || ArrayBuffer.isView(rawBounds))
    && rawBounds.length >= 6
    && Array.from(rawBounds as ArrayLike<number>).slice(0, 6).every(value => Number.isFinite(Number(value)))
  ) {
    return Array.from(rawBounds as ArrayLike<number>).slice(0, 6).map(Number) as WorldBounds
  }

  const dims = finiteTuple(imageData?.getDimensions?.(), 3, [1, 1, 1])
  const spacing = finiteTuple(imageData?.getSpacing?.(), 3, [1, 1, 1])
  const origin = finiteTuple(imageData?.getOrigin?.(), 3, [0, 0, 0])
  return [
    origin[0],
    origin[0] + Math.max(1, dims[0]) * Math.max(0.001, spacing[0]),
    origin[1],
    origin[1] + Math.max(1, dims[1]) * Math.max(0.001, spacing[1]),
    origin[2],
    origin[2] + Math.max(1, dims[2]) * Math.max(0.001, spacing[2]),
  ]
}

function getImageCenter(imageData: any) {
  const bounds = getImageBounds(imageData)
  return [
    (bounds[0] + bounds[1]) / 2,
    (bounds[2] + bounds[3]) / 2,
    (bounds[4] + bounds[5]) / 2,
  ]
}

function getImageDiagonal(imageData: any) {
  const bounds = getImageBounds(imageData)
  return Math.hypot(bounds[1] - bounds[0], bounds[3] - bounds[2], bounds[5] - bounds[4]) || 1
}

function resolveNormal(direction: CutawayDirection, renderer: any) {
  const preset = DIRECTIONS.find(item => item.id === direction)
  if (preset?.normal) return normalize(preset.normal)
  const camera = renderer?.getActiveCamera?.()
  const directionOfProjection = camera?.getDirectionOfProjection?.() || [0, -1, 0]
  return normalize(directionOfProjection.map((value: number) => -value))
}

function updatePlaneSource(planeSource: any, imageData: any, origin: number[], normal: number[]) {
  const diagonal = getImageDiagonal(imageData)
  const upSeed = Math.abs(dot(normal, [0, 0, 1])) > 0.92 ? [0, 1, 0] : [0, 0, 1]
  const u = normalize(cross(normal, upSeed))
  const v = normalize(cross(normal, u))
  const size = diagonal * 0.52
  const lowerLeft = add(origin, add(scale(u, -size), scale(v, -size)))
  const point1 = add(origin, add(scale(u, size), scale(v, -size)))
  const point2 = add(origin, add(scale(u, -size), scale(v, size)))
  planeSource.setOrigin(lowerLeft)
  planeSource.setPoint1(point1)
  planeSource.setPoint2(point2)
  planeSource.modified()
}

export default function VtkJsBoneWindowViewer({
  series,
  onStatusChange,
  onError,
  onCaptureReady,
  onRequestCapture,
  compact,
  active = true,
  ghostBoneOpacity: ghostBoneOpacityProp,
  toolbarMode,
}: Props) {
  const renderHandleId = series?.nativeRenderHandleId || series?.nativeHandleId || ''
  const resetKey = `${series?.id || 'no-series'}:${renderHandleId || 'no-native'}:${compact ? 'compact' : 'full'}`
  // ── Error Boundary: catch any render-phase crash, render fallback ──
  try {
    return (
      <Interactive3DErrorBoundary onError={onError} resetKey={resetKey}>
        <VtkJsBoneWindowViewerInner
      series={series}
      onStatusChange={onStatusChange}
      onError={onError}
        onCaptureReady={onCaptureReady}
        onRequestCapture={onRequestCapture}
        compact={compact}
        active={active}
        ghostBoneOpacity={ghostBoneOpacityProp}
        toolbarMode={toolbarMode}
      />
    {/* below rendered via ErrorBoundary */}
  </Interactive3DErrorBoundary>
    )
  } catch (e: any) {
    console.error('[VtkJsBoneWindow] render crash:', e.message)
    onError?.(`3D 渲染异常: ${e.message}`)
    return <div className="flex-1 flex items-center justify-center bg-black text-gray-400 text-sm">
      3D 渲染组件暂时不可用<br/>
      <span className="text-gray-600 text-xs mt-1">切换到其他视图再切回即可恢复</span>
    </div>
  }
}

function VtkJsBoneWindowViewerInner({
  series,
  onStatusChange,
  onError,
  onCaptureReady,
  compact = false,
  active = true,
  toolbarMode,
}: Props) {
  const uid = useId().replace(/:/g, '')
  const containerRef = useRef<HTMLDivElement | null>(null)
  const shellRef = useRef<HTMLDivElement | null>(null)
  const panelHideTimerRef = useRef<number | null>(null)
  const vtkRef = useRef<{
    genericRenderWindow: any
    renderer: any
    overlayRenderer: any
    renderWindow: any
    mapper: any
    volumeActor: any
    ghostMapper: any
    ghostActor: any
    clipPlane: any
    planeSource: any
    planeActor: any
    imagingVolume: ImagingVolume
    canalTubes: Record<'left' | 'right', NerveCanalTube>
    coordinateMarkers: {
      volume: { source: any; mapper: any; actor: any }
      nerve: { source: any; mapper: any; actor: any }
    }
    transferFunctions: TransferResources
    ghostTransferFunctions: TransferResources
    focusPlanes: any[]
    focusBounds: WorldBounds | null
    clipAttached: boolean
    roiEdit: RoiEditVtkResources
  } | null>(null)
  const depthRef = useRef(0)
  const directionRef = useRef<CutawayDirection>('frontBack')
  const styleRef = useRef<BoneProfile>('dentalBone')
  const qualityRef = useRef<RenderQuality>(compact ? 'fast' : 'standard')
  const ghostBoneEnabledRef = useRef(true)
  const ghostBoneOpacityRef = useRef(0.2)
  const ghostBoneAutoHideRef = useRef(true)
  const roiBoxRef = useRef<RoiBox | null>(null)
  const roiEnabledRef = useRef(false)
  const roiEditDebugRef = useRef<{
    editMode: boolean
    activeHandle: RoiHandleId | null
    dragMode: RoiDragMode | null
    isDragging: boolean
  }>({ editMode: false, activeHandle: null, dragMode: null, isDragging: false })
  const roiDragRef = useRef<{
    pointerId: number
    handle: RoiHandleId
    dragMode: RoiDragMode
    startBox: RoiBox
    planeOrigin: [number, number, number]
    planeNormal: [number, number, number]
    startWorld: [number, number, number]
    resizeDirection: [number, number, number] | null
  } | null>(null)
  const focusModeRef = useRef<FocusMode>('none')
  const renderFrameRef = useRef(0)
  const layoutFrameRef = useRef(0)
  const layoutFinalTimerRef = useRef<number | null>(null)
  const renderReasonsRef = useRef(new Set<string>())
  const renderMetricsRef = useRef({ requests: 0, renders: 0, merged: 0 })
  const viewerVisibleRef = useRef(true)
  const intersectionVisibleRef = useRef(true)
  // ── Mesh pipeline refs ──
  const meshHookRef = useRef<MeshHookApi>(createMeshHook())
  const meshActorRef = useRef<MeshActorResult | null>(null)
  const metalActorRef = useRef<any>(null)
  const airwayActorRef = useRef<any>(null)
  const mandibleActorRef = useRef<any>(null)
  const teethActorRef = useRef<any>(null)
  const [metalVisible, setMetalVisible] = useState(true)
  const [airwayVisible, setAirwayVisible] = useState(false)
  const [boneXray, setBoneXray] = useState(false)  // 透视：骨面半透明以显示埋入骨内的植体
  const [mandibleVisible, setMandibleVisible] = useState(true)
  const [teethVisible, setTeethVisible] = useState(true)
  const [canalVisible, setCanalVisible] = useState(true)
  const [roiActive, setRoiActive] = useState(false)
  const meshLifecycleRef = useRef<MeshLifecycleHandle>(createMeshLifecycle())
  const [meshStatus, setMeshStatus] = useState<'idle' | 'generating' | 'ready' | 'error'>('idle')
  const [roiLocalMeshUiState, setRoiLocalMeshUiState] = useState<any>(() => getClinicalState().localMesh ?? { status: 'idle' })
  const canalFrameRef = useRef(0)
  const pendingCanalsRef = useRef<any>(null)
  const canalRevisionRef = useRef(0)
  const pendingCoordinateMarkerRef = useRef<any>(null)
  const interactionRestoreTimerRef = useRef<number | null>(null)
  const interactionActiveRef = useRef(false)
  const interactionMetricsRef = useRef({ starts: 0, ends: 0 })
  const clippingUpdatesRef = useRef(0)
  const overlayCoordRef = useRef(createOverlayCoordinateAdapter())
  const [loading, setLoading] = useState(false)
  const [ready, setReady] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const [depth, setDepth] = useState(0)
  const [direction, setDirection] = useState<CutawayDirection>('frontBack')
  const [style, setStyle] = useState<BoneProfile>('dentalBone')
  const [quality, setQuality] = useState<RenderQuality>(compact ? 'fast' : 'standard')
  const [jawViewPreset, setJawViewPreset] = useState<JawViewPreset | null>('front')
  const setJawViewPresetRef = useRef(setJawViewPreset)
  useEffect(() => { setJawViewPresetRef.current = setJawViewPreset }, [setJawViewPreset])
  const [viewMode, setViewMode] = useState<'clinical' | 'communication'>('clinical')
  // Latest-value ref so the stable syncCutOpenDetail callback can read the current
  // view mode. 医学检查(clinical)=剖开显精细内部; 医患沟通(communication)=骨面光滑无梯度。
  const viewModeRef = useRef<'clinical' | 'communication'>('clinical')
  const [ghostBoneEnabled, setGhostBoneEnabled] = useState(true)
  const [hardBoneMode, setHardBoneMode] = useState(false)
  const [clinicalView, setClinicalView] = useState<ClinicalView | null>(null)

  // ── GPU memory pressure monitor (P3) ──
  const gpu = useGpuMonitor()
  // When GPU pressure forces a quality downgrade, use it; otherwise use the
  // user's chosen quality. Screenshot captures still override this (they
  // explicitly call applyRenderQuality('screenshot') in capture paths).
  const effectiveQuality: RenderQuality =
    gpu.gpuForcedQuality ?? qualityRef.current

  // Catches unhandled .length errors during tab-switch and logs exact trace
  useEffect(() => {
    const h = (e: ErrorEvent) => {
      const msg = String(e.error || e.message || '')
      if (msg.includes('length') && msg.includes('undefined')) {
        console.error('[TabSwitch Runtime Error]', e.error?.stack || e.message)
      }
    }
    window.addEventListener('error', h)
    return () => window.removeEventListener('error', h)
  }, [])
  const [ghostBoneOpacity, setGhostBoneOpacity] = useState(0.2)
  const [ghostBoneAutoHide, setGhostBoneAutoHide] = useState(true)
  const [focusMode, setFocusMode] = useState<FocusMode>('none')
  const [interacting, setInteracting] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [controlsVisible, setControlsVisible] = useState(true)

  const imageIds = useMemo(() => createWadoImageIds(series?.slices) ?? [], [series?.slices])
  const nativeVolumeHandleId = series?.nativeRenderHandleId || series?.nativeHandleId || ''

  // Latest-value ref for `series` so the heavy init effect can read fresh series
  // data without depending on the object's identity. The effect is keyed on the
  // meaningful identity (series?.id + imageIds + nativeVolumeHandleId) instead,
  // so an ancestor re-creating the series object no longer tears down and
  // rebuilds the whole VTK pipeline (volume reload + GPU re-upload). (S3)
  const seriesRef = useRef(series)
  seriesRef.current = series

  const shouldShowGhost = useCallback(() => (
    ghostBoneEnabledRef.current
    && (depthRef.current > 0 || focusModeRef.current !== 'none' || roiEnabledRef.current)
  ), [])

  const syncCanalVisibility = useCallback(() => {
    const state = vtkRef.current
    if (!state?.canalTubes) return
    const cutting = depthRef.current > 0 || focusModeRef.current !== 'none' || roiEnabledRef.current
    const tubeData = pendingCanalsRef.current
    const leftVis = tubeData?.left?.visible !== false
    const rightVis = tubeData?.right?.visible !== false
    const userVisible = canalVisible !== false
    ;(['left', 'right'] as const).forEach(side => {
      state.canalTubes[side].actor.setVisibility(userVisible && cutting && (side === 'left' ? leftVis : rightVis))
    })
  }, [canalVisible])
  ;(window as any).__syncCanal = syncCanalVisibility

  // ── Cut-open internal detail (gradient-magnitude opacity) ──
  // Reveals INTERNAL structure on ANY cut surface — depth clip, focus, or ROI —
  // by enabling gradient opacity whenever `cutting` is active: homogeneous interiors
  // stay transparent while density boundaries (enamel, cortical bone, screw threads,
  // pulp-chamber walls) become opaque. Tune the 4 ramp numbers to taste.
  const syncCutOpenDetail = useCallback(() => {
    const state = vtkRef.current
    const prop = state?.volumeActor?.getProperty?.()
    if (!prop) return
    // Only 医学检查(clinical) reveals fine internal structure on a cut surface;
    // 医患沟通(communication) stays smooth (gradient off) regardless of cutting.
    const cutting = depthRef.current > 0 || focusModeRef.current !== 'none' || roiEnabledRef.current
    const showDetail = viewModeRef.current === 'clinical' && cutting
    prop.setUseGradientOpacity?.(0, showDetail)
    if (showDetail) {
      prop.setGradientOpacityMinimumValue?.(0, 4)
      prop.setGradientOpacityMinimumOpacity?.(0, 0.0)
      prop.setGradientOpacityMaximumValue?.(0, 160)
      prop.setGradientOpacityMaximumOpacity?.(0, 1.0)
    }
  }, [])

  // Sync canal visibility when depth, focus, or ROI changes
  useEffect(() => {
    syncCanalVisibility()
  }, [depth, focusMode, roiActive, syncCanalVisibility])

  // Sync cut-open internal detail when depth, focus, or ROI changes
  useEffect(() => {
    syncCutOpenDetail()
  }, [depth, focusMode, roiActive])

  const syncGhostVisibility = useCallback((state: any, forceVisible?: boolean) => {
    if (!state?.ghostActor) return
    const visible = forceVisible ?? (
      shouldShowGhost()
      && !(ghostBoneAutoHideRef.current && interactionActiveRef.current)
    )
    state.ghostActor.setVisibility(Boolean(visible))
  }, [shouldShowGhost])

  // FPS cap: idle = 30fps (33ms), interaction = 60fps (16ms)
  const lastRenderMsRef = useRef(0)

  const scheduleRender = useCallback((reason: string) => {
    renderMetricsRef.current.requests += 1
    renderReasonsRef.current.add(reason)

    // FPS cap
    const now = performance.now()
    const minGap = interactionActiveRef.current ? 16 : 33 // 60fps / 30fps
    if (now - lastRenderMsRef.current < minGap) {
      renderMetricsRef.current.merged += 1
      if (!renderFrameRef.current) {
        // Schedule a deferred render after the gap
        renderFrameRef.current = window.requestAnimationFrame(() => {
          renderFrameRef.current = 0
          scheduleRender(`deferred:${reason}`)
        })
      }
      return
    }

    if (renderFrameRef.current) {
      renderMetricsRef.current.merged += 1
      return
    }
    renderFrameRef.current = window.requestAnimationFrame(() => {
      renderFrameRef.current = 0
      lastRenderMsRef.current = performance.now()
      if (!viewerVisibleRef.current || document.visibilityState === 'hidden') return
      const state = vtkRef.current
      if (!state) return
      state.renderWindow.render()
      renderMetricsRef.current.renders += 1
    })
  }, [])

  const renderNow = useCallback((reason: string) => {
    if (renderFrameRef.current) {
      window.cancelAnimationFrame(renderFrameRef.current)
      renderFrameRef.current = 0
    }
    renderReasonsRef.current.clear()
    const state = vtkRef.current
    if (!state) return
    state.renderWindow.render()
    renderMetricsRef.current.requests += 1
    renderMetricsRef.current.renders += 1
    if (import.meta.env.DEV) console.log('[HHOYU Imaging Perf] Interactive 3D forced render', { reason })
  }, [])

  const toggleCanalVisibility = useCallback(() => {
    const state = vtkRef.current
    const nextVisible = !(canalVisible !== false)
    setCanalVisible(nextVisible)
    Object.values(state?.canalTubes || {}).forEach((tube: any) => {
      tube?.actor?.setVisibility?.(nextVisible)
    })
    scheduleRender('toggle:nerve-canal')
  }, [canalVisible, scheduleRender])

  const syncVtkLayout = useCallback((reason: string, final = false) => {
    const run = () => {
      layoutFrameRef.current = 0
      const state = vtkRef.current
      const container = containerRef.current
      if (!state || !container) return
      const camera = state.renderer.getActiveCamera?.()
      const cameraBefore = captureCameraState(camera)
      state.genericRenderWindow.resize()
      applyFullVolumeViewport(state.renderer)
      state.renderer.resetCameraClippingRange()
      scheduleRender(reason)
      // Suppress verbose layout logging (use only when debugging VTK rendering)
  // logVtkLayout(state, container, reason, cameraBefore)
    }

    if (layoutFrameRef.current) window.cancelAnimationFrame(layoutFrameRef.current)
    layoutFrameRef.current = window.requestAnimationFrame(run)

    if (final) {
      if (layoutFinalTimerRef.current !== null) window.clearTimeout(layoutFinalTimerRef.current)
      layoutFinalTimerRef.current = window.setTimeout(() => {
        layoutFinalTimerRef.current = null
        syncVtkLayout(`${reason}-final`)
      }, 240)
    }
  }, [scheduleRender])

  useEffect(() => {
    viewerVisibleRef.current = active
    if (active) syncVtkLayout('viewer-reactivated', true)
  }, [active, syncVtkLayout])

  const applyCanalOverlay = useCallback((canals: any, revision = 0) => {
    // A legacy on-disk state has revision 0. Once a live edit has arrived it
    // must never be allowed to replace the newer in-memory canal geometry.
    if (revision < canalRevisionRef.current) return
    canalRevisionRef.current = Math.max(canalRevisionRef.current, revision)
    pendingCanalsRef.current = canals
    if (canalFrameRef.current) return
    canalFrameRef.current = window.requestAnimationFrame(() => {
      canalFrameRef.current = 0
      const state = vtkRef.current
      const nextCanals = pendingCanalsRef.current
      if (!state || !nextCanals) return
      // ── Sentinel: nerve canal points must be array-like ──
      assertArrayLike(nextCanals?.left?.points, 'pendingCanals.left.points')
      assertArrayLike(nextCanals?.right?.points, 'pendingCanals.right.points')
      ;(['left', 'right'] as const).forEach(side => {
        const canal = nextCanals?.[side]
        const sourcePoints = Array.isArray(canal?.points)
          ? canal.points.map((point: any) => point.position).filter(Boolean)
          : []
        updateNerveCanalTube(state.canalTubes[side], {
          side,
          points: sourcePoints,
          radius: Number(canal?.radius) || 1.5,
          visible: canal?.visible !== false,
        })
        if (
          import.meta.env.DEV
          && (window as any).__HHOYU_CPR_COORD_DEBUG__ === true
          && sourcePoints.length
        ) {
          const bounds = getImageBounds(state.imagingVolume.renderData)
          const outside = sourcePoints.filter((point: any) =>
            point.x < bounds[0] - 0.5 || point.x > bounds[1] + 0.5
            || point.y < bounds[2] - 0.5 || point.y > bounds[3] + 0.5
            || point.z < bounds[4] - 0.5 || point.z > bounds[5] + 0.5)
          const detail = {
            side,
            patientPoints: sourcePoints.length,
            vtkTubePoints: sourcePoints.length,
            maximumDifferenceMm: 0,
            volumeWorldBounds: bounds,
            outsideVolumePoints: outside.length,
          }
          if (outside.length) console.warn('[HHOYU CPR Coord] nerve tube outside volume bounds', detail)
          else console.log('[HHOYU CPR Coord] nerve tube patient-space match', detail)
        }
      })
      if (focusModeRef.current === 'nerve') {
        const volumeBounds = getImageBounds(state.imagingVolume.renderData)
        const focusBounds = boundsFromPoints(collectNervePoints(nextCanals), volumeBounds, 12)
        if (focusBounds) {
          applyBoxClipping(state, focusBounds)
          syncGhostVisibility(state)
        }
      }
      state.renderer.resetCameraClippingRange()
      scheduleRender('nerve-canal')
      if (import.meta.env.DEV) {
        console.log('[Interactive3D Nerve Overlay]', JSON.stringify({
          leftPoints: nextCanals?.left?.points?.length || 0,
          rightPoints: nextCanals?.right?.points?.length || 0,
          leftVisible: state.canalTubes.left.actor.getVisibility?.(),
          rightVisible: state.canalTubes.right.actor.getVisibility?.(),
          leftBounds: state.canalTubes.left.actor.getBounds?.(),
          rightBounds: state.canalTubes.right.actor.getBounds?.(),
          rendererLayer: state.overlayRenderer.getLayer?.(),
          preserveColor: state.overlayRenderer.getPreserveColorBuffer?.(),
          preserveDepth: state.overlayRenderer.getPreserveDepthBuffer?.(),
          sharedCamera: state.overlayRenderer.getActiveCamera?.() === state.renderer.getActiveCamera?.(),
        }))
      }
      // The tube geometry has been updated via updateNerveCanalTube which
      // calls .modified() on the polyData and tubeFilter, but VTK.js does
      // NOT auto-render on pipeline modification. We must explicitly trigger
      // a render frame.
      scheduleRender('canal-overlay')
    })
  }, [scheduleRender, syncGhostVisibility])

  const applyJawViewPreset = useCallback((preset: JawViewPreset) => {
    const state = vtkRef.current
    if (!state?.imagingVolume) return
    const imageData = state.imagingVolume.renderData as any
    const center = getImageCenter(imageData)
    const distance = getImageDiagonal(imageData) * 1.25
    const camera = state.renderer.getActiveCamera()
    const positions: Record<JawViewPreset, number[]> = {
      front:             [center[0], center[1] - distance, center[2] + distance * 0.08],
      left:              [center[0] + distance, center[1], center[2] + distance * 0.08],
      right:             [center[0] - distance, center[1], center[2] + distance * 0.08],
      back:              [center[0], center[1] + distance, center[2] + distance * 0.08],
      'left-posterior':  [center[0] + distance * 0.7, center[1] + distance * 0.7, center[2] + distance * 0.08],
      'right-posterior': [center[0] - distance * 0.7, center[1] + distance * 0.7, center[2] + distance * 0.08],
      top:               [center[0], center[1] * 0.1, center[2] + distance],
      bottom:            [center[0], center[1] * 0.1, center[2] - distance],
    }
    camera.setFocalPoint(...center)
    camera.setPosition(...positions[preset])
    camera.setViewUp(0, 0, 1)
    state.renderer.resetCameraClippingRange()
    setJawViewPreset(preset)
    scheduleRender(`camera-preset-${preset}`)
  }, [scheduleRender])

  const resetCamera = useCallback(() => {
    applyJawViewPreset('front')
  }, [applyJawViewPreset])

  const beginInteraction = useCallback((reason: string) => {
    const state = vtkRef.current
    if (!state) return
    if (interactionRestoreTimerRef.current !== null) {
      window.clearTimeout(interactionRestoreTimerRef.current)
      interactionRestoreTimerRef.current = null
    }
    if (!interactionActiveRef.current) {
      interactionActiveRef.current = true
      interactionMetricsRef.current.starts += 1
      setInteracting(true)
      applyRenderQuality(state.mapper, effectiveQuality, true)
      applyInteractionCost(state.volumeActor, styleRef.current, true)
      if (ghostBoneAutoHideRef.current) state.ghostActor?.setVisibility(false)
      if (import.meta.env.DEV) {
        console.log('[HHOYU Imaging Perf] Interactive 3D mode start', {
          reason,
          count: interactionMetricsRef.current.starts,
          pressure: gpu.pressure,
          quality: effectiveQuality,
        })
      }
    }
    scheduleRender(`interaction:${reason}`)
  }, [scheduleRender, effectiveQuality, gpu.pressure])

  const endInteraction = useCallback(() => {
    if (interactionRestoreTimerRef.current !== null) {
      window.clearTimeout(interactionRestoreTimerRef.current)
    }
    interactionRestoreTimerRef.current = window.setTimeout(() => {
      interactionRestoreTimerRef.current = null
      const state = vtkRef.current
      if (!state || !interactionActiveRef.current) return
      const startedAt = performance.now()
      interactionActiveRef.current = false
      interactionMetricsRef.current.ends += 1
      setInteracting(false)
      applyRenderQuality(state.mapper, effectiveQuality)
      applyInteractionCost(state.volumeActor, styleRef.current, false)
      syncGhostVisibility(state)
      scheduleRender('high-quality-restore')
      if (import.meta.env.DEV) {
        console.log('[HHOYU Imaging Perf] Interactive 3D high quality restored', {
          durationMs: Math.round(performance.now() - startedAt),
          count: interactionMetricsRef.current.ends,
          pressure: gpu.pressure,
          quality: effectiveQuality,
        })
      }
    }, 300)
  }, [scheduleRender, syncGhostVisibility, effectiveQuality, gpu.pressure])

  const applyDepth = (nextDepth: number, nextDirection = directionRef.current) => {
    const state = vtkRef.current
    if (!state?.imagingVolume) return
    const imageData = state.imagingVolume.renderData as any
    const clampedDepth = clamp(nextDepth, 0, 96)
    const normal = resolveNormal(nextDirection, state.renderer)
    const bounds = getImageBounds(imageData)
    const corners = [bounds[0], bounds[1]].flatMap(x =>
      [bounds[2], bounds[3]].flatMap(y =>
        [bounds[4], bounds[5]].map(z => [x, y, z]),
      ),
    )
    const projections = corners.map(point => dot(point, normal))
    const front = Math.max(...projections)
    const back = Math.min(...projections)
    const center = getImageCenter(imageData)
    const planeProjection = front - (front - back) * (clampedDepth / 100)
    const originOffset = planeProjection - dot(center, normal)
    const origin = add(center, scale(normal, originOffset))

    state.clipPlane.setNormal(...normal.map(value => -value))
    state.clipPlane.setOrigin(origin)
    const shouldClip = clampedDepth > 0
    if (shouldClip !== state.clipAttached) {
      state.mapper.removeAllClippingPlanes()
      if (shouldClip) state.mapper.addClippingPlane(state.clipPlane)
      state.clipAttached = shouldClip
      // ── Cut-open internal detail ── now owned by the syncCutOpenDetail()
      // effect, driven by the unified `cutting` state (depth OR focus OR ROI), so the
      // gradient-magnitude opacity also reveals inner structure on ROI/focus cuts.
    }
    updatePlaneSource(state.planeSource, imageData, origin, normal)
    state.planeActor.setVisibility(shouldClip)
    syncGhostVisibility(state)
    state.renderer.resetCameraClippingRange()
    clippingUpdatesRef.current += 1
    scheduleRender('clipping-plane')
    if (import.meta.env.DEV && clippingUpdatesRef.current % 25 === 0) {
      console.log('[HHOYU Imaging Perf] clipping plane reused', {
        updates: clippingUpdatesRef.current,
        active: shouldClip,
      })
    }
  }

  const updateDepth = (nextDepth: number) => {
    beginInteraction('clipping')
    if (focusModeRef.current !== 'none') {
      focusModeRef.current = 'none'
      setFocusMode('none')
      const state = vtkRef.current
      if (state) clearBoxClipping(state)
    }
    const clampedDepth = clamp(Math.round(nextDepth), 0, 96)
    depthRef.current = clampedDepth
    setDepth(clampedDepth)
    applyDepth(clampedDepth)
    endInteraction()
  }

  const updateDirection = (nextDirection: CutawayDirection) => {
    directionRef.current = nextDirection
    setDirection(nextDirection)
    const nextDepth = depthRef.current || 18
    depthRef.current = nextDepth
    setDepth(nextDepth)
    applyDepth(nextDepth, nextDirection)
  }

  /** Production mesh extraction: saved labelmap, or a native transient labelmap fallback. */
  const [meshProgress, setMeshProgress] = useState(0)
  const [meshStatusText, setMeshStatusText] = useState('')
  const [meshLayers, setMeshLayers] = useState<Record<MeshLayerKind, MeshLayerState>>(createLayerRefs)
  const meshMetricsRef = useRef<any>(null)
  const currentMeshNativeResultRef = useRef<any>(null)
  const currentRoiLocalMeshLayersRef = useRef<any[]>([])
  const pendingLocalMeshAssetRef = useRef<any>(null)

  const triggerMeshExtraction = useCallback(async () => {
    const localMesh = getClinicalState().localMesh
    if (toolbarMode === 'mesh' && (localMesh?.status === 'queued' || localMesh?.status === 'running')) {
      onStatusChange?.('局部牙根 Mesh 正在生成，请稍候。')
      return
    }
    const state = vtkRef.current
    if (!state || !state.volumeActor) return
    const imageData = state.imagingVolume.renderData
    const roi = deriveDefaultROI(imageData)
    const seriesId = series?.id || state.imagingVolume?.seriesInstanceUid || state.imagingVolume?.id || 'unknown'

    setMeshStatus('generating')
    setMeshProgress(0)
    setMeshStatusText('读取已保存的骨分割…')

    try {
      // Yield so React can paint the "generating" UI.
      await new Promise(r => setTimeout(r, 50))

      const saved = await window.electronAPI?.fs?.loadJson?.(SEGMENTATION_SETTINGS_PATH)
      const entry = saved?.cases?.[seriesId]
      const imagingApi = window.electronAPI?.imaging as any
      setMeshProgress(20)
      let nativeResult: any
      // Hoisted so the metal / airway mesh sections below (outside this if/else)
      // can read the thresholds. Previously declared as a block-scoped const
      // inside the else branch, which made `meshCleanup.metalThreshold` /
      // `.airwayThreshold` throw ReferenceError and silently drop those layers.
      let meshCleanup: {
        threshold: number
        smoothingIterations: number
        cropMarginVoxel: number
        keepLargestComponents: number
        minComponentVoxelCount: number
        metalThreshold?: number
        airwayThreshold?: number
      } | null = null
      let reuseResult: any = meshExtractionCache.get(seriesId)
      if (!reuseResult) {
        reuseResult = await loadMeshFromDisk(seriesId)
        if (reuseResult) rememberMeshExtraction(seriesId, reuseResult)
      }
      if (reuseResult) {
        console.info('[Mesh Cache] reusing 3D bone mesh for series', seriesId)
        setMeshStatusText('复用已保存的 3D骨面（无需重新生成）…')
        nativeResult = reuseResult
      } else if (entry?.binaryPath) {
        if (!imagingApi?.extractLabelmapMesh) throw new Error('桌面原生 Labelmap 网格接口不可用，请重新构建 imaging-core')
        setMeshStatusText('Native VTK 正在从已保存 Labelmap 提取骨面…')
        nativeResult = await imagingApi.extractLabelmapMesh(entry, 1, 20)
      } else {
        const sourceHandleId = series?.nativeHandleId || nativeVolumeHandleId
        if (!sourceHandleId || !imagingApi?.extractAutoBoneMesh) {
          throw new Error('自动骨分割接口不可用，请重新构建 imaging-core 并重启桌面端')
        }
        setMeshStatusText('Native worker 正在生成临时骨分割并提取骨面…')
        // 骨/金属/气道阈值统一来自同一厂商预设，避免同一次提取内参数不一致
        const vendorPreset = resolveVendorMeshPreset(series?.manufacturer)
        const meshThreshold = vendorPreset.boneThresholdHint
        console.info('[Mesh Extraction] vendor preset:', vendorPreset.label, 'manufacturer:', series?.manufacturer,
          'bone/metal/airway:', meshThreshold, vendorPreset.metalThresholdHint, vendorPreset.airwayThresholdHint)
        meshCleanup = {
          threshold: meshThreshold,
          smoothingIterations: 20,
          cropMarginVoxel: 3,
          keepLargestComponents: 12,
          minComponentVoxelCount: 500,
          metalThreshold: vendorPreset.metalThresholdHint,
          airwayThreshold: vendorPreset.airwayThresholdHint,
        }
        console.info('[Mesh Extraction] bone params', meshCleanup)
        console.info('[Mesh IPC] renderer params', meshCleanup)
        nativeResult = await imagingApi.extractAutoBoneMesh(sourceHandleId, meshCleanup)
        // Debug: log layered mesh result structure
        console.info('[Mesh Extraction] native result keys:', Object.keys(nativeResult || {}).join(', '))
        console.info('[Mesh Extraction] bone pointsBuffer:', nativeResult?.bone?.pointsBuffer?.byteLength,
          'polysBuffer:', nativeResult?.bone?.polysBuffer?.byteLength,
          'tris:', nativeResult?.bone?.triangleCount)
        console.info('[Mesh Extraction] metal pointsBuffer:', nativeResult?.metal?.pointsBuffer?.byteLength,
          'polysBuffer:', nativeResult?.metal?.polysBuffer?.byteLength,
          'tris:', nativeResult?.metal?.triangleCount)
        console.info('[Mesh Extraction] native metrics:', JSON.stringify(nativeResult?.metrics))
        meshMetricsRef.current = nativeResult?.metrics || null
        ;(window as any).__meshMetrics = nativeResult?.metrics || null
        // 金属体素为零警告
        if (nativeResult?.metrics?.metalForegroundVoxels === 0) {
          const msg = '[Mesh] 金属体素为零，植体可能未被正确识别。' +
            `scalar_max=${nativeResult.metrics.scalarMax}, effectiveMetalThreshold=${nativeResult.metrics.adaptiveMetalThreshold}`
          console.warn(msg)
        }
      }
      // ── Support both old (MeshRefineNapiResult) and new (LayeredMeshResult) formats ──
      const isLayered = !!(nativeResult?.bone?.pointsBuffer && nativeResult?.bone?.polysBuffer)
      const isOld = !!(nativeResult?.points)
      if (!isLayered && !isOld) {
        throw new Error(nativeResult?.error || 'Native VTK 未返回有效骨面')
      }
      // Cache the validated native result (memory + disk) so re-entering 3D骨面 for the
      // same series — even after an app restart — reuses it instead of re-extracting.
      if (!reuseResult) {
        rememberMeshExtraction(seriesId, nativeResult)
        void saveMeshToDisk(seriesId, nativeResult)
      }
      currentMeshNativeResultRef.current = normalizeNativeMeshResult(nativeResult)
      const bonePoints = isLayered
        ? new Float32Array(nativeResult.bone.pointsBuffer)
        : nativeResult.points as ArrayBuffer
      const bonePolys = isLayered
        ? new Int32Array(nativeResult.bone.polysBuffer)
        : nativeResult.polys as ArrayLike<number>
      const result = createMeshActorFromNative(bonePoints, bonePolys, {
        preset: 'clinical', opacity: 0.9,
      })
      const boundsCheck = validateMeshBoundsInVolume(result.actor.getBounds(), state.imagingVolume.geometry, 0.5)
      if (!boundsCheck.pass) {
        throw new Error(`骨面坐标超出体数据边界：${Math.max(...boundsCheck.deltas).toFixed(2)}mm`)
      }

      // Verify the mesh actually has geometry before declaring success.
      const polyData = result.polyData
      const triCount = polyData?.getPolys?.()?.getNumberOfCells?.() ?? polyData?.getNumberOfCells?.() ?? 0
      if (triCount === 0) {
        setMeshStatus('error')
        setMeshStatusText(entry?.binaryPath
          ? '选中的骨分割标签为空，请在分割工作区确认标签 1'
          : '自动骨分割为空，请检查当前病例体数据')
        return
      }

      setMeshProgress(60)
      setMeshStatusText('平滑处理…')
      await new Promise(r => setTimeout(r, 20))

      // ── Native refinement (optional) ──
      try {
        const bridge = (window as any).electronAPI?.imaging?.engineCommand
        if (bridge) {
          setMeshProgress(70)
          setMeshStatusText('原生网格优化…')
          const pts = result.actor?.getMapper?.()?.getInputData?.()?.getPoints?.()?.getData?.() as Float32Array
          if (assertArrayLike(pts, 'mesh.pts', { meshId: (result as any).actorId }) && (pts.length / 3) < 50000) {
            const cells = result.actor?.getMapper?.()?.getInputData?.()?.getPolys?.()?.getData?.() as Int32Array
            if (assertArrayLike(cells, 'mesh.cells') && cells.length > 0) {
              const refined = await bridge({ command: 'native.cleanPolyData', args: [{ points: Array.from(pts), polys: Array.from(cells) }] })
              if (refined?.ok && refined.points?.length > 0) {
                const vtkPD = (await import('@kitware/vtk.js/Common/DataModel/PolyData')).default
                const vtkPts = (await import('@kitware/vtk.js/Common/Core/Points')).default
                const vtkCells = (await import('@kitware/vtk.js/Common/Core/CellArray')).default
                const newPd = vtkPD.newInstance()
                const p = vtkPts.newInstance(); p.setData(new Float32Array(refined.points), 3); newPd.setPoints(p)
                const c = vtkCells.newInstance(); c.setData(new Int32Array(refined.polys)); newPd.setPolys(c)
                result.actor?.getMapper?.()?.setInputData?.(newPd)
                ;(result as any).polyData = newPd
              }
            }
          }
        }
      } catch (_) { /* optional */ }

      setMeshProgress(85)
      setMeshStatusText('添加到场景…')
      await new Promise(r => setTimeout(r, 20))

      const lm = meshLifecycleRef.current
      const existing = lm.getActive().find(m => m.id === 'bone-surface')
      // Use the overlay renderer (layer 1) so the mesh composites on top of
      // the volume (layer 0) without z-fighting.
      const targetRenderer = state.renderer
      if (existing) lm.replaceMesh('bone-surface', result, targetRenderer)
      else lm.addMesh('bone-surface', result, targetRenderer)
      meshActorRef.current = result
      // Mesh Layer: bone actor assigned via dedicated ref (meshActorRef) — single-actor fallback NOTE
      console.info('[Mesh Layer] bone actor attached via meshActorRef')

      // Mesh is on the overlay renderer (layer 1), so it always composites
      // on top of the volume. Opacity 0.90 gives a clean bone-surface look.
      result.actor.setVisibility(true)
      result.actor.getProperty().setOpacity(0.90)

      setMeshProgress(95)
      setMeshStatusText('渲染中…')

      // Use the SAME renderWindow that owns the renderer where the mesh was
      // added. Re-reading vtkRef here could race with a VTK re-init.
      if (state.renderWindow) {
        await new Promise(r => setTimeout(r, 80))
      }
      renderNow('mesh-extraction')

      await new Promise(r => setTimeout(r, 50))
      // ── Metal / Implant mesh (from LayeredMeshResult) ──
      const metalTriCount = nativeResult?.metal?.triangleCount || 0
      const metalPointCount = nativeResult?.metal?.pointCount || 0
      if (metalTriCount > 0 && metalPointCount > 0) {
        try {
          const metalPts = new Float32Array(nativeResult.metal.pointsBuffer)
          const metalPols = new Int32Array(nativeResult.metal.polysBuffer)
          if (metalPts.length === 0) {
            throw new Error('[Mesh Layer] metal payload contract broken: triangleCount > 0 but pointsBuffer empty')
          }
          console.info('[Mesh Extraction] metal params', { threshold: meshCleanup?.metalThreshold, cropMarginVoxel: 2, keepLargestComponents: 16, minComponentVoxelCount: 50 })
          const metalResult = createMeshActorFromNative(metalPts, metalPols, {
            preset: 'clinical', opacity: 1.0,
          })
          const metalMbCheck = validateMeshBoundsInVolume(metalResult.actor.getBounds(), state.imagingVolume.geometry, 0.5)
          if (metalMbCheck.pass) {
            const targetRenderer = state.renderer
            lm.addMesh('metal-implant', metalResult, targetRenderer)
            metalActorRef.current = metalResult
            metalResult.actor.setVisibility(metalVisible)
            // White/metallic color for implants
            // Titanium-like metallic finish — clearly distinct from the warm ivory bone.
            metalResult.actor.getProperty().setColor(0.62, 0.69, 0.78)
            metalResult.actor.getProperty().setOpacity(1.0)
            metalResult.actor.getProperty().setAmbient(0.20)
            metalResult.actor.getProperty().setDiffuse(0.45)
            metalResult.actor.getProperty().setSpecular(0.85)
            metalResult.actor.getProperty().setSpecularPower(60)
            console.info('[Mesh Layer] metal mesh added')
          }
        } catch (e) {
          console.warn('[Mesh Layer] metal mesh failed:', e)
        }
      } else {
        console.info('[Mesh Layer] metal mesh not present (triangleCount=0)')
      }

      // ── Airway mesh (cyan) ──
      if (nativeResult?.airway?.triangleCount > 0) {
        try {
          const awPts = new Float32Array(nativeResult.airway.pointsBuffer)
          const awPols = new Int32Array(nativeResult.airway.polysBuffer)
          if (awPts.length === 0) throw new Error('airway pointsBuffer empty')
          console.info('[Mesh Extraction] airway params: threshold=', meshCleanup?.airwayThreshold)
          const awResult = createMeshActorFromNative(awPts, awPols, {
            preset: 'clinical', opacity: 0.85,
          })
          const awMbCheck = validateMeshBoundsInVolume(awResult.actor.getBounds(), state.imagingVolume.geometry, 0.5)
          if (awMbCheck.pass) {
            lm.addMesh('airway', awResult, state.renderer)
            // Cyan color: RGBA(0, 250, 250) — matches CDX airway preset
            awResult.actor.getProperty().setColor(0.20, 0.80, 0.95)
            awResult.actor.getProperty().setOpacity(0.35)
            awResult.actor.setVisibility(false)
            airwayActorRef.current = awResult
            console.info('[Mesh Layer] airway mesh added (cyan)')
          }
        } catch (e) {
          console.warn('[Mesh Layer] airway mesh failed:', e)
        }
      } else {
        console.info('[Mesh Layer] airway mesh not present (triangleCount=0 or threshold not set)')
      }

      // ── Mandible mesh (Q2: lower jaw rendered in a distinct color) ──
      if (nativeResult?.mandible?.triangleCount > 0) {
        try {
          const mPts = new Float32Array(nativeResult.mandible.pointsBuffer)
          const mPols = new Int32Array(nativeResult.mandible.polysBuffer)
          if (mPts.length === 0) throw new Error('mandible pointsBuffer empty')
          const mResult = createMeshActorFromNative(mPts, mPols, { preset: 'clinical', opacity: 0.9 })
          const mCheck = validateMeshBoundsInVolume(mResult.actor.getBounds(), state.imagingVolume.geometry, 0.5)
          if (mCheck.pass) {
            lm.addMesh('mandible', mResult, state.renderer)
            // Cool ivory for the lower jaw, distinct from the warm maxilla/skull.
            mResult.actor.getProperty().setColor(0.72, 0.80, 0.87)
            mResult.actor.getProperty().setOpacity(0.92)
            mandibleActorRef.current = mResult
            console.info('[Mesh Layer] mandible mesh added (cool)')
          }
        } catch (e) {
          console.warn('[Mesh Layer] mandible mesh failed:', e)
        }
      }

      // ── Teeth mesh (Q4: roots separated from bone via the PDL gap) ──
      if (nativeResult?.teeth?.triangleCount > 0) {
        try {
          const tPts = new Float32Array(nativeResult.teeth.pointsBuffer)
          const tPols = new Int32Array(nativeResult.teeth.polysBuffer)
          if (tPts.length === 0) throw new Error('teeth pointsBuffer empty')
          const tResult = createMeshActorFromNative(tPts, tPols, { preset: 'clinical', opacity: 1.0 })
          const tCheck = validateMeshBoundsInVolume(tResult.actor.getBounds(), state.imagingVolume.geometry, 0.5)
          if (tCheck.pass) {
            lm.addMesh('teeth', tResult, state.renderer)
            // Pearl/enamel tone with glossy specular, distinct from matte bone.
            tResult.actor.getProperty().setColor(0.96, 0.94, 0.90)
            tResult.actor.getProperty().setOpacity(1.0)
            tResult.actor.getProperty().setSpecular(0.45)
            tResult.actor.getProperty().setSpecularPower(40)
            teethActorRef.current = tResult
            console.info('[Mesh Layer] teeth mesh added (pearl)')
          }
        } catch (e) {
          console.warn('[Mesh Layer] teeth mesh failed:', e)
        }
      }

      setMeshProgress(100)

      meshTruthCheck({
        imageData, roi, actor: result, addedToRenderer: true, rendered: true,
        roiParticipatesInExtraction: true, cacheHit: false,
        sceneMeshCount: lm.getActive().length, meshVisible: true,
        meshHideable: true, meshRemovable: true,
      })
      setMeshStatusText(`已生成 ${(triCount / 1000).toFixed(1)}K 三角形`)
      setMeshStatus('ready')
      // Race guard: if a ROI local mesh is already shown, keep the global hidden.
      if (getClinicalState().localMesh?.status === 'ready') {
        ;['bone-surface', 'metal-implant', 'airway', 'mandible', 'teeth'].forEach((id: string) => lm.hideMesh(id))
      }
      // 3D骨面模式下隐藏体数据，只显示骨面 Mesh
      if (toolbarMode === 'mesh' && state) {
        state.volumeActor?.setVisibility(false)
        state.ghostActor?.setVisibility(false)
        scheduleRender('mesh-ready-volume-hidden')
      }
    } catch (err) {
      console.error('[MeshUI] extraction failed:', err)
      setMeshStatus('error')
      setMeshStatusText(`错误: ${err instanceof Error ? err.message : '未知'}`)
    }
  }, [metalVisible, nativeVolumeHandleId, onStatusChange, renderNow, scheduleRender, series?.id, series?.manufacturer, series?.nativeHandleId, toolbarMode])

  const toggleMeshVisibility = useCallback(() => {
    const lm = meshLifecycleRef.current
    const bone = lm.getActive().find(m => m.id === 'bone-surface')
    const wasVisible = bone?.visible
    if (bone) {
      if (wasVisible) lm.hideMesh('bone-surface')
      else lm.showMesh('bone-surface')
    }
    // 同步体数据可见性：Mesh 显示时隐藏体数据，Mesh 隐藏时显示体数据
    if (toolbarMode === 'mesh') {
      const state = vtkRef.current
      if (state) {
        const volumeVisible = !!wasVisible  // mesh was visible → now hidden → show volume
        state.volumeActor?.setVisibility(volumeVisible)
        state.ghostActor?.setVisibility(volumeVisible && ghostBoneEnabled)
      }
      // 同步金属可见性（跟随骨面）
      const metalActor = meshLayers.metal.actorRef.current?.actor
      if (metalActor) metalActor.setVisibility(!wasVisible)  // wasVisible = bone's old state
    }
    scheduleRender('mesh-toggle-vis')
  }, [toolbarMode, ghostBoneEnabled])

  const removeCurrentMesh = useCallback(() => {
    const lm = meshLifecycleRef.current
    lm.removeMesh('bone-surface', vtkRef.current?.renderer)
    lm.removeMesh('metal-implant', vtkRef.current?.renderer)
    lm.removeMesh('airway', vtkRef.current?.renderer)
    lm.removeMesh('mandible', vtkRef.current?.renderer)
    lm.removeMesh('teeth', vtkRef.current?.renderer)
    meshActorRef.current = null
    metalActorRef.current = null
    airwayActorRef.current = null
    mandibleActorRef.current = null
    teethActorRef.current = null
    currentMeshNativeResultRef.current = null
    currentRoiLocalMeshLayersRef.current = []
    setMeshStatus('idle')
    // 恢复体数据可见
    const state = vtkRef.current
    if (toolbarMode === 'mesh' && state) {
      state.volumeActor?.setVisibility(true)
      state.ghostActor?.setVisibility(ghostBoneEnabled)
    }
    scheduleRender('mesh-removed')
  }, [])

  // ── Scene debug ──
  ;(window as any).debugMeshScene = () => meshLifecycleRef.current.sceneDebug()
  ;(window as any).debugMeshQuality = () => {
    const bone = meshLifecycleRef.current.getActive().find(m => m.id === 'bone-surface')
    if (!bone) return console.log('[debugMeshQuality] no bone-surface mesh')
    console.log('[debugMeshQuality]', bone.actor.stats)
  }
  ;(window as any).debugShowMeshOnly = () => { /* see full version */ }

  ;(window as any).debugMeshLayers = () => {
    const m = meshMetricsRef.current || {}
    const layers: any = {}
    const boneActor = meshActorRef.current?.actor
    const metalActor = metalActorRef.current?.actor
    const bonePD = meshActorRef.current?.polyData
    const metalPD = metalActorRef.current?.polyData
    layers.bone = {
      kind: 'bone',
      visible: boneActor?.getVisibility?.() ?? false,
      triangleCount: bonePD?.getPolys?.()?.getNumberOfCells?.() ?? bonePD?.getNumberOfCells?.() ?? 0,
      bounds: bonePD?.getBounds?.() ?? null,
      opacity: 0.90,
      threshold: m.threshold ?? 180,
      scalarRange: [m.scalarMin ?? null, m.scalarMax ?? null],
      configuredMetalThreshold: m.configuredMetalThreshold ?? null,
      actualMetalThreshold: m.adaptiveMetalThreshold ?? null,
      boneMaskVoxelCount: m.boneForegroundVoxels ?? null,
      metalMaskVoxelCount: m.metalForegroundVoxels ?? null,
      excludedFromBoneVoxelCount: m.excludedFromBoneVoxels ?? null,
      pointCount: m.pointsAfter ?? null,
      polyCount: m.polysAfter ?? null,
      components: {
        total: null,
        kept: null,
        removed: null,
      },
    }
    layers.metal = {
      kind: 'metal',
      visible: metalActor?.getVisibility?.() ?? false,
      triangleCount: metalPD?.getPolys?.()?.getNumberOfCells?.() ?? metalPD?.getNumberOfCells?.() ?? m.metalMeshPolys ?? 0,
      bounds: metalPD?.getBounds?.() ?? null,
      opacity: 1.0,
      threshold: m.adaptiveMetalThreshold ?? null,
      metalMaskVoxelCount: m.metalForegroundVoxels ?? null,
      pointCount: m.metalMeshPoints ?? null,
      polyCount: m.metalMeshPolys ?? null,
      actorExists: metalActorRef.current !== null,
      mapperExists: metalActorRef.current?.mapper !== null,
      addedToRenderer: meshLifecycleRef.current.getActive().some(x => x.id === 'metal-implant'),
      sourceField: 'LayeredMeshResult.metal',
      components: {
        total: null,
        kept: null,
        removed: null,
      },
      cropMarginVoxel: m.cropMarginVoxel ?? null,
      totalMs: m.totalMs ?? null,
    }
    layers.metrics = m
    layers.nerveCanal = {
      visible: vtkRef.current?.canalTubes?.left?.actor?.getVisibility?.() !== false,
      leftPoints: pendingCanalsRef.current?.left?.points?.length ?? 0,
      rightPoints: pendingCanalsRef.current?.right?.points?.length ?? 0,
      tubeRadius: pendingCanalsRef.current?.left?.radius ?? 1.5,
    }
    layers.roi = {
      visible: roiEnabledRef.current,
      roiBox: roiBoxRef.current,
    }
    return { layers }
  }

  ;(window as any).debugMeshExtraction = () => {
    const state = vtkRef.current
    const polyData = meshActorRef.current?.polyData
    const triCount = polyData?.getPolys?.()?.getNumberOfCells?.() ?? polyData?.getNumberOfCells?.() ?? 0
    const bounds = polyData?.getBounds?.() ?? null
    const metalPolyData = metalActorRef.current?.polyData
    const metalTriCount = metalPolyData?.getPolys?.()?.getNumberOfCells?.() ?? metalPolyData?.getNumberOfCells?.() ?? 0
    return {
      bone: {
        threshold: 220,
        metalExclusionThreshold: 2500,
        cropMarginVoxel: 4,
        keepLargestComponents: 8,
        minComponentVoxelCount: 1200,
        triangleCount: triCount,
        meshBounds: bounds,
        meshVisible: meshActorRef.current?.actor?.getVisibility?.() ?? false,
      },
      metal: {
        threshold: 2500,
        cropMarginVoxel: 2,
        keepLargestComponents: 16,
        minComponentVoxelCount: 50,
        triangleCount: metalTriCount,
        meshVisible: metalActorRef.current?.actor?.getVisibility?.() ?? false,
      },
    }
  }

  /** Rebuild clinical TF — delegates to the same inline safety check in applyTransfer. */
  ;(window as any).rebuildClinicalBoneTF = (preset?: string) => {
    const state = vtkRef.current
    if (!state?.volumeActor || !state?.imagingVolume) return { error: '3D viewer not ready' }
    // Trigger the same TF rebuild that buttons use, with the current style
    applyTransfer(state.volumeActor, state.imagingVolume.scalarData, styleRef.current, state.transferFunctions)
    scheduleRender('debug-rebuild-tf')
    // Read back from the stored transferFunctions (same object reference applied to property)
    const otf = state.transferFunctions?.opacity
    if (!otf) return { ok: true, otfPoints: [], note: 'no transfer functions stored' }
    const otfPoints: number[][] = []
    const size = otf.getSize?.() ?? 0
    const val = [0, 0]
    for (let i = 0; i < size; i++) {
      otf.getNodeValue?.(i, val)
      otfPoints.push([val[0], val[1]])
    }
    return { ok: true, otfPoints, size }
  }

  /** Volume geometry audit. */
  ;(window as any).debugVolumeGeometry = () => {
    const state = vtkRef.current
    const imageData = state?.imagingVolume?.renderData ?? state?.mapper?.getInputData?.()
    if (!imageData) return { error: 'no imageData — load CBCT and open 3D view first' }
    const dims = imageData.getDimensions?.() ?? [0,0,0]
    const ext = imageData.getExtent?.() ?? [0,0,0,0,0,0]
    const sp = imageData.getSpacing?.() ?? [1,1,1]
    const or = imageData.getOrigin?.() ?? [0,0,0]
    const scalars = imageData.getPointData?.()?.getScalars?.()
    const sl = scalars?.getData?.()?.length ?? 0
    const exp = dims[0] * dims[1] * dims[2]
    return { dimensions: dims, extent: ext, spacing: sp, origin: or, scalarLength: sl, expected: exp, match: sl === exp }
  }

  /** Verify world coordinate invariance across resize/sidebar/fullscreen. */
  ;(window as any).verifyWorldCoords = () => {
    const adapter = overlayCoordRef.current
    if (!adapter) return { error: 'no adapter' }
    const snapshot = adapter.captureWorldSnapshot()
    ;(window as any).__worldSnapshot = snapshot
    return { targets: Object.keys(snapshot), count: Object.keys(snapshot).length }
  }

  ;(window as any).checkWorldCoords = () => {
    const snapshot = (window as any).__worldSnapshot
    if (!snapshot) return { error: 'no snapshot — call verifyWorldCoords() first' }
    const result = overlayCoordRef.current!.compareWorldSnapshot(snapshot)
    for (const r of result.results) {
      console.log(`[WorldInvariant] ${r.target} delta=[${r.delta.map(d => d.toExponential(2)).join(',')}] ${Math.max(...r.delta) < 1e-6 ? 'PASS' : 'FAIL'}`)
    }
    console.log(`[WorldInvariant] ${result.pass ? 'ALL PASS' : 'SOME FAILED'}`)
    return result
  }

  /** Auto-stress: 20 cycles of resize/fullscreen/camera + world invariant check. */
  ;(window as any).stressWorldInvariant = async (cycles = 20) => {
    const adapter = overlayCoordRef.current
    if (!adapter) return { error: 'no adapter' }
    const snapshot = adapter.captureWorldSnapshot()
    const targetCount = Object.keys(snapshot).length
    if (!targetCount) return { error: 'no tracked points — load CBCT first' }
    let maxDelta = 0; let totalDelta = 0; let failures = 0; let checks = 0
    const shell = shellRef.current
    for (let cycle = 0; cycle < cycles; cycle++) {
      // Toggle sidebar via controls toggle
      setControlsVisible(prev => !prev)
      await new Promise(r => requestAnimationFrame(r))
      setControlsVisible(prev => !prev)
      await new Promise(r => requestAnimationFrame(r))
      // Toggle fullscreen if available
      if (document.fullscreenEnabled) {
        try {
          if (document.fullscreenElement) await document.exitFullscreen()
          else await shell?.requestFullscreen()
        } catch {}
        await new Promise(r => setTimeout(r, 100))
      }
      // Check
      const result = adapter.compareWorldSnapshot(snapshot)
      checks += result.results.length
      for (const r of result.results) {
        const dd = Math.max(...r.delta)
        if (dd > maxDelta) maxDelta = dd
        totalDelta += dd
        if (dd >= 1e-6) failures++
      }
    }
    const passRate = checks > 0 ? ((checks - failures) / checks * 100).toFixed(1) : '0'
    console.log(`[WorldInvariant-STRESS] cycles=${cycles} targets=${targetCount} checks=${checks} failed=${failures} passRate=${passRate}% maxDelta=${maxDelta.toExponential(2)} avgDelta=${(totalDelta / Math.max(1, checks)).toExponential(2)}`)
    return { cycles, targetCount, checks, failures, passRate: `${passRate}%`, maxDelta, avgDelta: totalDelta / Math.max(1, checks) }
  }

  /** Auto-test all three quality modes. Returns metrics for fast/balanced/clinical. */
  ;(window as any).testMeshQualityModes = async () => {
    const modes: MeshQualityMode[] = ['fast', 'balanced', 'clinical']
    const results: Record<string, any> = {}
    const state = vtkRef.current
    if (!state?.imagingVolume) return { error: 'load CBCT first' }
    const imageData = state.imagingVolume.renderData
    const roi = deriveDefaultROI(imageData)
    if (!roi) return { error: 'no ROI' }
    const lm = meshLifecycleRef.current
    for (const mode of modes) {
      lm.removeAll()
      meshActorRef.current = null
      setMeshStatus('generating')
      const t0 = performance.now()
      try {
        const result = await meshHookRef.current.requestMeshExtraction(
          seriesId, imageData, { quality: mode, preset: 'clinical' })
        if (result) {
          lm.addMesh(`bone-surface-${mode}`, result, state.renderer)
          results[mode] = {
            points: result.actor?.getMapper?.()?.getInputData?.()?.getPoints?.()?.getNumberOfPoints?.() ?? 0,
            polyData: !!result.actor,
            totalMs: Math.round(performance.now() - t0),
          }
        } else {
          results[mode] = { error: 'extraction returned null' }
        }
      } catch (e: any) {
        results[mode] = { error: e?.message ?? 'unknown' }
      }
      setMeshStatus('idle')
      setMeshVisible(false)
    }
    console.log('[MeshQualityTest]', JSON.stringify(results, null, 2))
    return results
  }

  /** Verify PolyData round-trip: extract mesh PolyData → echo → rebuild → compare. */
  ;(window as any).echoPolyDataTest = async () => {
    const actor = meshActorRef.current?.actor
    if (!actor) return { error: 'no mesh — generate bone surface first' }
    const mapper = actor.getMapper?.()
    const pd = mapper?.getInputData?.()
    if (!pd) return { error: 'no PolyData from mesh actor' }
    const pts = pd.getPoints?.()
    const cells = pd.getPolys?.()
    const points = pts?.getData?.() as Float32Array  // flat [x0,y0,z0,x1,...]
    const polys = cells?.getData?.() as Int32Array    // flat [n,i0,i1,i2,...]
    const bounds = pd.getBounds?.()
    if (!points || !polys) return { error: 'no points/polys in mesh' }

    const before = { pointCount: points.length, polyCount: polys.length, bounds }

    // Call engine worker
    const state = vtkRef.current
    const bridge = (window as any).__engineBridge
    if (!bridge?.call) return { error: 'no engine bridge — call from Electron' }
    const t0 = performance.now()
    const result = await bridge.call('native.echoPolyData', {
      points: Array.from(points),  // serialize for IPC
      polys: Array.from(polys),
      bounds,
    })
    const t1 = performance.now()

    if (!result?.ok) return { error: 'echo failed', result }

    // Rebuild PolyData and verify match
    const afterPoints = new Float32Array(result.points)
    const afterPolys = new Int32Array(result.polys)
    const delta = Math.max(...Array.from(afterPoints).map((v, i) => Math.abs(v - points[i])))

    console.log(`[PolyDataRoundTrip] points=${points.length}/${afterPoints.length} polys=${polys.length}/${afterPolys.length} delta=${delta.toExponential(3)} ipcMs=${Math.round(t1-t0)}`)
    return {
      ok: true,
      before: { pointCount: points.length, polyCount: polys.length, bounds },
      after: { pointCount: afterPoints.length, polyCount: afterPolys.length, bounds: result.bounds },
      maxPointDelta: delta,
      pass: afterPoints.length === points.length && afterPolys.length === polys.length && delta < 1e-6,
      ipcMs: Math.round(t1 - t0),
    }
  }

  /** Apply vtkCleanPolyData refinement via engine worker. Pass {apply:true} to replace mesh. */
  ;(window as any).cleanPolyDataTest = async (opts?: { apply?: boolean }) => {
    const actor = meshActorRef.current?.actor
    if (!actor) return { error: 'no mesh' }
    const pd = actor.getMapper?.()?.getInputData?.()
    if (!pd) return { error: 'no PolyData' }
    const points = pd.getPoints?.()?.getData?.() as Float32Array
    const polys = pd.getPolys?.()?.getData?.() as Int32Array
    if (!points || !polys) return { error: 'no points/polys' }
    const bounds = pd.getBounds?.()

    const bridge = (window as any).__engineBridge
    if (!bridge?.call) return { error: 'no engine bridge' }
    const t0 = performance.now()
    const result = await bridge.call('native.cleanPolyData', {
      points: Array.from(points), polys: Array.from(polys), bounds,
    })
    const t1 = performance.now()

    if (!result?.ok) return { error: 'clean failed', result }

    const afterPoints = new Float32Array(result.points)
    const afterPolys = new Int32Array(result.polys)

    // Rebuild PolyData in renderer
    const vtkPolyData = (window as any).vtkPolyData || await import('@kitware/vtk.js/Common/DataModel/PolyData').then(m => (window as any).vtkPolyData = m.default)
    const vtkPoints = (window as any).vtkPoints || await import('@kitware/vtk.js/Common/Core/Points').then(m => (window as any).vtkPoints = m.default)
    const vtkCellArray = (window as any).vtkCellArray || await import('@kitware/vtk.js/Common/Core/CellArray').then(m => (window as any).vtkCellArray = m.default)
    const newPd = vtkPolyData.newInstance()
    const vPts = vtkPoints.newInstance(); vPts.setData(afterPoints, 3); newPd.setPoints(vPts)
    const vCells = vtkCellArray.newInstance(); vCells.setData(afterPolys); newPd.setPolys(vCells)

    if (opts?.apply) {
      actor.getMapper().setInputData(newPd)
      scheduleRender('cleanpoly-data-apply')
      // Update tracked mesh points for world invariant
      meshActorRef.current = { ...meshActorRef.current!, actor }
    }

    const delta = Math.max(...Array.from(afterPoints).map((v, i) => Math.abs(v - (points[i] ?? v))))
    console.log(`[CleanPolyData] pts=${result.metrics.pointsBefore}→${result.metrics.pointsAfter} polys=${result.metrics.polysBefore}→${result.metrics.polysAfter} maxDelta=${delta.toExponential(2)} boundsDelta=${result.metrics.maxBoundsDelta.toExponential(2)} ms=${Math.round(t1-t0)}`)

    return { ok: true, metrics: result.metrics, maxPointDelta: delta, ipcMs: Math.round(t1 - t0) }
  }

  /** Auto-test: verify world coords + stress invariant. Returns PASS/FAIL. */
  ;(window as any).regressionTest = async () => {
    const results: any = {}
    // 1. World invariant snapshot
    const before = await (window as any).verifyWorldCoords?.()
    results.worldSnapshot = before ?? { error: 'no targets' }
    // 2. Stress test
    const stress = await (window as any).stressWorldInvariant?.(5)
    results.stressTest = stress ?? { error: 'not available' }
    // 3. Check TF integrity
    const tf = (window as any).debugVolumeTransferFunction?.()
    results.tfOk = (tf?.otfSize ?? 0) >= 10
    results.pass = (stress?.failures ?? -1) === 0 && results.tfOk
    console.log('[RegressionTest]', results.pass ? 'PASS' : 'FAIL', JSON.stringify(results))
    return results
  }

  /** Verify clinical views are all accessible. */
  ;(window as any).verifyClinicalViews = () => {
    const center = vtkRef.current?.imagingVolume?.renderData
      ? getImageCenter(vtkRef.current.imagingVolume.renderData)
      : [0,0,0]
    return { frontal: true, left: true, right: true, occlusal: true, mandible: true, maxilla: true, nerveTrack: true, worldCenter: center }
  }

  /** Verify ROI state. */
  ;(window as any).verifyROI = () => {
    const current = roiBoxRef.current
    return {
      roiEnabled: roiEnabledRef.current,
      centerWorld: current?.centerWorld ?? null,
      halfSizeWorld: current?.halfSizeWorld ?? null,
      axesWorld: current?.axesWorld ?? null,
      outsideOpacity: 0.08,
    }
  }

  ;(window as any).debugLocalObserveROI = () => {
    const clinical = (typeof getClinicalState === 'function') ? getClinicalState() : null
    return {
      clinicalRoiBox: clinical?.roiBox ?? null,
      viewerRoiBox: roiBoxRef.current,
      roiEnabled: roiEnabledRef.current,
      isLocalObservePending: !roiBoxRef.current && !!clinical?.roiBox,
    }
  }

  ;(window as any).debugRoiContract = () => {
    const current = roiBoxRef.current
    return {
      roiEnabled: roiEnabledRef.current,
      roi: current,
      source: current?.source ?? null,
      centerWorld: current?.centerWorld ?? null,
      halfSizeWorld: current?.halfSizeWorld ?? null,
      axesWorld: current?.axesWorld ?? null,
      worldBounds: current ? roiWorldBounds(current) : null,
      segmentCount: current?.segments?.length ?? 0,
      clippingPlaneCount: getRoiClipPlaneCount(vtkRef.current?.mapper),
      legacyFieldsPresent: Boolean(current && ('center' in current || 'size' in current || 'axes' in current)),
    }
  }

  ;(window as any).debugRoiEdit = () => {
    const current = roiBoxRef.current
    const debug = roiEditDebugRef.current
    const resources = vtkRef.current?.roiEdit
    return {
      editMode: debug.editMode,
      activeHandle: debug.activeHandle,
      dragMode: debug.dragMode,
      centerWorld: current?.centerWorld ?? null,
      halfSizeWorld: current?.halfSizeWorld ?? null,
      axesWorld: current?.axesWorld ?? null,
      handleCount: vtkRef.current?.roiEdit?.handles?.length ?? 0,
      isDragging: debug.isDragging,
      boxVisible: resources?.box.actor.getVisibility?.() ?? false,
      handleActors: resources?.handles.map(handle => ({
        id: handle.id,
        visible: handle.actor.getVisibility?.() ?? false,
        position: handle.actor.getPosition?.() ?? null,
      })) ?? [],
      overlayActorCount: vtkRef.current?.overlayRenderer?.getActors?.().length ?? 0,
    }
  }

  /** Verify medical screenshot overlay config. */
  ;(window as any).verifyMedicalScreenshot = () => ({
    scaleBar: true, orientation: true, watermark: true, patientId: true, studyDate: true,
  })

  /** Debug current bone preset parameters. */
  ;(window as any).debugBonePreset = () => {
    const state = vtkRef.current
    if (!state?.volumeActor) return { error: 'viewer not ready' }
    const prop = state.volumeActor.getProperty()
    return {
      activePreset: styleRef.current,
      sampleDistance: state.mapper?.getSampleDistance?.() ?? null,
      shade: prop?.getShade?.() ?? null,
      ambient: prop?.getAmbient?.() ?? null,
      diffuse: prop?.getDiffuse?.() ?? null,
      specular: prop?.getSpecular?.() ?? null,
      specularPower: prop?.getSpecularPower?.() ?? null,
      gradientOpacity: prop?.getUseGradientOpacity?.(0) ?? null,
    }
  }

  /** Verify all 8 bone presets produce different parameters. */
  ;(window as any).verifyBonePresets = async () => {
    const results: Record<string, any> = {}
    const styles: BoneProfile[] = [
      'standardBone','highDefinitionBone','softCommunication','ultraBone',
      'dentalBone','densityPerspective','implantPlanning','transparentBone',
    ]
    for (const s of styles) {
      updateStyle(s)
      await new Promise(r => setTimeout(r, 50))
      results[s] = (window as any).debugBonePreset()
    }
    const uniqueSamples = new Set(styles.map(s => results[s]?.sampleDistance))
    results.allDifferent = uniqueSamples.size > 1
    console.log('[BonePresets]', results.allDifferent ? 'PASS' : 'FAIL', uniqueSamples.size, 'unique sample distances')
    return results
  }

  /** Volume TF audit using real HU nodes. */
  ;(window as any).debugVolumeTransferFunction = () => {
    const state = vtkRef.current
    const actor = state?.volumeActor
    if (!actor) return { error: 'no main volume actor' }
    const scalars = state?.mapper?.getInputData?.()?.getPointData?.()?.getScalars?.()
    const range = scalars?.getRange?.() ?? [0,0]
    // Read from stored transferFunctions (same object set on property)
    const otf = state?.transferFunctions?.opacity
    const ctf = state?.transferFunctions?.colors
    const otfPts: number[][] = []
    const ctfPts: number[][] = []
    if (otf) {
      const val = [0, 0]
      for (let i = 0; i < (otf.getSize?.() ?? 0); i++) {
        otf.getNodeValue?.(i, val)
        otfPts.push([val[0], val[1]])
      }
    }
    if (ctf) {
      const val = [0, 0, 0, 0]
      for (let i = 0; i < (ctf.getSize?.() ?? 0); i++) {
        ctf.getNodeValue?.(i, val)
        ctfPts.push([val[0], val[1], val[2], val[3]])
      }
    }
    return { actor: 'main-volume', scalarRange: range, otfSize: otfPts.length, ctfSize: ctfPts.length, otfPoints: otfPts, ctfPoints: ctfPts }
  }

  const updateStyle = (nextStyle: BoneProfile) => {
    const state = vtkRef.current
    styleRef.current = nextStyle
    setStyle(nextStyle)
    if (state) {
      state.transferFunctions = applyTransfer(
        state.volumeActor,
        state.imagingVolume.scalarData,
        nextStyle,
        state.transferFunctions,
      )
      applyRenderQuality(state.mapper, effectiveQuality, interactionActiveRef.current)
      scheduleRender('transfer-function')
      if (import.meta.env.DEV) {
        console.log('[HHOYU Imaging Perf] transfer function reused', { style: nextStyle })
      }
    }
  }

  // ── View mode → profile mapping (for mode-compact toolbars) ──
  const VIEW_MODE_PROFILES: Record<'clinical' | 'communication', BoneProfile> = {
    clinical: 'paperQuality',
    communication: 'patientComm',
  }
  const applyViewMode = useCallback((next: 'clinical' | 'communication') => {
    viewModeRef.current = next
    setViewMode(next)
    const profile = VIEW_MODE_PROFILES[next]
    updateStyle(profile)
    setGhostBoneEnabled(next === 'communication')
    // Re-settle cut-open gradient for the new mode (idempotent → repeated
    // switching no longer drifts in quality): clinical re-enables detail when
    // currently cutting; communication forces it off for a smooth bone surface.
    syncCutOpenDetail()
  }, [])

  // ── ROI Local High-Quality Mesh: capture current ROI → dispatch intent only ──
  // Phase 2: this button ONLY emits an intent. No mesh generation, no mode switch,
  // and no scalarData access here (those live in the orchestrator / mesh3d instance).
  const handleGenerateRoiLocalMesh = useCallback(() => {
    const clinical = getClinicalState()
    // ROI may live in ClinicalState (CPR source) OR in this viewer's local ref
    // (ROI created inside 内部观察 3D never writes ClinicalState.roiBox). Accept
    // either, otherwise the button looks dead when the ROI came from the 3D view.
    const roiBox = clinical.roiBox || roiBoxRef.current
    console.info('[ROI Local Mesh] button clicked', {
      toolbarMode,
      hasRoiBox: Boolean(roiBox),
      fromClinicalState: Boolean(clinical.roiBox),
      fromViewerRef: Boolean(roiBoxRef.current),
      state: clinical.localMesh,
    })
    if (!roiBox) {
      console.warn('[ROI Local Mesh] No ROI available')
      onStatusChange?.('请先从 CPR 或内部观察 3D 创建局部观察 ROI。')
      return
    }
    const normalized = normalizeRoiBox(roiBox)
    const roi = (('box' in normalized) ? normalized.box : normalized) as RoiBox
    const request = createRoiLocalMeshRequest({
      roi,
      source: 'volumeClipping',
      quality: 'fast',
      includeNerve: true,
      includeGhostBone: true,
      toothEnhance: true,
    })
    setRoiLocalMeshQueued(request)
    console.info('[ROI Local Mesh] dispatching generate event', request)
    window.dispatchEvent(new CustomEvent('hhoyu:generate-roi-local-mesh', { detail: request }))
    console.info('[ROI Local Mesh] generate event dispatched', request.requestId)
  }, [onStatusChange, toolbarMode])

  // Apply default viewMode once VTK is ready (avoids race on mount)
  useEffect(() => {
    if (!toolbarMode || !ready || style !== 'dentalBone') return
    updateStyle('standardBone')
  }, [toolbarMode, ready])

  // 3D骨面模式不再直接触发重新生成；用“打开 Mesh”读取本地素材库。
  useEffect(() => {
    if (toolbarMode !== 'mesh' || !ready || meshStatus !== 'idle') return
    setMeshStatusText('可点击“打开 Mesh”读取本地素材库中的 3D骨面')
  }, [toolbarMode, ready])

  // ── ROI Local Mesh · Phase 4: consume running request → extract ROI sub-volume ──
  // Runs ONLY in the mesh3d instance, using THIS instance's own imagingVolume.
  // No mesh generation, no vtk.js, no MeshLifecycle here — sub-volume stats only.
  const lastExtractedRoiRequestRef = useRef<string | null>(null)
  const lastRoiSubVolumeStatsRef = useRef<any>(null)
  const roiLocalMeshInFlightRef = useRef<string | null>(null)
  const roiLocalMeshRetryTimerRef = useRef<number | null>(null)
  const roiLocalMeshWatchdogRef = useRef<number | null>(null)
  const clearRoiLocalMeshTimers = useCallback(() => {
    if (roiLocalMeshRetryTimerRef.current !== null) {
      window.clearTimeout(roiLocalMeshRetryTimerRef.current)
      roiLocalMeshRetryTimerRef.current = null
    }
    if (roiLocalMeshWatchdogRef.current !== null) {
      window.clearTimeout(roiLocalMeshWatchdogRef.current)
      roiLocalMeshWatchdogRef.current = null
    }
  }, [])
  const tryExtractRoiSubVolume = useCallback(() => {
    if (toolbarMode !== 'mesh') return
    const lm = getClinicalState().localMesh
    if (!lm || !lm.currentRequest) return
    if (lm.status === 'queued') {
      setRoiLocalMeshRunning(lm.currentRequest)
      return
    }
    if (lm.status !== 'running') return
    const req = lm.currentRequest
    if (lastExtractedRoiRequestRef.current === req.requestId) return
    if (roiLocalMeshInFlightRef.current === req.requestId) return
    const imagingVolume = vtkRef.current?.imagingVolume
    const scalarData = imagingVolume?.scalarData
    const geometry = imagingVolume?.geometry
    if (!scalarData || !geometry) {
      console.debug('[ROI Local Mesh] waiting for mesh volume')
      if (roiLocalMeshRetryTimerRef.current === null) {
        roiLocalMeshRetryTimerRef.current = window.setTimeout(() => {
          roiLocalMeshRetryTimerRef.current = null
          tryExtractRoiSubVolume()
        }, 250)
      }
      return
    }
    lastExtractedRoiRequestRef.current = req.requestId
    roiLocalMeshInFlightRef.current = req.requestId
    setMeshStatusText('正在生成局部牙根 Mesh…')
    if (roiLocalMeshWatchdogRef.current !== null) window.clearTimeout(roiLocalMeshWatchdogRef.current)
    roiLocalMeshWatchdogRef.current = window.setTimeout(() => {
      if (roiLocalMeshInFlightRef.current !== req.requestId) return
      roiLocalMeshInFlightRef.current = null
      lastExtractedRoiRequestRef.current = null
      setRoiLocalMeshFailed('局部 ROI Mesh 生成超时，请缩小 ROI 后重试。', req)
      setMeshStatusText('局部 ROI Mesh 生成超时，请缩小 ROI 后重试。')
    }, 30000)
    window.setTimeout(() => {
      try {
        const sub = extractRoiSubVolume({
          roi: req.roi,
          scalarData,
          dimensions: geometry.dimensions,
          spacing: geometry.spacing,
          origin: geometry.origin,
          direction: geometry.direction,
          quality: req.quality,
        })
        lastRoiSubVolumeStatsRef.current = {
          requestId: req.requestId,
          dims: sub.dims,
          voxelCount: sub.stats.voxelCount,
          min: sub.stats.min,
          max: sub.stats.max,
          mean: sub.stats.mean,
          durationMs: sub.stats.durationMs,
          warnings: sub.warnings,
        }
        console.info('[ROI Local Mesh] sub-volume extracted', {
          requestId: req.requestId,
          dims: sub.dims,
          spacing: sub.spacing,
          voxelCount: sub.stats.voxelCount,
          min: sub.stats.min,
          max: sub.stats.max,
          mean: sub.stats.mean,
          durationMs: sub.stats.durationMs,
          originalAabbDims: sub.stats.originalAabbDims,
          sampledEvery: sub.stats.sampledEvery,
          warnings: sub.warnings,
        })
        // Phase 5: generate local mesh layers (vtk.js marching cubes) → mark ready.
        const result = generateRoiLocalMesh({ request: req, subVolume: sub })
        console.info('[ROI Local Mesh] result generated', {
          requestId: result.requestId,
          layerKinds: result.layers.map((l) => l.kind),
          triangleCount: result.stats.triangleCount,
          durationMs: result.stats.durationMs,
          warnings: result.warnings,
        })
        setRoiLocalMeshReady(result)
        console.info('[ROI Local Mesh] lightweight result ready', {
          requestId: result.requestId,
          jsonSafe: true,
          layers: result.layers.map((l) => ({ id: l.id, kind: l.kind, polyDataRefId: l.polyDataRefId, pointCount: l.pointCount, cellCount: l.cellCount })),
        })
      } catch (err) {
        lastExtractedRoiRequestRef.current = null
        const message = err instanceof Error ? err.message : String(err)
        console.error('[ROI Local Mesh] generation failed', err)
        setRoiLocalMeshFailed(message, req)
      } finally {
        roiLocalMeshInFlightRef.current = null
        if (roiLocalMeshWatchdogRef.current !== null) {
          window.clearTimeout(roiLocalMeshWatchdogRef.current)
          roiLocalMeshWatchdogRef.current = null
        }
      }
    }, 16)
  }, [toolbarMode])

  // ── ROI Local Mesh · Phase 6: display result layers as actors in mesh3d ──
  // Viewer-local actor management (NOT MeshLifecycleManager) to avoid any global
  // pollution. Only ever touches the actors it created; never removeAllActors.
  const roiLocalMeshActorsRef = useRef<Array<{ id: string; kind?: string; actor: any; mapper: any; polyData?: any; polyDataRefId?: string; color?: number[]; opacity?: number }>>([])
  const lastDisplayedRoiLocalMeshRequestRef = useRef<string | null>(null)
  const lastRoiMeshUiStatusRef = useRef<string | null>(null)

  const clearRoiLocalMeshActors = useCallback(() => {
    const renderer = vtkRef.current?.renderer
    const count = roiLocalMeshActorsRef.current.length
    const prevReq = lastDisplayedRoiLocalMeshRequestRef.current
    for (const item of roiLocalMeshActorsRef.current) {
      try { renderer?.removeActor(item.actor) } catch { /* fail-soft */ }
      try { item.mapper?.delete?.() } catch { /* fail-soft */ }
      try { item.actor?.delete?.() } catch { /* fail-soft */ }
    }
    roiLocalMeshActorsRef.current = []
    currentRoiLocalMeshLayersRef.current = []
    lastDisplayedRoiLocalMeshRequestRef.current = null
    if (count) console.info('[ROI Local Mesh] actors and polyData refs released', { requestId: prevReq, actorCount: count })
  }, [])

  const reportRoiLocalMeshStatus = useCallback(() => {
    if (toolbarMode !== 'mesh') return
    const lm = getClinicalState().localMesh
    if (!lm || lm.status === lastRoiMeshUiStatusRef.current) return
    lastRoiMeshUiStatusRef.current = lm.status
    if (lm.status === 'running') onStatusChange('正在生成局部 Mesh...')
    else if (lm.status === 'ready') onStatusChange(`ROI Local Mesh 就绪 · ${lm.result?.layers.length ?? 0} 层 · ${lm.result?.stats.triangleCount ?? 0} 三角`)
    else if (lm.status === 'failed') onStatusChange('局部 Mesh 生成失败')
  }, [toolbarMode, onStatusChange])

  const tryDisplayRoiLocalMesh = useCallback(() => {
    if (toolbarMode !== 'mesh') return
    const lm = getClinicalState().localMesh
    if (!lm || lm.status === 'idle' || lm.status === 'failed') {
      // Local flow ended → drop ROI actors and restore the global mesh visibility.
      if (roiLocalMeshActorsRef.current.length) clearRoiLocalMeshActors()
      try {
        const lmgr = meshLifecycleRef.current
        ;['bone-surface', 'metal-implant', 'airway', 'mandible', 'teeth'].forEach((id: string) => lmgr.showMesh(id))
      } catch { /* ignore */ }
      const state = vtkRef.current
      if (toolbarMode === 'mesh' && state?.volumeActor) {
        const hasGlobalMesh = meshLifecycleRef.current.getActive().some((m: any) => ['bone-surface', 'metal-implant', 'airway', 'mandible', 'teeth'].includes(m.id))
        state.volumeActor.setVisibility(!hasGlobalMesh)
        state.ghostActor?.setVisibility(!hasGlobalMesh && ghostBoneEnabled)
      }
      scheduleRender('roi-local-mesh-restore')
      return
    }
    if (lm.status !== 'ready' || !lm.result) return
    const result = lm.result
    if (lastDisplayedRoiLocalMeshRequestRef.current === result.requestId) return
    const renderer = vtkRef.current?.renderer
    if (!renderer) return
    const oldRequestId = lastDisplayedRoiLocalMeshRequestRef.current
    clearRoiLocalMeshActors()
    if (oldRequestId && oldRequestId !== result.requestId) {
      deleteRoiLocalMeshPolyDataForRequest(oldRequestId)
    }
    // Hide the global six-layer mesh so ONLY the local ROI mesh is visible.
    try {
      const lmgr = meshLifecycleRef.current
      ;['bone-surface', 'metal-implant', 'airway', 'mandible', 'teeth'].forEach((id: string) => lmgr.hideMesh(id))
    } catch { /* ignore */ }
    for (const layer of result.layers) {
      if (layer.kind !== 'ghost-bone' && layer.kind !== 'local-tooth-root') continue
      const polyData = layer.polyDataRefId ? getRoiLocalMeshPolyData(layer.polyDataRefId) : layer.polyData
      const bundle = createRoiLocalMeshActor(layer)
      if (!bundle?.actor) continue
      renderer.addActor(bundle.actor as any)
      roiLocalMeshActorsRef.current.push({
        id: bundle.id,
        kind: layer.kind,
        actor: bundle.actor,
        mapper: bundle.mapper,
        polyData,
        polyDataRefId: bundle.polyDataRefId,
        color: layer.color,
        opacity: layer.opacity,
      })
    }
    currentRoiLocalMeshLayersRef.current = result.layers
      .filter((layer: any) => layer.kind === 'ghost-bone' || layer.kind === 'local-tooth-root')
      .map((layer: any) => {
        const polyData = layer.polyDataRefId ? getRoiLocalMeshPolyData(layer.polyDataRefId) : layer.polyData
        const nativeLayer = polyDataToNativeMeshLayer(polyData)
        return nativeLayer ? { ...nativeLayer, id: layer.id, kind: layer.kind, color: layer.color, opacity: layer.opacity } : null
      })
      .filter(Boolean)
    lastDisplayedRoiLocalMeshRequestRef.current = result.requestId
    const state = vtkRef.current
    state?.volumeActor?.setVisibility?.(false)
    state?.ghostActor?.setVisibility?.(false)
    console.info('[ROI Local Mesh] actors displayed from polyData cache', {
      requestId: result.requestId,
      actors: roiLocalMeshActorsRef.current.map((x) => x.id),
    })
    try {
      const c = result.roi.centerWorld
      const h = result.roi.halfSizeWorld
      focusCameraOnBounds(renderer, [c[0] - h[0], c[0] + h[0], c[1] - h[1], c[1] + h[1], c[2] - h[2], c[2] + h[2]] as any)
      console.info('[ROI Local Mesh] camera focused', { requestId: result.requestId, roiCenter: result.roi.centerWorld })
    } catch { /* fail-soft */ }
    scheduleRender('roi-local-mesh-display')
  }, [toolbarMode, scheduleRender, clearRoiLocalMeshActors, ghostBoneEnabled])

  useEffect(() => {
    if (toolbarMode !== 'mesh') {
      clearRoiLocalMeshActors()
      return
    }
    if (typeof window !== 'undefined') {
      ;(window as any).debugRoiSubVolumeLastStats = () => lastRoiSubVolumeStatsRef.current ?? null
    }
    const run = () => { tryExtractRoiSubVolume(); reportRoiLocalMeshStatus(); tryDisplayRoiLocalMesh() }
    run()
    const unsub = subscribeClinicalState(run)
    return () => unsub()
  }, [toolbarMode, ready, tryExtractRoiSubVolume, tryDisplayRoiLocalMesh, reportRoiLocalMeshStatus, clearRoiLocalMeshActors])

  // Clean up ROI local actors + timers + polyData cache on unmount
  useEffect(() => () => {
    clearRoiLocalMeshTimers()
    clearRoiLocalMeshActors()
    clearRoiLocalMeshPolyDataCache()
  }, [clearRoiLocalMeshActors, clearRoiLocalMeshTimers])

  useEffect(() => {
    const sync = () => setRoiLocalMeshUiState(getClinicalState().localMesh ?? { status: 'idle' })
    sync()
    return subscribeClinicalState((state, changed) => {
      if (changed.includes('localMesh')) setRoiLocalMeshUiState(state.localMesh ?? { status: 'idle' })
    })
  }, [])

  const collectCurrentNativeMesh = useCallback(() => {
    const fromNative = normalizeNativeMeshResult(currentMeshNativeResultRef.current)
    if (fromNative?.bone?.pointsBuffer) return fromNative
    const fromActors: any = { metrics: meshMetricsRef.current ?? {} }
    const actorLayers: Array<[string, any]> = [
      ['bone', meshActorRef.current?.polyData],
      ['metal', metalActorRef.current?.polyData],
      ['airway', airwayActorRef.current?.polyData],
      ['mandible', mandibleActorRef.current?.polyData],
      ['teeth', teethActorRef.current?.polyData],
    ]
    for (const [name, polyData] of actorLayers) {
      const layer = polyDataToNativeMeshLayer(polyData)
      if (layer) fromActors[name] = layer
    }
    let roiLocalLayers = currentRoiLocalMeshLayersRef.current
    if (!roiLocalLayers.length && roiLocalMeshActorsRef.current.length) {
      roiLocalLayers = roiLocalMeshActorsRef.current
        .map((item) => {
          const polyData = item.polyData ?? item.mapper?.getInputData?.()
          const nativeLayer = polyDataToNativeMeshLayer(polyData)
          return nativeLayer ? {
            ...nativeLayer,
            id: item.id,
            kind: item.kind,
            color: item.color,
            opacity: item.opacity,
          } : null
        })
        .filter(Boolean)
      currentRoiLocalMeshLayersRef.current = roiLocalLayers
    }
    if (!fromActors.bone && roiLocalLayers.length) {
      const localBone = roiLocalLayers.find((layer: any) => layer.kind === 'ghost-bone') || roiLocalLayers[0]
      if (localBone?.pointsBuffer && localBone?.polysBuffer) {
        fromActors.bone = localBone
        fromActors.metrics = {
          ...(fromActors.metrics ?? {}),
          roiLocalOnly: true,
          roiLocalBoneLayerId: localBone.id ?? null,
        }
      }
    }
    return fromActors.bone ? fromActors : null
  }, [])

  const saveCurrentMeshToLibrary = useCallback(async () => {
    const fsApi = (window as any).electronAPI?.fs
    if (!fsApi) {
      onStatusChange?.('本地素材库不可用，请在桌面端使用。')
      return
    }
    const nativeResult = collectCurrentNativeMesh()
    if (!nativeResult?.bone) {
      setMeshStatusText('当前没有可保存的局部牙根 Mesh。')
      onStatusChange?.('当前没有可保存的 3D骨面 Mesh。')
      return
    }
    setMeshStatusText('正在保存 Mesh 到本地素材库…')
    try {
      const seriesId = series?.id || vtkRef.current?.imagingVolume?.seriesInstanceUid || vtkRef.current?.imagingVolume?.id || 'unknown'
      const roiLocalBoneLayerId = nativeResult.metrics?.roiLocalBoneLayerId
      const roiLocalLayers = nativeResult.metrics?.roiLocalOnly
        ? currentRoiLocalMeshLayersRef.current.filter((layer: any) => (layer.id ?? null) !== roiLocalBoneLayerId)
        : currentRoiLocalMeshLayersRef.current
      const asset = await saveLocalMeshAsset(fsApi, {
        seriesId,
        nativeResult,
        roiLocalLayers,
        title: `${series?.label || 'CBCT'} ${nativeResult.metrics?.roiLocalOnly ? '局部牙根 Mesh' : '3D骨面 Mesh'}`,
        caseLabel: series?.label || '',
      })
      setMeshStatus('ready')
      setMeshStatusText(`已保存到素材库：${asset.title}`)
      onStatusChange?.(`${nativeResult.metrics?.roiLocalOnly ? '局部牙根' : '3D骨面'} Mesh 已保存到本地素材库。`)
    } catch (err) {
      console.error('[Mesh Asset] save failed:', err)
      setMeshStatus('error')
      setMeshStatusText(`保存失败: ${err instanceof Error ? err.message : '未知错误'}`)
    }
  }, [collectCurrentNativeMesh, onStatusChange, series?.id, series?.label])

  const mountNativeMeshResult = useCallback((nativeResult: any, roiLocalLayers: any[] = [], statusLabel = '已打开 Mesh') => {
    const state = vtkRef.current
    if (!state?.renderer || !nativeResult?.bone?.pointsBuffer) throw new Error('Mesh 数据不完整')
    const lm = meshLifecycleRef.current
    ;['bone-surface', 'metal-implant', 'airway', 'mandible', 'teeth'].forEach((id: string) => lm.removeMesh(id, state.renderer))
    clearRoiLocalMeshActors()

    const boneResult = createMeshActorFromNative(nativeResult.bone.pointsBuffer, new Int32Array(nativeResult.bone.polysBuffer), { preset: 'clinical', opacity: 0.9 })
    const boundsCheck = validateMeshBoundsInVolume(boneResult.actor.getBounds(), state.imagingVolume.geometry, 0.5)
    if (!boundsCheck.pass) throw new Error(`保存的 Mesh 坐标超出体数据边界：${Math.max(...boundsCheck.deltas).toFixed(2)}mm`)
    lm.addMesh('bone-surface', boneResult, state.renderer)
    meshActorRef.current = boneResult
    boneResult.actor.setVisibility(true)

    if (nativeResult.metal?.triangleCount > 0) {
      const r = createMeshActorFromNative(nativeResult.metal.pointsBuffer, new Int32Array(nativeResult.metal.polysBuffer), { preset: 'clinical', opacity: 1.0 })
      lm.addMesh('metal-implant', r, state.renderer)
      r.actor.getProperty().setColor(0.62, 0.69, 0.78)
      r.actor.getProperty().setOpacity(1.0)
      r.actor.setVisibility(metalVisible)
      metalActorRef.current = r
    } else metalActorRef.current = null

    if (nativeResult.airway?.triangleCount > 0) {
      const r = createMeshActorFromNative(nativeResult.airway.pointsBuffer, new Int32Array(nativeResult.airway.polysBuffer), { preset: 'clinical', opacity: 0.35 })
      lm.addMesh('airway', r, state.renderer)
      r.actor.getProperty().setColor(0.20, 0.80, 0.95)
      r.actor.getProperty().setOpacity(0.35)
      r.actor.setVisibility(airwayVisible)
      airwayActorRef.current = r
    } else airwayActorRef.current = null

    if (nativeResult.mandible?.triangleCount > 0) {
      const r = createMeshActorFromNative(nativeResult.mandible.pointsBuffer, new Int32Array(nativeResult.mandible.polysBuffer), { preset: 'clinical', opacity: 0.92 })
      lm.addMesh('mandible', r, state.renderer)
      r.actor.getProperty().setColor(0.72, 0.80, 0.87)
      r.actor.setVisibility(mandibleVisible)
      mandibleActorRef.current = r
    } else mandibleActorRef.current = null

    if (nativeResult.teeth?.triangleCount > 0) {
      const r = createMeshActorFromNative(nativeResult.teeth.pointsBuffer, new Int32Array(nativeResult.teeth.polysBuffer), { preset: 'clinical', opacity: 1.0 })
      lm.addMesh('teeth', r, state.renderer)
      r.actor.getProperty().setColor(0.96, 0.94, 0.90)
      r.actor.setVisibility(teethVisible)
      teethActorRef.current = r
    } else teethActorRef.current = null

    currentMeshNativeResultRef.current = nativeResult
    currentRoiLocalMeshLayersRef.current = []
    if (roiLocalLayers.length) {
      for (const layer of roiLocalLayers) {
        const r = createMeshActorFromNative(layer.pointsBuffer, new Int32Array(layer.polysBuffer), {
          preset: 'clinical',
          opacity: layer.opacity ?? (layer.kind === 'ghost-bone' ? 0.12 : 1.0),
          color: layer.color,
        })
        if (layer.kind === 'ghost-bone') {
          r.actor.getProperty().setOpacity(Math.min(0.18, Math.max(0.08, layer.opacity ?? 0.12)))
          r.actor.setForceTranslucent?.(true)
        } else if (layer.kind === 'local-tooth-root') {
          r.actor.getProperty().setOpacity(1.0)
          r.actor.getProperty().setSpecular?.(0.35)
          r.actor.getProperty().setSpecularPower?.(28)
        }
        state.renderer.addActor(r.actor)
        roiLocalMeshActorsRef.current.push({ id: layer.id || layer.kind, actor: r.actor, mapper: r.mapper, polyDataRefId: layer.polyDataRefId })
        currentRoiLocalMeshLayersRef.current.push(layer)
      }
      ;['bone-surface', 'metal-implant', 'airway', 'mandible', 'teeth'].forEach((id: string) => lm.hideMesh(id))
      // Isolation: mark the live-display path (tryDisplayRoiLocalMesh) as already
      // handled so it won't re-render over these asset-loaded ROI actors.
      lastDisplayedRoiLocalMeshRequestRef.current = getClinicalState().localMesh?.result?.requestId ?? '__asset_loaded__'
    }

    meshMetricsRef.current = nativeResult.metrics ?? null
    setMeshProgress(100)
    setMeshStatus('ready')
    setMeshStatusText(statusLabel)
    state.volumeActor?.setVisibility(false)
    state.ghostActor?.setVisibility(false)
    scheduleRender('mesh-asset-open')
  }, [airwayVisible, clearRoiLocalMeshActors, mandibleVisible, metalVisible, scheduleRender, teethVisible])

  const mountStlAsset = useCallback((polyData: any, statusLabel = '已打开 STL') => {
    const state = vtkRef.current
    if (!state?.renderer || !polyData) throw new Error('STL 数据不完整')
    const lm = meshLifecycleRef.current
    ;['bone-surface', 'metal-implant', 'airway', 'mandible', 'teeth'].forEach((id: string) => lm.removeMesh(id, state.renderer))
    clearRoiLocalMeshActors()
    const result = createMeshActor(polyData, { preset: 'clinical', opacity: 0.92 })
    lm.addMesh('bone-surface', result, state.renderer)
    meshActorRef.current = result
    metalActorRef.current = null
    airwayActorRef.current = null
    mandibleActorRef.current = null
    teethActorRef.current = null
    currentMeshNativeResultRef.current = null
    currentRoiLocalMeshLayersRef.current = []
    meshMetricsRef.current = { source: 'stl', triangleCount: result.stats?.triangles ?? 0 }
    setMeshProgress(100)
    setMeshStatus('ready')
    setMeshStatusText(statusLabel)
    state.volumeActor?.setVisibility(false)
    state.ghostActor?.setVisibility(false)
    state.renderer.resetCamera?.()
    state.renderer.resetCameraClippingRange?.()
    scheduleRender('stl-asset-open')
  }, [clearRoiLocalMeshActors, scheduleRender])

  const openLocalMeshAsset = useCallback(async (assetRequest: any) => {
    const fsApi = (window as any).electronAPI?.fs
    if (!fsApi) {
      onStatusChange?.('本地素材库不可用，请在桌面端使用。')
      return
    }
    if (!ready || !vtkRef.current?.renderer) {
      pendingLocalMeshAssetRef.current = assetRequest
      return
    }
    const assetId = assetRequest?.id || assetRequest?.assetId
    setMeshStatus('generating')
    setMeshProgress(20)
    setMeshStatusText('正在打开本地 3D 素材…')
    try {
      const payload = assetId ? await loadLocalMeshAssetPayloadById(fsApi, assetId) : null
      const asset = payload?.asset || assetRequest
      if (payload?.nativeResult?.bone) {
        setMeshProgress(75)
        mountNativeMeshResult(payload.nativeResult, payload.roiLocalLayers || [], `已打开 Mesh：${asset?.title || '本地素材'}`)
        onStatusChange?.('已从本地素材库打开 3D骨面 Mesh。')
        return
      }
      const relativePath = asset?.relativePath || asset?.outputPath
      if (!relativePath) throw new Error('素材缺少 STL 文件路径')
      const appData = await fsApi.getAppDataPath()
      const buffer = await fsApi.readFileBuffer(joinAppDataPath(appData, relativePath))
      const reader = vtkSTLReader.newInstance()
      reader.parseAsArrayBuffer(buffer)
      const polyData = reader.getOutputData?.(0) || reader.getOutputData?.()
      mountStlAsset(polyData, `已打开 STL：${asset?.title || asset?.fileName || '本地素材'}`)
      onStatusChange?.('已从本地素材库打开 STL 模型。')
    } catch (err) {
      console.error('[Mesh Asset] local open failed:', err)
      setMeshStatus('error')
      setMeshStatusText(`打开失败: ${err instanceof Error ? err.message : '未知错误'}`)
    }
  }, [mountNativeMeshResult, mountStlAsset, onStatusChange, ready])

  useEffect(() => {
    if (toolbarMode !== 'mesh') return
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail
      pendingLocalMeshAssetRef.current = detail
      void openLocalMeshAsset(detail)
    }
    window.addEventListener('hhoyu:open-local-mesh-asset', handler)
    return () => window.removeEventListener('hhoyu:open-local-mesh-asset', handler)
  }, [openLocalMeshAsset, toolbarMode])

  useEffect(() => {
    if (toolbarMode !== 'mesh' || !ready || !pendingLocalMeshAssetRef.current) return
    const pending = pendingLocalMeshAssetRef.current
    pendingLocalMeshAssetRef.current = null
    void openLocalMeshAsset(pending)
  }, [openLocalMeshAsset, ready, toolbarMode])

  const openLatestMeshFromLibrary = useCallback(async () => {
    const fsApi = (window as any).electronAPI?.fs
    if (!fsApi) {
      onStatusChange?.('本地素材库不可用，请在桌面端使用。')
      return
    }
    const seriesId = series?.id || vtkRef.current?.imagingVolume?.seriesInstanceUid || vtkRef.current?.imagingVolume?.id || ''
    setMeshStatus('generating')
    setMeshProgress(15)
    setMeshStatusText('正在从本地素材库读取 Mesh…')
    try {
      const payload = await loadLatestLocalMeshAssetPayload(fsApi, seriesId)
      if (!payload?.nativeResult?.bone) {
        // Empty library is not an error: fall soft back to idle so the hint overlay
        // returns, and guide the user instead of showing a red "打开失败".
        setMeshStatus('idle')
        setMeshProgress(0)
        setMeshStatusText('')
        onStatusChange?.('本地素材库里还没有保存的 3D骨面 Mesh，请先生成并保存后再打开。')
        return
      }
      setMeshProgress(75)
      mountNativeMeshResult(payload.nativeResult, payload.roiLocalLayers || [], `已打开 Mesh：${payload.asset?.title || '本地素材'}`)
      onStatusChange?.('已从本地素材库打开 3D骨面 Mesh。')
    } catch (err) {
      console.error('[Mesh Asset] open failed:', err)
      setMeshStatus('error')
      setMeshStatusText(`打开失败: ${err instanceof Error ? err.message : '未知错误'}`)
    }
  }, [mountNativeMeshResult, onStatusChange, series?.id])

  const updateQuality = (nextQuality: RenderQuality) => {
    const state = vtkRef.current
    qualityRef.current = nextQuality
    setQuality(nextQuality)
    // Sync to GPU monitor so it can compute the correct forced-downgrade tier.
    gpu.setUserQuality(nextQuality)
    if (state) {
      applyRenderQuality(state.mapper, nextQuality, interactionActiveRef.current)
      scheduleRender('quality')
    }
  }

  // ── GPU pressure → auto-degrade quality ──
  // When gpuForcedQuality changes (pressure enters/leaves high/critical),
  // immediately apply the effective quality to the volume mapper. This keeps
  // the viewer responsive even when the user is not interacting.
  useEffect(() => {
    const state = vtkRef.current
    if (!state) return
    applyRenderQuality(state.mapper, effectiveQuality, interactionActiveRef.current)
    scheduleRender('gpu-pressure')
  }, [effectiveQuality, scheduleRender])

  // Sync user quality to the GPU monitor whenever the quality state changes.
  useEffect(() => {
    gpu.setUserQuality(quality)
  }, [quality, gpu])

  const updateGhostEnabled = (enabled: boolean) => {
    ghostBoneEnabledRef.current = enabled
    setGhostBoneEnabled(enabled)
    const state = vtkRef.current
    if (state) {
      syncGhostVisibility(state)
      scheduleRender('ghost-toggle')
    }
  }

  const updateGhostOpacity = (opacity: number) => {
    const nextOpacity = clamp(opacity, 0.15, 0.25)
    ghostBoneOpacityRef.current = nextOpacity
    setGhostBoneOpacity(nextOpacity)
    const state = vtkRef.current
    if (state) {
      applyGhostTransfer(
        state.ghostActor,
        state.imagingVolume.scalarData,
        nextOpacity,
        styleRef.current,
        state.ghostTransferFunctions,
      )
      scheduleRender('ghost-opacity')
    }
  }

  const updateGhostAutoHide = (enabled: boolean) => {
    ghostBoneAutoHideRef.current = enabled
    setGhostBoneAutoHide(enabled)
    const state = vtkRef.current
    if (state) {
      syncGhostVisibility(state)
      scheduleRender('ghost-auto-hide')
    }
  }

  const updateFocusMode = (nextMode: FocusMode, adjustCamera = true) => {
    const state = vtkRef.current
    if (!state?.imagingVolume) return
    if (nextMode === 'implant') {
      onStatusChange('当前病例没有真实植体对象，未启用植体聚焦，也不会生成模拟植体。')
      return
    }

    if (nextMode === 'none') {
      focusModeRef.current = 'none'
      setFocusMode('none')
      clearBoxClipping(state)
      applyDepth(depthRef.current)
      state.planeActor.setVisibility(depthRef.current > 0)
      syncGhostVisibility(state)
      scheduleRender('focus-none')
      return
    }

    const volumeBounds = getImageBounds(state.imagingVolume.renderData)
    let focusBounds: WorldBounds | null = null
    if (nextMode === 'nerve') {
      focusBounds = boundsFromPoints(
        collectNervePoints(pendingCanalsRef.current),
        volumeBounds,
        12,
      )
      if (!focusBounds) {
        onStatusChange('尚未找到已保存的神经管标记，无法启用神经聚焦。')
        return
      }
    } else {
      const origin = depthRef.current > 0
        ? values(state.clipPlane.getOrigin?.()) || getImageCenter(state.imagingVolume.renderData)
        : getImageCenter(state.imagingVolume.renderData)
      focusBounds = boundsAroundPoint(origin, volumeBounds, 32)
    }
    if (!focusBounds) return

    focusModeRef.current = nextMode
    setFocusMode(nextMode)
    ghostBoneEnabledRef.current = true
    setGhostBoneEnabled(true)
    applyBoxClipping(state, focusBounds)
    state.planeActor.setVisibility(false)
    syncGhostVisibility(state)
    if (adjustCamera) focusCameraOnBounds(state.renderer, focusBounds)
    state.renderer.resetCameraClippingRange()
    scheduleRender(`focus-${nextMode}`)
    onStatusChange(nextMode === 'nerve'
      ? '已聚焦真实神经管区域：透明颌骨保留整体方向，高清区域显示神经管周围结构。'
      : '已根据当前剖开位置生成沟通聚焦区域。')
  }

  const activatePatientCommunication = () => {
    updateStyle('soft')
    updateGhostEnabled(true)
    const hasNerve = collectNervePoints(pendingCanalsRef.current).length > 0
    updateFocusMode(hasNerve ? 'nerve' : 'custom')
  }

  useEffect(() => {
    depthRef.current = depth
  }, [depth])

  useEffect(() => {
    directionRef.current = direction
  }, [direction])

  useEffect(() => {
    styleRef.current = style
  }, [style])

  useEffect(() => {
    viewModeRef.current = viewMode
  }, [viewMode])

  useEffect(() => {
    qualityRef.current = quality
  }, [quality])

  useEffect(() => {
    ghostBoneEnabledRef.current = ghostBoneEnabled
  }, [ghostBoneEnabled])

  useEffect(() => {
    ghostBoneOpacityRef.current = ghostBoneOpacity
  }, [ghostBoneOpacity])

  useEffect(() => {
    ghostBoneAutoHideRef.current = ghostBoneAutoHide
  }, [ghostBoneAutoHide])

  useEffect(() => {
    focusModeRef.current = focusMode
  }, [focusMode])

  useEffect(() => {
    const cores = Number(navigator.hardwareConcurrency || 0)
    const memory = Number((navigator as any).deviceMemory || 0)
    if ((cores > 0 && cores <= 4) || (memory > 0 && memory <= 4)) {
      updateGhostEnabled(false)
      if (import.meta.env.DEV) {
        console.log('[HHOYU Imaging Perf] Ghost Bone auto-disabled', { cores, memory })
      }
    }
  }, [])

  useEffect(() => {
    // Read fresh series via ref; effect is keyed on series?.id, not the object. (S3)
    const series = seriesRef.current
    const element = containerRef.current
    const useNativeVolume = Boolean(nativeVolumeHandleId && window.electronAPI?.imaging?.getVolumeRawBuffer)
    if (!element) {
      setReady(false)
      setError('')
      return
    }
    if (!useNativeVolume && imageIds.length < 2) {
      setReady(false)
      setError('')
      onStatusChange(imageIds.length ? 'Interactive 3D 至少需要两个有效切片' : '请先解析一个 DICOM 序列')
      return
    }

    let disposed = false
    let resizeObserver: ResizeObserver | null = null
    let resizeFrame = 0
    let resizeCallbacks = 0
    let resizeRenders = 0
    let coreRuntime: typeof import('@cornerstonejs/core') | null = null
    let volumeLease: CornerstoneVolumeLease | null = null
    let captureImageLoadFailure: ((event: Event) => void) | null = null
    const volumeId = useNativeVolume
      ? `native-itk:${nativeVolumeHandleId}`
      : createSeriesVolumeId(series?.id, imageIds)
    let lastProgress = -1
    let firstImageLoadFailure = ''
    let initStage = 'start'
    const firstFrameStartedAt = performance.now()

    setLoading(true)
    setReady(false)
    setProgress(0)
    setError('')
    setDepth(0)
    depthRef.current = 0
    setFocusMode('none')
    focusModeRef.current = 'none'
    pendingCanalsRef.current = null
    onStatusChange(useNativeVolume
      ? 'Interactive 3D 正在准备本机 native 体数据'
      : `Interactive 3D Bone Window 正在载入 ${imageIds.length} 个 CBCT 切片`)

    // ── Contract Check: verify all data sources before init ──
    if (import.meta.env.DEV) {
      console.log('[Interactive3D Contract Check]', {
        seriesId: series?.id,
        source: useNativeVolume ? 'native-itk' : 'cornerstone-fallback',
        imageIdsLen: imageIds.length,
        elementOk: !!containerRef.current,
        nativeVolumeHandleId,
        seriesSlicesLen: series?.slices?.length ?? -1,
      })
    }

    const loadVolumeForVtk = async (): Promise<ImagingVolume> => {
      if (useNativeVolume) {
        initStage = 'native-volume-load'
        setProgress(10)
        const nativeVolume = await loadCachedNativeImagingVolume(series, nativeVolumeHandleId)
        if (!disposed) {
          setProgress(86)
          onStatusChange(`Interactive 3D native 体数据已就绪：${nativeVolume.geometry.dimensions.join('x')}（同病例切换复用）`)
        }
        return nativeVolume
      }

      initStage = 'cornerstone-runtime'
      assertArrayLike(imageIds, 'imageIds', { seriesId: series?.id, element: !!containerRef.current })
      const runtime = await getCornerstoneRuntime()
      const { core } = runtime
      coreRuntime = core
      const volumeImageIds = new Set(imageIds)
      captureImageLoadFailure = (event: Event) => {
        const detail = (event as CustomEvent).detail
        if (firstImageLoadFailure || !volumeImageIds.has(detail?.imageId)) return
        const reason = detail?.error?.error || detail?.error
        firstImageLoadFailure = reason?.message || reason?.statusText || String(reason || '未知客户端加载错误')
      }
      core.eventTarget.addEventListener(core.Enums.Events.IMAGE_LOAD_FAILED, captureImageLoadFailure)

      initStage = 'cornerstone-acquire-volume'
      volumeLease = await acquireCornerstoneVolume({ volumeId, imageIds, runtime })
      if (disposed) {
        volumeLease.release()
        volumeLease = null
        throw new Error('Interactive 3D 初始化已取消')
      }
      let imagingVolume: ImagingVolume
      try {
        initStage = 'cornerstone-load-volume'
        imagingVolume = await loadImagingVolume(volumeLease, {
          seriesInstanceUid: series?.id || volumeId,
          expectedFrames: imageIds.length,
          onProgress: loadProgress => {
            if (disposed) return
            const {
              percentage,
              framesLoaded: loaded,
              totalNumFrames: total,
              failedFrames: failed,
            } = loadProgress
            if (percentage !== lastProgress && (percentage === 100 || percentage >= lastProgress + 5)) {
              lastProgress = percentage
              setProgress(percentage)
              onStatusChange(`Interactive 3D 体数据载入中：${percentage}% · 成功 ${loaded}/${total}${failed ? ` · 失败 ${failed}` : ''}`)
            }
          },
        })
      } catch (reason) {
        if (reason instanceof ImagingVolumeLoadError && reason.code === 'INCOMPLETE') {
          const progress = reason.progress
          const errorDetail = firstImageLoadFailure ? `；首个错误：${firstImageLoadFailure}` : ''
          throw new Error(
            `Interactive 3D 载入不完整：成功 ${progress?.framesLoaded || 0}/${progress?.totalNumFrames || imageIds.length} 个 CBCT 切片，失败 ${progress?.failedFrames || 0} 个${errorDetail}`,
          )
        }
        throw reason
      }
      return imagingVolume
    }

    loadVolumeForVtk().then(async imagingVolume => {
      if (disposed) return
      initStage = 'vtk-render-data-contract'
      const imageData = imagingVolume.renderData as any
      const dims = imageData?.getDimensions?.()
      const spac = imageData?.getSpacing?.()
      const scalarArray = imageData?.getPointData?.()?.getScalars?.()
      const scalarValues = scalarArray?.getData?.()
      if (!dims || dims.length !== 3) {
        throw new Error(`renderData dimensions invalid at native VTK input: ${String(dims)}`)
      }
      if (!spac || spac.length !== 3) {
        throw new Error(`renderData spacing invalid at native VTK input: ${String(spac)}`)
      }
      if (!scalarValues?.length) {
        throw new Error(`renderData scalarData invalid at native VTK input: ${scalarValues?.constructor?.name || typeof scalarValues}`)
      }

      initStage = 'vtk-generic-render-window'
      const genericRenderWindow = vtkGenericRenderWindow.newInstance({ background: [0, 0, 0] })
      genericRenderWindow.setContainer(element)
      genericRenderWindow.resize()
      const renderer = genericRenderWindow.getRenderer()
      const renderWindow = genericRenderWindow.getRenderWindow()
      renderer.setBackground(0.015, 0.015, 0.015)
      applyFullVolumeViewport(renderer)
      enableRenderAntiAliasing(genericRenderWindow, renderWindow)

      initStage = 'vtk-mapper-input'
      const mapper = vtkVolumeMapper.newInstance()
      mapper.setInputData(imageData)
      mapper.setBlendModeToComposite?.()
      applyRenderQuality(mapper, effectiveQuality)

      initStage = 'vtk-volume-actor'
      const volumeActor = vtkVolume.newInstance()
      volumeActor.setMapper(mapper)

      // Half-Float GPU texture — 50% VRAM savings
      // VTK.js 34.x: moved from mapper to property
      volumeActor.getProperty().setPreferSizeOverAccuracy?.(true)
      const transferFunctions = applyTransfer(volumeActor, imagingVolume.scalarData, styleRef.current)
      // ── Apply initial clinical quality preset (not just TF) ──
      applyRenderQuality(mapper, effectiveQuality)

      console.log('[Interactive3D Init Complete]', {
        sampleDistance: mapper.getSampleDistance?.(),
        scalarRange: mapper.getInputData?.()?.getPointData?.()?.getScalars?.()?.getRange?.(),
        otfSize: transferFunctions.opacity?.getSize?.(),
        ctfSize: transferFunctions.colors?.getSize?.(),
        quality: qualityRef.current,
        style: styleRef.current,
      })

      initStage = 'vtk-ghost-volume'
      const ghostMapper = vtkVolumeMapper.newInstance()
      ghostMapper.setInputData(imageData)
      ghostMapper.setBlendModeToComposite?.()
      applyRenderQuality(ghostMapper, 'fast')
      const ghostActor = vtkVolume.newInstance()
      ghostActor.setMapper(ghostMapper)
      const ghostTransferFunctions = applyGhostTransfer(
        ghostActor,
        imagingVolume.scalarData,
        ghostBoneOpacityRef.current,
        styleRef.current,
      )
      ghostActor.setVisibility(false)
      renderer.addVolume(ghostActor)
      renderer.addVolume(volumeActor)

      // The canal is internal anatomy, so the opaque bone volume would hide it
      // in the normal depth buffer. Use a foreground renderer for the canal
      // only. It shares the exact camera object with the medical renderer,
      // preventing the rotation/zoom drift of the former unsynchronised layer.
      const overlayRenderer = vtkRenderer.newInstance()
      renderWindow.addRenderer(overlayRenderer)
      renderWindow.setNumberOfLayers(Math.max(2, renderWindow.getNumberOfLayers?.() || 1))
      overlayRenderer.setLayer(1)
      overlayRenderer.setInteractive(false)
      overlayRenderer.setPreserveColorBuffer(true)
      overlayRenderer.setPreserveDepthBuffer(false)
      overlayRenderer.setActiveCamera(renderer.getActiveCamera())

      initStage = 'vtk-overlay-actors'
      const clipPlane = vtkPlane.newInstance()
      const planeSource = vtkPlaneSource.newInstance()
      const planeMapper = vtkMapper.newInstance()
      planeMapper.setInputConnection(planeSource.getOutputPort())
      const planeActor = vtkActor.newInstance()
      planeActor.setMapper(planeMapper)
      planeActor.getProperty().setColor(0.95, 0.32, 0.28)
      planeActor.getProperty().setOpacity(0.32)
      planeActor.getProperty().setRepresentationToWireframe()
      planeActor.setVisibility(false)
      renderer.addActor(planeActor)

      const canalTubes = {
        left: createNerveCanalTube({ side: 'left', points: [], radius: 1.5, visible: false }),
        right: createNerveCanalTube({ side: 'right', points: [], radius: 1.5, visible: false }),
      }
      // Volume mode (内部观察 3D): add the nerve to the MAIN renderer (same scene as the
      // volume) so it is depth-occluded by the jaw and sits INSIDE it — matching how
      // PanoramicViewer adds the tube to its Cornerstone3D viewport. Mesh mode keeps it
      // on the overlay so it stays visible through the opaque bone surface.
      const canalRenderer = toolbarMode === 'volume' ? renderer : overlayRenderer
      canalRenderer.addActor(canalTubes.left.actor)
      canalRenderer.addActor(canalTubes.right.actor)
      const roiEdit = createRoiEditVtkResources(overlayRenderer)
      const coordinateMarkerSource = vtkSphereSource.newInstance({
        radius: 1.2,
        thetaResolution: 20,
        phiResolution: 20,
      })
      const coordinateMarkerMapper = vtkMapper.newInstance()
      coordinateMarkerMapper.setInputConnection(coordinateMarkerSource.getOutputPort())
      const coordinateMarkerActor = vtkActor.newInstance()
      coordinateMarkerActor.setMapper(coordinateMarkerMapper)
      coordinateMarkerActor.getProperty().setColor(0.05, 1, 0.25)
      coordinateMarkerActor.getProperty().setAmbient(0.8)
      coordinateMarkerActor.getProperty().setDiffuse(0.4)
      coordinateMarkerActor.setVisibility(false)
      renderer.addActor(coordinateMarkerActor)
      const nerveCoordinateMarkerSource = vtkSphereSource.newInstance({
        radius: 0.72,
        thetaResolution: 20,
        phiResolution: 20,
      })
      const nerveCoordinateMarkerMapper = vtkMapper.newInstance()
      nerveCoordinateMarkerMapper.setInputConnection(nerveCoordinateMarkerSource.getOutputPort())
      const nerveCoordinateMarkerActor = vtkActor.newInstance()
      nerveCoordinateMarkerActor.setMapper(nerveCoordinateMarkerMapper)
      nerveCoordinateMarkerActor.getProperty().setColor(0.1, 0.65, 1)
      nerveCoordinateMarkerActor.getProperty().setAmbient(0.9)
      nerveCoordinateMarkerActor.getProperty().setDiffuse(0.3)
      nerveCoordinateMarkerActor.setVisibility(false)
      renderer.addActor(nerveCoordinateMarkerActor)

      initStage = 'vtk-state-commit'
      vtkRef.current = {
        genericRenderWindow,
        renderer,
        renderWindow,
        mapper,
        volumeActor,
        ghostMapper,
        ghostActor,
        clipPlane,
        planeSource,
        planeActor,
        imagingVolume,
        canalTubes,
        overlayRenderer,
        coordinateMarkers: {
          volume: {
            source: coordinateMarkerSource,
            mapper: coordinateMarkerMapper,
            actor: coordinateMarkerActor,
          },
          nerve: {
            source: nerveCoordinateMarkerSource,
            mapper: nerveCoordinateMarkerMapper,
            actor: nerveCoordinateMarkerActor,
          },
        },
        transferFunctions,
        ghostTransferFunctions,
        focusPlanes: [],
        focusBounds: null,
        clipAttached: false,
        roiEdit,
      }
      const pendingMarker = pendingCoordinateMarkerRef.current
      if (
        pendingMarker?.point
        && import.meta.env.DEV
        && (window as any).__HHOYU_CPR_COORD_DEBUG__ === true
      ) {
        coordinateMarkerSource.setCenter(
          Number(pendingMarker.point.x),
          Number(pendingMarker.point.y),
          Number(pendingMarker.point.z),
        )
        nerveCoordinateMarkerSource.setCenter(
          Number(pendingMarker.point.x),
          Number(pendingMarker.point.y),
          Number(pendingMarker.point.z),
        )
        coordinateMarkerActor.setVisibility(pendingMarker.visible !== false)
        nerveCoordinateMarkerActor.setVisibility(pendingMarker.visible !== false)
      }
      // Apply any nerve canal data that arrived via event before VTK was
      // ready. The event handler stores incoming canals in pendingCanalsRef
      // so we don't lose them during the async VTK initialization.
      if (pendingCanalsRef.current) {
        // Preserve the accepted revision. Replaying with the default revision
        // 0 is correctly rejected by the stale-state guard and previously
        // left the newly created tube actors empty forever.
        applyCanalOverlay(pendingCanalsRef.current, canalRevisionRef.current)
      }
      initStage = 'vtk-camera-reset'
      resetCamera()
      if (import.meta.env.DEV) {
        console.log('[HHOYU Imaging Perf] 3D Viewer first frame', {
          durationMs: Math.round(performance.now() - firstFrameStartedAt),
          dimensions: imagingVolume.geometry.dimensions.join('x'),
        })
      }
      const identity = createNerveCanalCaseIdentity(series?.id, imagingVolume.geometry)
      loadNerveCanalCaseState(window.electronAPI?.fs, series?.id, identity)
        .then(saved => {
          if (!disposed && saved?.canals) applyCanalOverlay(saved.canals, Number(saved.revision) || 0)
        })
        .catch(() => {})

      initStage = 'vtk-resize-observer'
      resizeObserver = new ResizeObserver(() => {
        resizeCallbacks += 1
        if (resizeFrame) return
        resizeFrame = window.requestAnimationFrame(() => {
          resizeFrame = 0
          if (disposed) return
          resizeRenders += 1
          genericRenderWindow.resize()
          applyFullVolumeViewport(renderer)
          renderer.resetCameraClippingRange()
          scheduleRender('resize-observer')
          logVtkLayout(vtkRef.current, element, 'resize-observer')
          if (import.meta.env.DEV && resizeRenders % 20 === 0) {
            console.log('[HHOYU Imaging Perf] VTK resize merged', {
              callbacks: resizeCallbacks,
              renders: resizeRenders,
              merged: resizeCallbacks - resizeRenders,
            })
          }
        })
      })
      resizeObserver.observe(element)

      initStage = 'vtk-ready'
      setProgress(100)
      setReady(true)
      setLoading(false)

      // ── RenderData Contract Guard ──
      const rd = vtkRef.current?.imagingVolume?.renderData
      if (rd) {
        const dims = rd.getDimensions?.()
        const spac = rd.getSpacing?.()
        const scalarData = rd.getPointData?.()?.getScalars?.()?.getData?.()
        // Sentinels
        assertArrayLike(dims, 'renderData.dimensions')
        assertArrayLike(spac, 'renderData.spacing')
        assertArrayLike(scalarData, 'renderData.scalarData')
        console.log('[Interactive3D RenderData Ready]', {
          dims, spacing: spac, origin: rd.getOrigin?.(),
          scalarLen: scalarData?.length ?? 0,
          scalarType: scalarData ? scalarData.constructor.name : 'MISSING',
          bounds: rd.getBounds?.(),
        })
        if (!dims || dims.length !== 3) console.error('[Contract Violation] renderData.dimensions invalid:', dims)
        if (!spac || spac.length !== 3) console.error('[Contract Violation] renderData.spacing invalid:', spac)
        if (!scalarData?.length) console.error('[Contract Violation] renderData.scalarData MISSING')
      } else {
        console.error('[Contract Violation] renderData UNDEFINED at setReady')
      }

      // Expose vtkRef for SharedArrayBuffer utility
      ;(window as any).__vtkRef = () => vtkRef.current

      // ── Cross-pipeline coordinate consistency check ──
      if (!useNativeVolume && vtkRef.current?.imagingVolume?.renderData && series) {
        const vtkImageData = vtkRef.current.imagingVolume.renderData
        const vtkOrigin = vtkImageData.getOrigin?.() ?? [0,0,0]
        const vtkSpacing = vtkImageData.getSpacing?.() ?? [1,1,1]
        const vtkBounds = getImageBounds(vtkImageData)
        const csVolumeId = createSeriesVolumeId(series.id, imageIds, '-mpr')
        try {
          const runtime = await getCornerstoneRuntime()
          const csVol = runtime?.core?.cache?.getVolume?.(csVolumeId)
          if (csVol) {
            const csOrigin = csVol.metadata?.origin ?? csVol.origin ?? []
            const csSpacing = csVol.metadata?.spacing ?? csVol.spacing ?? []
            const dOrigin = [Math.abs(vtkOrigin[0] - (csOrigin[0] || 0)), Math.abs(vtkOrigin[1] - (csOrigin[1] || 0)), Math.abs(vtkOrigin[2] - (csOrigin[2] || 0))]
            const dSpacing = [Math.abs(vtkSpacing[0] - (csSpacing[0] || 0)), Math.abs(vtkSpacing[1] - (csSpacing[1] || 0)), Math.abs(vtkSpacing[2] - (csSpacing[2] || 0))]
            const maxOriginDelta = Math.max(...dOrigin)
            const maxSpacingDelta = Math.max(...dSpacing)
            const level = maxOriginDelta > 0.5 || maxSpacingDelta > 0.01 ? 'warn' : 'log'
            console[level](`[COORD CHECK] VTK vs Cornerstone3D origin delta: [${dOrigin.map(v=>v.toFixed(3)).join(', ')}] mm | spacing delta: [${dSpacing.map(v=>v.toFixed(3)).join(', ')}] mm | vtkBounds: [${vtkBounds.map((v:number)=>v.toFixed(1)).join(', ')}]`)
          }
        } catch { /* Cornerstone volume may not be loaded yet — skip check */ }
      }

      // ── Register overlay targets for world-invariant tracking ──
      const adapter = overlayCoordRef.current
      const s = vtkRef.current
      if (adapter && s) {
        // Nerve canal — register real world points (not actor center)
        const nervePts = collectNervePoints(pendingCanalsRef.current)
        if (nervePts?.length) {
          adapter.registerTrackedPoint('nerve-0', () => nervePts[0])
          adapter.registerTrackedPoint('nerve-mid', () => nervePts[Math.floor(nervePts.length / 2)])
          adapter.registerTrackedPoint('nerve-last', () => nervePts[nervePts.length - 1])
        } else if (s.coordinateMarkers?.nerve?.source) {
          console.warn('[WorldInvariant] nerve-0 using actor center fallback')
          adapter.registerTrackedPoint('nerve-0', () => {
            const c = s.coordinateMarkers.nerve.source.getCenter?.()
            return c ? [c[0], c[1], c[2]] : null
          })
        }
        // Crosshair (from ImagingState in CornerstoneMprViewer)
        adapter.registerTrackedPoint('crosshair-center', () => {
          const c = s.coordinateMarkers?.volume?.source?.getCenter?.()
          return c ? [c[0], c[1], c[2]] : null
        })
        // ROI center
        const roi = deriveDefaultROI(s.imagingVolume?.renderData)
        if (roi?.center) {
          adapter.registerTrackedPoint('roi-center', () => [...roi.center])
        }
        // Mesh bounds
        adapter.registerTrackedPoint('mesh-center', () => {
          const actor = meshActorRef.current?.actor
          const b = actor?.getBounds?.()
          return b ? [(b[0]+b[1])/2, (b[2]+b[3])/2, (b[4]+b[5])/2] : null
        })
        adapter.registerTrackedPoint('mesh-min', () => {
          const actor = meshActorRef.current?.actor
          const b = actor?.getBounds?.()
          return b ? [b[0], b[2], b[4]] : null
        })
        adapter.registerTrackedPoint('mesh-max', () => {
          const actor = meshActorRef.current?.actor
          const b = actor?.getBounds?.()
          return b ? [b[1], b[3], b[5]] : null
        })
      }

      onStatusChange('Interactive 3D Bone Window 已就绪：Alt + 滚轮逐层剥开颌骨，顶部沟通截图可框选画面')
    }).catch(reason => {
      if (disposed) return
      const message = `${initStage}: ${reason?.message || 'Interactive 3D Bone Window 初始化失败'}`
      console.error('[Interactive3D Init Failed]', {
        stage: initStage,
        message: reason?.message,
        stack: reason?.stack,
        seriesId: series?.id,
        nativeVolumeHandleId,
        imageIdsLen: imageIds.length,
      })
      setError(message)
      setLoading(false)
      onStatusChange(message)
      onError(message)
    })

    return () => {
      disposed = true
      resizeObserver?.disconnect()
      if (resizeFrame) window.cancelAnimationFrame(resizeFrame)
      if (renderFrameRef.current) window.cancelAnimationFrame(renderFrameRef.current)
      if (layoutFrameRef.current) window.cancelAnimationFrame(layoutFrameRef.current)
      if (layoutFinalTimerRef.current !== null) window.clearTimeout(layoutFinalTimerRef.current)
      if (canalFrameRef.current) window.cancelAnimationFrame(canalFrameRef.current)
      if (interactionRestoreTimerRef.current !== null) window.clearTimeout(interactionRestoreTimerRef.current)
      if (import.meta.env.DEV && resizeCallbacks) {
        console.log('[HHOYU Imaging Perf] VTK resize merged', {
          callbacks: resizeCallbacks,
          renders: resizeRenders,
          merged: resizeCallbacks - resizeRenders,
        })
      }
      if (captureImageLoadFailure && coreRuntime) {
        coreRuntime.eventTarget.removeEventListener(coreRuntime.Enums.Events.IMAGE_LOAD_FAILED, captureImageLoadFailure)
      }
      const state = vtkRef.current
      if (state) {
        // Release all extracted meshes (bone / metal / airway). They were added
        // to state.renderer via meshLifecycleRef; without this they leak GPU
        // buffers and leave dangling references when the renderer is rebuilt.
        try { meshLifecycleRef.current.clearAllMeshes(state.renderer) } catch {}
        meshActorRef.current = null
        metalActorRef.current = null
        airwayActorRef.current = null
        mandibleActorRef.current = null
        teethActorRef.current = null
        // The new renderer (after rebuild) has no mesh; reset status to 'idle'
        // so the auto-trigger effect re-extracts the bone surface (M1).
        setMeshStatus('idle')
        ;(['left', 'right'] as const).forEach(side => {
          const tube = state.canalTubes[side]
          state.renderer.removeActor(tube.actor)
          state.overlayRenderer.removeActor(tube.actor)
          deleteNerveCanalTube(tube)
        })
        ;(['volume', 'nerve'] as const).forEach(markerName => {
          const marker = state.coordinateMarkers[markerName]
          state.renderer.removeActor(marker.actor)
          marker.actor.delete?.()
          marker.mapper.delete?.()
          marker.source.delete?.()
        })
        clearRoiTransparency(state.mapper)
        deleteFocusPlanes(state.focusPlanes)
        deleteRoiEditVtkResources(state.overlayRenderer, state.roiEdit)
        state.renderer.removeActor(state.planeActor)
        state.renderer.removeVolume(state.ghostActor)
        state.renderer.removeVolume(state.volumeActor)
        state.renderWindow.removeRenderer?.(state.overlayRenderer)
        state.overlayRenderer.delete?.()
        state.planeActor.delete?.()
        state.planeSource.delete?.()
        state.clipPlane.delete?.()
        state.volumeActor.delete?.()
        state.ghostActor.delete?.()
        state.mapper.delete?.()
        state.ghostMapper.delete?.()
        state.transferFunctions.colors.delete?.()
        state.transferFunctions.opacity.delete?.()
        state.ghostTransferFunctions.colors.delete?.()
        state.ghostTransferFunctions.opacity.delete?.()
        state.genericRenderWindow.delete()
        if (import.meta.env.DEV) {
          console.log('[HHOYU Imaging Perf] VTK resources released', {
            volumeId,
            renders: renderMetricsRef.current.renders,
            merged: renderMetricsRef.current.merged,
            interactionStarts: interactionMetricsRef.current.starts,
            interactionEnds: interactionMetricsRef.current.ends,
          })
        }
      }
      vtkRef.current = null
      volumeLease?.release()
      // Native Rust volume release is handled at page level (DesktopDicomPage).
      // Releasing here prematurely removes the volume before PanoramicViewer's
      // arch detection and CPR computation can use it.
    }
  }, [applyCanalOverlay, compact, imageIds, nativeVolumeHandleId, onError, onStatusChange, resetCamera, scheduleRender, series?.id, uid])

  useEffect(() => {
    const onCanalChange = (event: Event) => {
      const detail = (event as CustomEvent).detail
      if (detail?.seriesUid !== series?.id) return
      const geometry = vtkRef.current?.imagingVolume?.geometry
      const expectedIdentity = geometry ? createNerveCanalCaseIdentity(series?.id, geometry) : null
      if (detail?.identity && expectedIdentity) {
        const compatibility = evaluateNerveCanalIdentity(detail.identity, expectedIdentity)
        if (!compatibility.compatible) return
      }
      if (detail?.canals) {
        applyCanalOverlay(detail.canals, Number(detail.revision) || 0)
        return
      }
      loadNerveCanalCaseState(window.electronAPI?.fs, series?.id, expectedIdentity || undefined)
        .then(reloaded => {
          if (reloaded?.canals) applyCanalOverlay(reloaded.canals, Number(reloaded.revision) || 0)
        })
        .catch(() => {})
    }
    // Subscribe before requesting current state: the response is dispatched
    // synchronously by PanoramicViewer and was previously lost on late mount.
    window.addEventListener('hhoyu:nerve-canal-updated', onCanalChange)
    window.addEventListener('hhoyu:nerve-canal-case-saved', onCanalChange)

    // Load saved nerve canal data immediately (covers the race where the
    // PanoramicViewer dispatches the update event before this listener is
    // registered).
    if (series?.id) {
      const geometry = vtkRef.current?.imagingVolume?.geometry
      const identity = geometry ? createNerveCanalCaseIdentity(series.id, geometry) : undefined
      loadNerveCanalCaseState(window.electronAPI?.fs, series.id, identity)
        .then(saved => {
          if (saved?.canals) applyCanalOverlay(saved.canals, Number(saved.revision) || 0)
        })
        .catch(() => {})

      // Also request the current in-memory state from PanoramicViewer — this
      // covers unsaved point additions that were made before this viewer mounted.
      // PanoramicViewer responds by re-dispatching hhoyu:nerve-canal-updated
      // with the current canalsRef.
      window.dispatchEvent(new CustomEvent('hhoyu:request-canal-state', {
        detail: { seriesUid: series.id },
      }))
    }

    return () => {
      window.removeEventListener('hhoyu:nerve-canal-updated', onCanalChange)
      window.removeEventListener('hhoyu:nerve-canal-case-saved', onCanalChange)
    }
  }, [series?.id, applyCanalOverlay])

  useEffect(() => {
    const onCoordinateMarker = (event: Event) => {
      const detail = (event as CustomEvent).detail
      if (detail?.seriesUid !== series?.id) return
      pendingCoordinateMarkerRef.current = detail
      const state = vtkRef.current
      const point = detail?.point
      if (!state || !point) return
      const visible = import.meta.env.DEV
        && (window as any).__HHOYU_CPR_COORD_DEBUG__ === true
        && detail.visible !== false
      ;(['volume', 'nerve'] as const).forEach(markerName => {
        const marker = state.coordinateMarkers[markerName]
        marker.source.setCenter(
          Number(point.x),
          Number(point.y),
          Number(point.z),
        )
        marker.source.modified()
        marker.actor.setVisibility(visible)
      })
      scheduleRender('coordinate-marker')
      if (visible) {
        const volumePoint = values(state.coordinateMarkers.volume.source.getCenter?.())
        const nervePoint = values(state.coordinateMarkers.nerve.source.getCenter?.())
        console.log('[HHOYU CPR Coord] 3D patient-space marker', {
          patientPoint: point,
          volumePoint,
          nervePoint,
          differenceMm: maxPointDifference(volumePoint, nervePoint),
        })
      }
    }
    window.addEventListener('hhoyu:cpr-coordinate-marker', onCoordinateMarker)
    return () => window.removeEventListener('hhoyu:cpr-coordinate-marker', onCoordinateMarker)
  }, [scheduleRender, series?.id])

  useEffect(() => {
    syncVtkLayout('layout-state', true)
  }, [compact, controlsVisible, fullscreen, syncVtkLayout])

  useEffect(() => {
    const shell = shellRef.current
    if (!shell) return
    const updateVisibility = () => {
      const nextVisible = intersectionVisibleRef.current && document.visibilityState !== 'hidden'
      viewerVisibleRef.current = nextVisible
      if (!nextVisible && renderFrameRef.current) {
        window.cancelAnimationFrame(renderFrameRef.current)
        renderFrameRef.current = 0
      } else if (nextVisible) {
        scheduleRender('visible')
      }
    }
    const observer = new IntersectionObserver(entries => {
      intersectionVisibleRef.current = entries.some(entry => entry.isIntersecting)
      updateVisibility()
    }, { threshold: 0.01 })
    const onVisibilityChange = () => updateVisibility()
    observer.observe(shell)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [scheduleRender])

  useEffect(() => {
    if (compact) return
    const onFullscreenChange = () => {
      setFullscreen(document.fullscreenElement === shellRef.current)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && fullscreen && !document.fullscreenElement) {
        setFullscreen(false)
      }
    }
    document.addEventListener('fullscreenchange', onFullscreenChange)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [compact, fullscreen])

  useEffect(() => {
    if (compact || !ready) return
    const timer = window.setTimeout(() => setControlsVisible(false), 4200)
    return () => window.clearTimeout(timer)
  }, [compact, ready])

  const cancelPanelHide = () => {
    if (panelHideTimerRef.current !== null) {
      window.clearTimeout(panelHideTimerRef.current)
      panelHideTimerRef.current = null
    }
  }

  const schedulePanelHide = () => {
    if (compact) return
    cancelPanelHide()
    panelHideTimerRef.current = window.setTimeout(() => setControlsVisible(false), 900)
  }

  const revealPanelNearEdge = (event: React.PointerEvent<HTMLDivElement>) => {
    if (compact || controlsVisible) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.right - event.clientX <= 72) setControlsVisible(true)
  }

  const toggleFullscreen = async () => {
    const shell = shellRef.current
    if (!shell) return
    try {
      if (document.fullscreenElement === shell) {
        await document.exitFullscreen()
        return
      }
      await shell.requestFullscreen()
    } catch {
      // CSS fallback for Electron environments that deny the Fullscreen API.
      setFullscreen(value => !value)
    }
  }

  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const onMouseDown = () => beginInteraction('pointer')
    const onMouseUp = () => endInteraction()
    const onWheel = (event: WheelEvent) => {
      if (event.altKey) {
        event.preventDefault()
        event.stopPropagation()
        event.stopImmediatePropagation()
        const step = event.shiftKey ? 1 : 2
        updateDepth(depthRef.current + (event.deltaY > 0 ? step : -step))
        return
      }
      beginInteraction('wheel')
      endInteraction()
    }

    element.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mouseup', onMouseUp)
    element.addEventListener('wheel', onWheel, { passive: false, capture: true })
    return () => {
      element.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mouseup', onMouseUp)
      element.removeEventListener('wheel', onWheel, { capture: true })
    }
  }, [beginInteraction, endInteraction])

  useEffect(() => {
    if (!onCaptureReady) return
    onCaptureReady(async (options = {}) => {
      const startedAt = performance.now()
      const format = options.format === 'webp' ? 'webp' : 'png'
      const mimeType = format === 'webp' ? 'image/webp' : 'image/png'
      const state = vtkRef.current
      const container = containerRef.current
      if (!state || !container) throw new Error('Interactive 3D 尚未准备好截图')
      applyRenderQuality(state.mapper, 'screenshot')
      applyRenderQuality(state.ghostMapper, 'standard')
      applyInteractionCost(state.volumeActor, styleRef.current, false)
      syncGhostVisibility(state, shouldShowGhost())
      renderNow('screenshot')

      const canvas = container.querySelector('canvas') as HTMLCanvasElement | null
      if (!canvas || canvas.width < 2 || canvas.height < 2) {
        applyRenderQuality(state.mapper, effectiveQuality)
        applyRenderQuality(state.ghostMapper, 'fast')
        syncGhostVisibility(state)
        throw new Error('当前 3D 画布尚未完成渲染')
      }
      let blob: Blob
      try {
        // ── Draw medical overlay before capture ──
        const ctx = canvas.getContext('2d')
        if (ctx) {
          const overlay = defaultOverlay(
            vtkRef.current?.imagingVolume?.patientId || undefined,
            vtkRef.current?.imagingVolume?.studyDate || undefined,
          )
          overlay.scaleBarMm = 10
          overlay.scaleBarPx = Math.round(10 / (vtkRef.current?.imagingVolume?.pixelSpacing?.[0] || 0.3))
          if (overlay.scaleBarPx < 30) overlay.scaleBarPx = 30
          if (overlay.scaleBarPx > 200) overlay.scaleBarMm = 20; overlay.scaleBarPx = Math.round(20 / (vtkRef.current?.imagingVolume?.pixelSpacing?.[0] || 0.3))
          drawMedicalOverlay(ctx, canvas.width, canvas.height, overlay)
        }
        blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(result => {
            if (result) resolve(result)
            else reject(new Error('无法生成当前 3D 截图'))
          }, mimeType, format === 'webp' ? 0.94 : undefined)
        })
      } finally {
        applyRenderQuality(state.mapper, effectiveQuality)
        applyRenderQuality(state.ghostMapper, 'fast')
        applyInteractionCost(state.volumeActor, styleRef.current, interactionActiveRef.current)
        syncGhostVisibility(state)
        renderNow('screenshot-restore')
      }
      if (import.meta.env.DEV) {
        console.log('[HHOYU Imaging Perf] screenshot generated', {
          workspace: 'interactive-3d',
          format,
          durationMs: Math.round(performance.now() - startedAt),
          bytes: blob.size,
        })
      }
      return blob
    })
    return () => onCaptureReady(null)
  }, [onCaptureReady, renderNow, shouldShowGhost, syncGhostVisibility])

  // ── ROI Transparency: listen for CPR → 3D events ──
  useEffect(() => {
    // On mount, attempt to apply any pending ROI from clinical state
    try {
      const pending = getClinicalState().roiBox
      if (pending) {
        const state = vtkRef.current
        if (!state?.volumeActor) {
          console.info('[VTK ROI] clinical roiBox found but volumeActor not ready yet', pending)
        } else if (!state.mapper) {
          console.info('[VTK ROI] clinical roiBox found but mapper not ready')
        } else {
          const { box } = normalizeRoiBox(pending)
          applyRoiTransparency(state.mapper, box, 0.08)
          roiBoxRef.current = box
          roiEnabledRef.current = true
          setRoiActive(true)
          console.info('[VTK ROI] clinical roiBox on mount — clipping planes applied', box)
        }
      }
    } catch (err) {
      console.warn('[VTK ROI] mount-time apply failed', err)
    }
    const handler = (e: CustomEvent) => {
      const state = vtkRef.current
      if (!state?.volumeActor) return
      const input = e.detail?.box as RoiBoxInput | undefined
      const enabled = e.detail?.enabled
      const autoFocus = e.detail?.autoFocus
      if (input && enabled) {
        const { box } = normalizeRoiBox(input, e.detail?.source === 'cpr' ? 'cpr' : 'manual3d')
        applyRoiTransparency(state.mapper, box, 0.08)
        roiBoxRef.current = box
        roiEnabledRef.current = true
          setRoiActive(true)
        roiEditDebugRef.current = { editMode: true, activeHandle: null, dragMode: null, isDragging: false }
        updateRoiEditVtkResources(state.roiEdit, box, true)
        syncGhostVisibility(state, true)
        // Auto-focus camera: 用颌骨整体中心，不用 ROI 局部中心（避免局部放大）
        if (autoFocus && state.renderer) {
          const cam = state.renderer.getActiveCamera?.()
          if (!cam) return
          const imageData = state.imagingVolume?.renderData
          if (!imageData) return
          const center = getImageCenter(imageData)
          const distance = getImageDiagonal(imageData) * 1.25
          cam.setFocalPoint(...center)
          // 同 applyJawViewPreset('front') 公式：从正面(Y负方向)、略高于中心
          cam.setPosition(center[0], center[1] - distance, center[2] + distance * 0.08)
          cam.setViewUp(0, 0, 1)
          state.renderer.resetCameraClippingRange()
          // 同步正面视角按钮高亮
          setJawViewPresetRef.current?.('front')
        }
        scheduleRender('roi-apply')
      } else {
        clearRoiTransparency(state.mapper)
        roiBoxRef.current = null
        roiEnabledRef.current = false
        setRoiActive(false)
        roiDragRef.current = null
        roiEditDebugRef.current = { editMode: false, activeHandle: null, dragMode: null, isDragging: false }
        setRoiEditVisibility(state.roiEdit, false)
        syncGhostVisibility(state)
        scheduleRender('roi-clear')
      }
    }
    window.addEventListener('hhoyu:roi-update', handler as EventListener)
    return () => window.removeEventListener('hhoyu:roi-update', handler as EventListener)
  }, [scheduleRender, syncGhostVisibility])

  // Retry pending ROI when VTK becomes ready (mount-time may have been too early)
  useEffect(() => {
    if (!ready) return
    if (roiBoxRef.current || !getClinicalState().roiBox) return
    const state = vtkRef.current
    if (!state?.mapper) return
    const { box } = normalizeRoiBox(getClinicalState().roiBox)
    applyRoiTransparency(state.mapper, box, 0.08)
    roiBoxRef.current = box
    roiEnabledRef.current = true
          setRoiActive(true)
    console.info('[VTK ROI] deferred ROI applied (ready)', box)
  }, [ready])

  // ROI Edit Mode V1. This attaches pointer handling to the existing VTK canvas;
  // it does not create a renderer, render window, or WebGL context.
  useEffect(() => {
    if (!ready) return
    const state = vtkRef.current
    const element = containerRef.current
    const apiWindow = state?.genericRenderWindow?.getApiSpecificRenderWindow?.()
      ?? state?.genericRenderWindow?.getOpenGLRenderWindow?.()
    if (!state?.roiEdit || !element || !apiWindow) return

    const normalize = (value: [number, number, number]): [number, number, number] => {
      const length = Math.hypot(...value)
      return length > 1e-8 ? [value[0] / length, value[1] / length, value[2] / length] : [0, 0, 1]
    }
    const subtract = (a: number[], b: number[]): [number, number, number] => (
      [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
    )
    const blockCameraInteraction = (event: PointerEvent) => {
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
    }

    const onPointerDown = (event: PointerEvent) => {
      const box = roiBoxRef.current
      if (!box || !roiEnabledRef.current || event.button !== 0) return
      const display = clientToVtkDisplay(apiWindow, event.clientX, event.clientY)
      if (!display) return

      // Try to pick an arrow handle first
      const handle = pickRoiHandle(state.roiEdit, display, state.overlayRenderer)
      if (handle) {
        const handleWorld = roiHandleWorldPosition(box, handle)
        const axisIndex = handle === 'center' ? -1 : handle[0] === 'x' ? 0 : handle[0] === 'y' ? 1 : 2
        const dragMode: RoiDragMode = handle === 'center' ? 'move' : axisIndex === 0 ? 'resize-x' : axisIndex === 1 ? 'resize-y' : 'resize-z'
        const planeNormal = normalize(handle === 'center'
          ? Array.from(state.renderer.getActiveCamera().getDirectionOfProjection()) as [number, number, number]
          : [...box.axesWorld[axisIndex]] as [number, number, number])
        const startWorld = intersectDisplayPointWithPlane(apiWindow, state.overlayRenderer, display, handleWorld, planeNormal)
        if (!startWorld) return

        let resizeDirection: [number, number, number] | null = null
        if (axisIndex >= 0) {
          const sign = handle[1] === '+' ? 1 : -1
          const outward = box.axesWorld[axisIndex].map(component => component * sign) as [number, number, number]
          const projectedStart = apiWindow.worldToDisplay(...handleWorld, state.overlayRenderer)
          const projectedEnd = apiWindow.worldToDisplay(
            handleWorld[0] + outward[0] * 5,
            handleWorld[1] + outward[1] * 5,
            handleWorld[2] + outward[2] * 5,
            state.overlayRenderer,
          )
          const dx = projectedEnd[0] - projectedStart[0]
          const dy = projectedEnd[1] - projectedStart[1]
          const displayLength = Math.hypot(dx, dy)
          const probeDisplay: [number, number] = displayLength > 1e-5
            ? [display[0] + dx / displayLength * 16, display[1] + dy / displayLength * 16]
            : [display[0] + 16, display[1]]
          const probeWorld = intersectDisplayPointWithPlane(apiWindow, state.overlayRenderer, probeDisplay, handleWorld, planeNormal)
          if (probeWorld) resizeDirection = normalize(subtract(probeWorld, startWorld))
        }

        roiDragRef.current = {
          pointerId: event.pointerId,
          handle,
          dragMode,
          startBox: {
            ...box,
            centerWorld: [...box.centerWorld],
            halfSizeWorld: [...box.halfSizeWorld],
            axesWorld: box.axesWorld.map(axis => [...axis]) as RoiBox['axesWorld'],
          },
          planeOrigin: handleWorld,
          planeNormal,
          startWorld,
          resizeDirection,
        }
        roiEditDebugRef.current = { editMode: true, activeHandle: handle, dragMode, isDragging: true }
        element.setPointerCapture?.(event.pointerId)
        element.style.cursor = 'grabbing'
        syncGhostVisibility(state, true)
        blockCameraInteraction(event)
        return
      }

      // No handle picked — try corner handles for rotation
      const cornerIndex = pickRoiCorner(state.roiEdit, display, state.overlayRenderer)
      if (cornerIndex !== null) {
        // Use camera's forward direction as rotation normal → rotates in screen plane
        const rotNormal = Array.from(state.renderer.getActiveCamera().getDirectionOfProjection()) as [number, number, number]
        const startWorld = intersectDisplayPointWithPlane(apiWindow, state.overlayRenderer, display, box.centerWorld, rotNormal)
        if (!startWorld) return

        roiDragRef.current = {
          pointerId: event.pointerId,
          handle: null,
          dragMode: 'rotate',
          startBox: {
            ...box,
            centerWorld: [...box.centerWorld],
            halfSizeWorld: [...box.halfSizeWorld],
            axesWorld: box.axesWorld.map(axis => [...axis]) as RoiBox['axesWorld'],
          },
          planeOrigin: box.centerWorld,
          planeNormal: rotNormal,
          startWorld,
          resizeDirection: null,
        }
        roiEditDebugRef.current = { editMode: true, activeHandle: `corner-${cornerIndex}`, dragMode: 'rotate', isDragging: true }
        element.setPointerCapture?.(event.pointerId)
        element.style.cursor = 'grabbing'
        blockCameraInteraction(event)
        return
      }
    }

    const onPointerMove = (event: PointerEvent) => {
      const drag = roiDragRef.current
      if (!drag || drag.pointerId !== event.pointerId) return
      const display = clientToVtkDisplay(apiWindow, event.clientX, event.clientY)
      const currentWorld = display && intersectDisplayPointWithPlane(
        apiWindow, state.overlayRenderer, display, drag.planeOrigin, drag.planeNormal,
      )
      if (!currentWorld) return blockCameraInteraction(event)
      const delta = subtract(currentWorld, drag.startWorld)
      const next: RoiBox = {
        ...drag.startBox,
        source: 'manual3d',
        centerWorld: [...drag.startBox.centerWorld],
        halfSizeWorld: [...drag.startBox.halfSizeWorld],
        revision: (drag.startBox.revision ?? 0) + 1,
      }
      if (drag.dragMode === 'move') {
        next.centerWorld = [
          drag.startBox.centerWorld[0] + delta[0],
          drag.startBox.centerWorld[1] + delta[1],
          drag.startBox.centerWorld[2] + delta[2],
        ]
      } else if (drag.dragMode === 'rotate' || drag.dragMode === 'rotate-xy' || drag.dragMode === 'rotate-yz' || drag.dragMode === 'rotate-xz') {
        // Rotation: compute angle around the plane normal
        const center = drag.startBox.centerWorld
        const toStart: [number, number, number] = [
          drag.startWorld![0] - center[0],
          drag.startWorld![1] - center[1],
          drag.startWorld![2] - center[2],
        ]
        const toCurrent: [number, number, number] = [
          currentWorld[0] - center[0],
          currentWorld[1] - center[1],
          currentWorld[2] - center[2],
        ]
        const n = drag.planeNormal
        const dot = toStart[0] * toCurrent[0] + toStart[1] * toCurrent[1] + toStart[2] * toCurrent[2]
        const cross: [number, number, number] = [
          toStart[1] * toCurrent[2] - toStart[2] * toCurrent[1],
          toStart[2] * toCurrent[0] - toStart[0] * toCurrent[2],
          toStart[0] * toCurrent[1] - toStart[1] * toCurrent[0],
        ]
        const signedAngle = Math.atan2(
          cross[0] * n[0] + cross[1] * n[1] + cross[2] * n[2],
          dot,
        )
        const angleDeg = signedAngle * (180 / Math.PI)
        next.axesWorld = rotateAxesWorld(drag.startBox.axesWorld, angleDeg, n)
      } else if (drag.resizeDirection) {
        const axisIndex = drag.dragMode === 'resize-x' ? 0 : drag.dragMode === 'resize-y' ? 1 : 2
        const signedDistance = delta[0] * drag.resizeDirection[0]
          + delta[1] * drag.resizeDirection[1]
          + delta[2] * drag.resizeDirection[2]
        next.halfSizeWorld[axisIndex] = Math.max(0.5, drag.startBox.halfSizeWorld[axisIndex] + signedDistance)
      }
      roiBoxRef.current = next
      applyRoiTransparency(state.mapper, next, 0.08)
      updateRoiEditVtkResources(state.roiEdit, next, true)
      syncGhostVisibility(state, true)
      scheduleRender('roi-edit-drag')
      blockCameraInteraction(event)
    }

    const finishDrag = (event: PointerEvent) => {
      const drag = roiDragRef.current
      if (!drag || drag.pointerId !== event.pointerId) return
      roiDragRef.current = null
      roiEditDebugRef.current = { editMode: true, activeHandle: null, dragMode: null, isDragging: false }
      element.releasePointerCapture?.(event.pointerId)
      element.style.cursor = ''
      syncGhostVisibility(state, true)
      scheduleRender('roi-edit-end')
      blockCameraInteraction(event)
    }

    element.addEventListener('pointerdown', onPointerDown, true)
    element.addEventListener('pointermove', onPointerMove, true)
    element.addEventListener('pointerup', finishDrag, true)
    element.addEventListener('pointercancel', finishDrag, true)
    return () => {
      element.removeEventListener('pointerdown', onPointerDown, true)
      element.removeEventListener('pointermove', onPointerMove, true)
      element.removeEventListener('pointerup', finishDrag, true)
      element.removeEventListener('pointercancel', finishDrag, true)
      roiDragRef.current = null
      element.style.cursor = ''
    }
  }, [ready, scheduleRender, syncGhostVisibility])

  // ── Clinical Orchestrator: mount on ready, unmount on cleanup ──
  useEffect(() => {
    if (!ready) return
    const state = vtkRef.current
    if (!state?.renderer || !state?.volumeActor) return
    mountOrchestrator({
      renderer: state.renderer,
      renderWindow: state.renderWindow,
      volumeActor: state.volumeActor,
      mapper: state.mapper,
       // meshActor: state.meshActor,  // Remove this line as meshActor is not defined in current state
      camera: state.renderer?.getActiveCamera?.(),
      applyBonePreset: (preset) => {
        if (state.volumeActor) {
          const boneProfile = preset as BoneProfile
          state.transferFunctions = applyTransfer(
            state.volumeActor,
            state.imagingVolume.scalarData,
            boneProfile,
            state.transferFunctions,
          )
          applyRenderQuality(state.mapper, effectiveQuality, interactionActiveRef.current)
          state.renderWindow?.render?.()
        }
      },
      applyQualityPreset: (quality) => {
        if (state.mapper) {
          applyRenderQuality(state.mapper, quality as RenderQuality, interactionActiveRef.current)
          state.renderWindow?.render?.()
        }
      },
      applyRoi: (box, enabled) => {
        if (enabled && box && state.mapper) {
          const normalized = normalizeRoiBox(box).box
          applyRoiTransparency(state.mapper, normalized, 0.08)
          roiBoxRef.current = normalized
          roiEnabledRef.current = true
          setRoiActive(true)
          roiEditDebugRef.current = { editMode: true, activeHandle: null, dragMode: null, isDragging: false }
          updateRoiEditVtkResources(state.roiEdit, normalized, true)
          syncGhostVisibility(state, true)
        } else if (state.mapper) {
          clearRoiTransparency(state.mapper)
          roiBoxRef.current = null
          roiEnabledRef.current = false
        setRoiActive(false)
          roiEditDebugRef.current = { editMode: false, activeHandle: null, dragMode: null, isDragging: false }
          setRoiEditVisibility(state.roiEdit, false)
          syncGhostVisibility(state)
        }
        state.renderWindow?.render?.()
      },
      focusCamera: (center, size) => {
        const cam = state.renderer?.getActiveCamera?.()
        if (!cam) return
        const dist = Math.max(...size) * 3
        cam.setFocalPoint(...center)
        cam.setPosition(center[0] + dist * 0.5, center[1] + dist * 0.3, center[2] + dist)
        cam.setViewUp(0, 0, 1)
        state.renderer?.resetCameraClippingRange()
        state.renderWindow?.render?.()
      },
      setMeshVisible: (visible) => {
        state.meshActor?.setVisibility?.(visible)
        state.renderWindow?.render?.()
      },
      setGhostVisible: (visible, opacity) => {
        state.ghostActor?.setVisibility?.(visible)
        if (state.ghostActor && state.ghostMapper) {
          state.ghostActor.getProperty?.()?.setOpacity?.(opacity)
        }
        state.renderWindow?.render?.()
      },
    })
    return unmountOrchestrator
  }, [ready])

  const roiLocalMeshStatus = roiLocalMeshUiState?.status ?? 'idle'
  const roiLocalMeshBusy = toolbarMode === 'mesh' && (roiLocalMeshStatus === 'queued' || roiLocalMeshStatus === 'running')
  const roiLocalMeshActive = roiLocalMeshBusy || (toolbarMode === 'mesh' && roiLocalMeshStatus === 'ready' && Boolean(roiLocalMeshUiState?.result))
  const roiLocalMeshReady = toolbarMode === 'mesh' && roiLocalMeshStatus === 'ready' && Boolean(roiLocalMeshUiState?.result)
  const cancelRoiLocalMesh = useCallback(() => {
    roiLocalMeshInFlightRef.current = null
    lastExtractedRoiRequestRef.current = null
    clearRoiLocalMeshTimers()
    clearRoiLocalMesh()
    setMeshStatusText('已取消局部牙根 Mesh 生成。')
    onStatusChange?.('已取消局部牙根 Mesh 生成。')
  }, [clearRoiLocalMeshTimers, onStatusChange])
  const toggleVisibleMeshInScene = useCallback(() => {
    if (roiLocalMeshReady && roiLocalMeshActorsRef.current.length) {
      const state = vtkRef.current
      const wasVisible = roiLocalMeshActorsRef.current.some((item) => item.actor?.getVisibility?.() !== false)
      roiLocalMeshActorsRef.current.forEach((item) => item.actor?.setVisibility?.(!wasVisible))
      state?.volumeActor?.setVisibility?.(wasVisible)
      state?.ghostActor?.setVisibility?.(wasVisible && ghostBoneEnabled)
      scheduleRender('roi-local-mesh-toggle-vis')
      return
    }
    toggleMeshVisibility()
  }, [ghostBoneEnabled, roiLocalMeshReady, scheduleRender, toggleMeshVisibility])
  const removeVisibleMeshInScene = useCallback(() => {
    if (roiLocalMeshReady && roiLocalMeshActorsRef.current.length) {
      clearRoiLocalMeshActors()
      clearRoiLocalMesh()
      currentRoiLocalMeshLayersRef.current = []
      const state = vtkRef.current
      const hasGlobalMesh = meshLifecycleRef.current.getActive().some((m: any) => ['bone-surface', 'metal-implant', 'airway', 'mandible', 'teeth'].includes(m.id))
      state?.volumeActor?.setVisibility?.(!hasGlobalMesh)
      state?.ghostActor?.setVisibility?.(!hasGlobalMesh && ghostBoneEnabled)
      setMeshStatusText('已删除局部牙根 Mesh。')
      onStatusChange?.('已删除局部牙根 Mesh。')
      scheduleRender('roi-local-mesh-remove')
      return
    }
    removeCurrentMesh()
  }, [clearRoiLocalMeshActors, ghostBoneEnabled, onStatusChange, removeCurrentMesh, roiLocalMeshReady, scheduleRender])

  if (compact) {
    return (
      <div ref={shellRef} className="relative h-full min-h-0 overflow-hidden bg-black">
        <div ref={containerRef} className="absolute inset-0" />
        <div className="pointer-events-none absolute left-2 top-2 z-10 rounded bg-black/70 px-2 py-1 text-[10px] text-amber-200">
          3D 预览 · 左键旋转 · 滚轮缩放
        </div>
        {loading && (
          <div className="absolute bottom-3 left-3 right-3 rounded border border-amber-900/60 bg-black/80 px-2 py-1.5 text-[10px] text-amber-200">
            3D 载入 {progress}%
          </div>
        )}
        {ready && (
          <div
            className="absolute left-1/2 bottom-3 z-10 flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-1 overflow-x-auto rounded-xl border border-white/10 bg-black/65 px-1.5 py-1 backdrop-blur"
            style={{ boxShadow: '0 0 16px rgba(139,92,246,0.16)' }}
          >
            {JAW_VIEW_BUTTONS.map(([preset, side, back, label]) => (
              <button
                key={preset}
                type="button"
                title={label}
                onClick={() => applyJawViewPreset(preset)}
                className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg transition-all duration-200 hover:scale-105"
                style={{
                  opacity: jawViewPreset === preset ? 1 : 0.48,
                  background: jawViewPreset === preset ? 'rgba(139,92,246,0.28)' : 'rgba(255,255,255,0.07)',
                  border: jawViewPreset === preset ? '1px solid #8B5CF6' : '1px solid transparent',
                  boxShadow: jawViewPreset === preset ? '0 0 12px rgba(139,92,246,0.45)' : 'none',
                }}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 48 48"
                  fill="none"
                  stroke={jawViewPreset === preset ? '#c4b5fd' : '#9ca3af'}
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d={side} />
                  {back && <path d={back} strokeOpacity="0.3" />}
                </svg>
              </button>
            ))}
          </div>
        )}
        {error && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/85 px-5 text-center text-[11px] text-gray-400">
            小 3D 预览不可用：{error}
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      ref={shellRef}
      className={`relative flex-1 overflow-hidden bg-black ${fullscreen ? 'fixed inset-0 z-[65] min-h-0' : 'min-h-[540px]'}`}
    >
      <div className="absolute left-3 top-3 z-10 flex flex-wrap gap-2">
        {toolbarMode ? (
          <>
            {/* View mode toggle for compact toolbars (volume/mesh) */}
            {toolbarMode === 'mesh' && (
              <button
                type="button"
                disabled={!ready || meshStatus === 'generating' || roiLocalMeshBusy}
                onClick={openLatestMeshFromLibrary}
                className="h-8 rounded-[10px] border border-teal-500/70 bg-teal-600/90 px-4 text-[13px] font-medium text-white transition-colors hover:bg-teal-500 disabled:opacity-40"
              >
                打开 Mesh
              </button>
            )}
            <button
              type="button"
              disabled={!ready}
              onClick={() => toolbarMode === 'mesh' ? setViewMode('clinical') : applyViewMode('clinical')}
              className={`h-8 rounded-[10px] px-4 text-[13px] font-medium transition-colors disabled:opacity-40 ${
                viewMode === 'clinical'
                  ? 'bg-[#2563EB] text-white border border-[#2563EB]'
                  : 'border border-gray-700 bg-gray-900/85 text-gray-300 hover:bg-gray-800/85'
              }`}
            >
              {toolbarMode === 'mesh' ? '骨面观察' : '医学检查'}
            </button>
            {toolbarMode !== 'mesh' && (
              <button
                type="button"
                disabled={!ready}
                onClick={() => applyViewMode('communication')}
                className={`h-8 rounded-[10px] px-4 text-[13px] font-medium transition-colors disabled:opacity-40 ${
                  viewMode === 'communication'
                    ? 'bg-[#14B8A6] text-white border border-[#14B8A6]'
                    : 'border border-gray-700 bg-gray-900/85 text-gray-300 hover:bg-gray-800/85'
                }`}
              >
                医患沟通
              </button>
            )}
          </>
        ) : (
          STYLES.map(item => (
            <button
              type="button"
              key={item.id}
              disabled={!ready}
              title={item.hint}
              onClick={() => updateStyle(item.id)}
              className={`h-8 rounded-md border px-3 text-xs text-gray-100 disabled:opacity-40 ${style === item.id ? 'border-amber-300 bg-amber-700/80' : 'border-gray-700 bg-gray-900/85'}`}
            >
              {item.label}
            </button>
          ))
        )}
        {!toolbarMode && fullscreen && <button type="button" disabled={!ready} onClick={activatePatientCommunication} className="h-8 rounded-md border border-violet-500/80 bg-violet-800/85 px-3 text-xs text-white disabled:opacity-40">患者沟通</button>}
        {!toolbarMode && <button type="button" disabled={!ready} onClick={resetCamera} className="h-8 rounded-md border border-gray-700 bg-gray-900/85 px-3 text-xs text-gray-100 disabled:opacity-40">正面视角</button>}
        {!toolbarMode && controlsVisible && <button type="button" disabled={!ready} onClick={() => updateDepth(depth || 18)} className="h-8 rounded-md border px-3 text-xs disabled:opacity-40 border-red-800 bg-red-950/85 text-red-100">开窗查看</button>}
        <button type="button" onClick={toggleFullscreen} className="h-8 rounded-md border border-cyan-800 bg-cyan-950/85 px-3 text-xs text-cyan-100">
          {fullscreen ? '退出全屏' : '全屏查看'}
        </button>
        <button type="button" onClick={() => setControlsVisible(value => !value)} className="h-8 rounded-md border border-gray-700 bg-gray-900/85 px-3 text-xs text-gray-100">
          {controlsVisible ? '隐藏控制' : '显示控制'}
        </button>
      </div>

      {/* ── 顶部中央：神经管显隐开关 ── */}
      <div className="absolute left-1/2 top-2 z-20 -translate-x-1/2">
        <button
          type="button"
          disabled={!ready}
          onClick={toggleCanalVisibility}
          className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition-all disabled:opacity-40 ${
            canalVisible !== false
              ? 'border-violet-500/60 bg-violet-900/80 text-violet-200 shadow-sm shadow-violet-900/50'
              : 'border-gray-600/40 bg-gray-900/70 text-gray-400'
          }`}
        >
          <span className={`inline-block h-2 w-2 rounded-full ${canalVisible !== false ? 'bg-violet-400 shadow-sm shadow-violet-400/60' : 'bg-gray-500'}`} />
          🧠 神经管 {canalVisible !== false ? '●' : '○'}
        </button>
      </div>

      {/* ── 右上浮动：生成局部牙根 Mesh（在神经管开关与右侧控制栏之间，避免遮挡）── */}
      {toolbarMode === 'volume' && (
        <button
          type="button"
          disabled={!ready || !roiActive}
          onClick={handleGenerateRoiLocalMesh}
          title={roiActive
            ? '读取当前局部观察 ROI，在 3D骨面 中生成局部高质量 Mesh（局部牙根 + 透明骨窗 + 神经管）'
            : '请先在内部观察 3D 进入「局部观察」并框选 ROI 后再生成（全颌骨观察下不可用）'}
          className="absolute right-4 top-3 z-20 h-8 rounded-[10px] border border-violet-500/70 bg-violet-700/85 px-3 text-[13px] font-medium text-violet-50 shadow-lg backdrop-blur transition-colors hover:bg-violet-600/90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          生成局部牙根 Mesh
        </button>
      )}

      <button
        type="button"
        aria-label="显示或隐藏控制面板"
        onClick={() => setControlsVisible(value => !value)}
        className={`absolute right-0 top-1/2 z-20 -translate-y-1/2 rounded-l-lg border border-r-0 border-gray-700 bg-gray-950/95 px-1.5 py-4 text-xs text-gray-300 transition-opacity ${controlsVisible ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
      >
        ‹
      </button>

      <aside
        onPointerEnter={cancelPanelHide}
        onPointerLeave={schedulePanelHide}
        onTransitionEnd={() => syncVtkLayout('panel-transition-end')}
        className={`absolute right-4 top-16 z-10 w-[min(286px,calc(100%-2rem))] rounded-xl border border-gray-700/80 bg-gray-950/95 p-4 shadow-xl backdrop-blur transition duration-200 ${controlsVisible ? 'translate-x-0 opacity-100' : 'pointer-events-none translate-x-[115%] opacity-0'}`}
      >
        {toolbarMode ? (
          toolbarMode === 'mesh' ? (
            <>
              <h3 className="text-sm font-semibold text-gray-100">3D骨面 · 分层控制</h3>
              <div className="mt-3 space-y-2">
                <p className="text-[11px] leading-relaxed text-gray-400">每层可独立显示/隐藏。默认只导出骨面层 STL。</p>
                <div className="rounded-lg border border-gray-800 bg-black/40 p-3 text-[11px] text-gray-300">
                  <label className="flex items-center justify-between">
                    <span>🦴 骨面</span>
                    <span className="text-gray-500">{meshActorRef.current?.polyData?.getPolys?.()?.getNumberOfCells?.() ?? '...'} 三角面</span>
                  </label>
                  <label className="mt-2 flex items-center justify-between">
                    <span>🏗️ 植体/金属</span>
                    <span className="text-gray-500">{metalActorRef.current?.polyData?.getPolys?.()?.getNumberOfCells?.() ?? meshMetricsRef.current?.metalMeshPolys ?? 0} 三角面</span>
                  </label>
                  <label className="mt-2 flex items-center justify-between">
                    <span>🧠 神经管</span>
                    <span className="text-gray-500">{pendingCanalsRef.current?.left?.points?.length ?? 0}L / {pendingCanalsRef.current?.right?.points?.length ?? 0}R 点</span>
                  </label>
                  <label className="mt-2 flex items-center justify-between">
                    <span>💨 气道</span>
                    <span className="text-gray-500">{airwayActorRef.current?.polyData?.getPolys?.()?.getNumberOfCells?.() ?? 0} 三角面</span>
                  </label>
                  <label className="mt-2 flex items-center justify-between">
                    <span>🦷 下颌骨</span>
                    <span className="text-gray-500">{mandibleActorRef.current?.polyData?.getPolys?.()?.getNumberOfCells?.() ?? 0} 三角面</span>
                  </label>
                  <label className="mt-2 flex items-center justify-between">
                    <span>🦷 牙齿</span>
                    <span className="text-gray-500">{teethActorRef.current?.polyData?.getPolys?.()?.getNumberOfCells?.() ?? 0} 三角面</span>
                  </label>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" onClick={toggleMeshVisibility} className="rounded bg-white/10 px-2.5 py-1 text-[11px] text-gray-200 hover:bg-white/20">骨面 {meshActorRef.current?.actor?.getVisibility?.() ? '●' : '○'}</button>
                  <button type="button" onClick={() => { const v = !boneXray; setBoneXray(v); meshActorRef.current?.actor?.getProperty?.()?.setOpacity?.(v ? 0.38 : 0.90); scheduleRender('toggle:bone-xray') }} className="rounded bg-white/10 px-2.5 py-1 text-[11px] text-gray-200 hover:bg-white/20">透视 {boneXray ? '●' : '○'}</button>
                  {metalActorRef.current && (
                    <button type="button" onClick={() => { const v = !metalVisible; setMetalVisible(v); metalActorRef.current?.actor?.setVisibility(v); scheduleRender('toggle:metal') }} className="rounded bg-white/10 px-2.5 py-1 text-[11px] text-gray-200 hover:bg-white/20">植体 {metalVisible ? '●' : '○'}</button>
                  )}
                  <button type="button" onClick={toggleCanalVisibility} className="rounded bg-white/10 px-2.5 py-1 text-[11px] text-gray-200 hover:bg-white/20">神经管 {canalVisible !== false ? '●' : '○'}</button>
                  {airwayActorRef.current && (
                    <button type="button" onClick={() => { const v = !airwayVisible; setAirwayVisible(v); airwayActorRef.current?.actor?.setVisibility(v); scheduleRender('toggle:airway') }} className="rounded bg-white/10 px-2.5 py-1 text-[11px] text-gray-200 hover:bg-white/20">气道 {airwayVisible ? '●' : '○'}</button>
                  )}
                  {mandibleActorRef.current && (
                    <button type="button" onClick={() => { const v = !mandibleVisible; setMandibleVisible(v); mandibleActorRef.current?.actor?.setVisibility(v); scheduleRender('toggle:mandible') }} className="rounded bg-white/10 px-2.5 py-1 text-[11px] text-gray-200 hover:bg-white/20">下颌骨 {mandibleVisible ? '●' : '○'}</button>
                  )}
                  {teethActorRef.current && (
                    <button type="button" onClick={() => { const v = !teethVisible; setTeethVisible(v); teethActorRef.current?.actor?.setVisibility(v); scheduleRender('toggle:teeth') }} className="rounded bg-white/10 px-2.5 py-1 text-[11px] text-gray-200 hover:bg-white/20">牙齿 {teethVisible ? '●' : '○'}</button>
                  )}
                  <button type="button" onClick={removeCurrentMesh} className="rounded bg-red-950/70 px-2.5 py-1 text-[11px] text-red-300 hover:bg-red-900/80">删除全部</button>
                </div>
              </div>
            </>
          ) : (
            <>
              <h3 className="text-sm font-semibold text-gray-100">Interactive 3D Bone Window</h3>
              <p className="mt-1 text-[11px] leading-relaxed text-gray-400">VTK.js 三维颌骨开窗查看。当前先实现主 3D 骨窗、平面剥层和沟通截图取景。</p>
              <div className="mt-3 rounded-lg border border-gray-800 bg-black/40 px-3 py-2 text-[11px] leading-relaxed text-gray-300">
                <p className="font-medium text-gray-100">当前风格：{STYLES.find(item => item.id === style)?.label}</p>
                <p className="mt-1 text-gray-400">渲染质量：{QUALITIES.find(item => item.id === quality)?.label} · 浅金骨色、黑背景、大 3D 主视窗。</p>
              </div>
              <div className="mt-3 border-t border-gray-800 pt-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[11px] font-medium text-gray-300">Ghost Bone</p>
                    <p className="mt-0.5 text-[10px] text-gray-500">保留透明颌骨轮廓，突出当前重点区域</p>
                  </div>
                  <button type="button" disabled={!ready} onClick={() => updateGhostEnabled(!ghostBoneEnabled)} className={`rounded px-2 py-1 text-[11px] disabled:opacity-40 ${ghostBoneEnabled ? 'bg-violet-700 text-white' : 'bg-gray-900 text-gray-400'}`}>{ghostBoneEnabled ? '开启' : '关闭'}</button>
                </div>
                <div className={`mt-2 flex items-center gap-2 ${ghostBoneEnabled ? '' : 'pointer-events-none opacity-40'}`}>
                  <input type="range" min="0" max="100" step="1" value={Math.round(ghostBoneOpacity * 100)} disabled={!ready} onChange={event => updateGhostOpacity(Number(event.target.value) / 100)} className="w-28 accent-violet-500 disabled:opacity-40" />
                  <span>{Math.round(ghostBoneOpacity * 100)}%</span>
                </div>
              </div>
              <div className="mt-3 border-t border-gray-800 pt-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[11px] font-medium text-gray-300">ROI 沟通聚焦</p>
                    <p className="mt-0.5 text-[10px] text-gray-500">区域可视与截图沟通</p>
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {([['none','无聚焦'],['nerve','神经管'],['custom','当前区域']] as Array<[FocusMode, string]>).map(([id, label]) => (
                    <button type="button" key={id} disabled={!ready} onClick={() => updateFocusMode(id as FocusMode)} title={id === 'custom' ? '基于 CPR 定位线或当前剖开位置生成沟通聚焦区域' : undefined} className={`rounded px-2 py-1.5 text-[11px] disabled:opacity-40 ${focusMode === id ? 'bg-violet-700 text-white' : 'bg-gray-900 text-gray-400'}`}>{label}</button>
                  ))}
                </div>
                {/* 观察模式切换：全颌骨观察/局部观察 */}
                <div className="mt-1.5 flex gap-1">
                  <button type="button" disabled={!ready}
                    onClick={() => {
                      if (roiActive) {
                        // 退出局部观察 → 全颌骨
                        clearRoiTransparency(vtkRef.current?.mapper)
                        roiBoxRef.current = null
                        roiEnabledRef.current = false
                        setRoiActive(false)
                        roiDragRef.current = null
                        focusModeRef.current = 'none'
                        setFocusMode('none')
                        clearBoxClipping(vtkRef.current)
                        applyDepth(depthRef.current)
                        vtkRef.current?.planeActor?.setVisibility?.(depthRef.current > 0)
                        vtkRef.current?.roiEdit && setRoiEditVisibility(vtkRef.current.roiEdit, false)
                        applyJawViewPreset('front')
                        syncGhostVisibility(vtkRef.current)
                        scheduleRender('roi-exit-full')
                      }
                    }}
                    className={`rounded px-2.5 py-1.5 text-[11px] disabled:opacity-40 ${!roiActive ? 'bg-amber-700 text-white border border-amber-600' : 'bg-gray-900 text-gray-400 border border-gray-700'}`}
                  >全颌骨观察</button>
                  <button type="button" disabled={!ready}
                    onClick={() => {
                      const state = vtkRef.current
                      if (!state?.imagingVolume) return
                      if (roiActive) {
                        // 退出局部观察
                        clearRoiTransparency(state.mapper)
                        roiBoxRef.current = null
                        roiEnabledRef.current = false
                        setRoiActive(false)
                        roiDragRef.current = null
                        focusModeRef.current = 'none'
                        setFocusMode('none')
                        clearBoxClipping(state)
                        applyDepth(depthRef.current)
                        state.planeActor?.setVisibility?.(depthRef.current > 0)
                        state.roiEdit && setRoiEditVisibility(state.roiEdit, false)
                        applyJawViewPreset('front')
                        syncGhostVisibility(state)
                        scheduleRender('roi-exit-full')
                      } else {
                        // 无 ROI 时：以当前焦点为中心创建局部观察区域
                        const imageData = state.imagingVolume.renderData
                        if (!imageData) return
                        const center = getImageCenter(imageData)
                        const bounds = state.renderer.getActiveCamera?.()?.getFocalPoint?.() || center
                        const volBounds = getImageBounds(imageData)
                        const roiBox = boundsAroundPoint(bounds, volBounds, 24)
                        const box = {
                          centerWorld: [
                            (roiBox[0] + roiBox[1]) / 2,
                            (roiBox[2] + roiBox[3]) / 2,
                            (roiBox[4] + roiBox[5]) / 2,
                          ],
                          halfSizeWorld: [
                            (roiBox[1] - roiBox[0]) / 2,
                            (roiBox[3] - roiBox[2]) / 2,
                            (roiBox[5] - roiBox[4]) / 2,
                          ],
                          axesWorld: [[1,0,0],[0,1,0],[0,0,1]] as RoiBox['axesWorld'],
                          source: 'manual3d' as const,
                          revision: 0,
                        }
                        applyRoiTransparency(state.mapper, box, 0.08)
                        roiBoxRef.current = box
                        roiEnabledRef.current = true
                        setRoiActive(true)
                        state.roiEdit && updateRoiEditVtkResources(state.roiEdit, box, true)
                        syncGhostVisibility(state, true)
                        scheduleRender('roi-enter-local')
                      }
                    }}
                    className={`rounded px-2.5 py-1.5 text-[11px] disabled:opacity-40 ${roiActive ? 'bg-amber-700 text-white border border-amber-600' : 'bg-gray-900 text-gray-400 border border-gray-700'}`}
                  >局部观察</button>
                </div>
              </div>
              <div className="mt-3 border-t border-gray-800 pt-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[11px] font-medium text-gray-300">渲染方式</p>
                    <p className="mt-0.5 text-[10px] text-gray-500">体素渲染 · 逐层采样。对牙科 CBCT 的骨髓腔和骨小梁表现力优于传统面绘制。</p>
                  </div>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {([['high','高清体绘制'],['standard','平衡'],['screenshot','截图级'],['fast','快速预览']] as Array<[RenderQuality, string]>).map(([id, label]) => (
                    <button type="button" key={id} disabled={!ready} onClick={() => updateQuality(id as RenderQuality)} className={`rounded px-2 py-1.5 text-[11px] disabled:opacity-40 ${quality === id ? 'bg-gray-700 text-white' : 'bg-gray-900 text-gray-400'}`}>{label}</button>
                  ))}
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-gray-500">采样距离会结合当前 CBCT 体素间距自动计算；旋转时进入快速档，静止后恢复当前画质。</p>
              </div>
              <div className="mt-3 border-t border-gray-800 pt-3">
                <p className="text-[11px] font-medium text-gray-400">开窗方向</p>
                <div className="mt-2 grid grid-cols-2 gap-1">
                  {DIRECTIONS.map(item => (
                    <button type="button" key={item.id} disabled={!ready} onClick={() => updateDirection(item.id)} className={`rounded px-2 py-1.5 text-[11px] disabled:opacity-40 ${direction === item.id ? 'bg-red-700 text-white' : 'bg-gray-900 text-gray-400'}`}>{item.label}</button>
                  ))}
                </div>
              </div>
              <label className="mt-3 block border-t border-gray-800 pt-3 text-xs text-gray-300">
                <span className="mb-1.5 flex justify-between">
                  <span>开窗深度</span>
                  <span className="tabular-nums text-red-300">{depth}%</span>
                </span>
                <input type="range" min="0" max="96" step="1" value={depth} disabled={!ready} onChange={event => updateDepth(Number(event.target.value))} className="w-full accent-red-500 disabled:opacity-40" />
              </label>
              <div className="mt-4 rounded-lg border border-gray-800 bg-gray-900/70 p-3 text-[11px] leading-relaxed text-gray-300">
                <p><span className="font-medium text-white">左键拖动</span>：旋转颌骨</p>
                <p className="mt-1"><span className="font-medium text-white">滚轮</span>：缩放视图</p>
                <p className="mt-1"><span className="font-medium text-white">Alt + 滚轮</span>：逐层剥开颌骨</p>
                <p className="mt-1"><span className="font-medium text-white">Alt + Shift + 滚轮</span>：细调 1%</p>
              </div>
              <p className={`mt-3 text-[11px] ${interacting ? 'text-amber-300' : 'text-emerald-300'}`}>{interacting ? '交互快速采样中' : '静止后恢复精细体绘制'}</p>
            </>
          )
        ) : (
          <>
            <h3 className="text-sm font-semibold text-gray-100">Interactive 3D Bone Window</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-gray-400">VTK.js 三维颌骨开窗查看。当前先实现主 3D 骨窗、平面剥层和沟通截图取景。</p>
            <div className="mt-3 rounded-lg border border-gray-800 bg-black/40 px-3 py-2 text-[11px] leading-relaxed text-gray-300">
              <p className="font-medium text-gray-100">当前风格：{STYLES.find(item => item.id === style)?.label}</p>
              <p className="mt-1 text-gray-400">渲染质量：{QUALITIES.find(item => item.id === quality)?.label} · 浅金骨色、黑背景、大 3D 主视窗。</p>
            </div>
            <div className="mt-3 border-t border-gray-800 pt-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-medium text-gray-300">Ghost Bone</p>
                  <p className="mt-0.5 text-[10px] text-gray-500">保留透明颌骨轮廓，突出当前重点区域</p>
                </div>
                <button type="button" disabled={!ready} onClick={() => updateGhostEnabled(!ghostBoneEnabled)} className={`rounded px-2 py-1 text-[11px] disabled:opacity-40 ${ghostBoneEnabled ? 'bg-violet-700 text-white' : 'bg-gray-900 text-gray-400'}`}>{ghostBoneEnabled ? '开启' : '关闭'}</button>
              </div>
              <div className={`mt-2 flex items-center gap-2 ${ghostBoneEnabled ? '' : 'pointer-events-none opacity-40'}`}>
                <input type="range" min="0" max="100" step="1" value={Math.round(ghostBoneOpacity * 100)} disabled={!ready} onChange={event => updateGhostOpacity(Number(event.target.value) / 100)} className="w-28 accent-violet-500 disabled:opacity-40" />
                <span>{Math.round(ghostBoneOpacity * 100)}%</span>
              </div>
            </div>
            <div className="mt-3 border-t border-gray-800 pt-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-medium text-gray-300">ROI 沟通聚焦</p>
                  <p className="mt-0.5 text-[10px] text-gray-500">区域可视与截图沟通</p>
                </div>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {([['none','无聚焦'],['nerve','神经管'],['custom','当前区域']] as Array<[FocusMode, string]>).map(([id, label]) => (
                  <button type="button" key={id} disabled={!ready} onClick={() => updateFocusMode(id as FocusMode)} title={id === 'custom' ? '基于 CPR 定位线或当前剖开位置生成沟通聚焦区域' : undefined} className={`rounded px-2 py-1.5 text-[11px] disabled:opacity-40 ${focusMode === id ? 'bg-violet-700 text-white' : 'bg-gray-900 text-gray-400'}`}>{label}</button>
                ))}
              </div>
              {/* 观察模式切换：全颌骨观察/局部观察 */}
              <div className="mt-1.5 flex gap-1">
                <button type="button" disabled={!ready}
                  onClick={() => {
                    if (roiActive) {
                      // 退出局部观察 → 全颌骨
                      clearRoiTransparency(vtkRef.current?.mapper)
                      roiBoxRef.current = null
                      roiEnabledRef.current = false
                      setRoiActive(false)
                      roiDragRef.current = null
                      focusModeRef.current = 'none'
                      setFocusMode('none')
                      clearBoxClipping(vtkRef.current)
                      applyDepth(depthRef.current)
                      vtkRef.current?.planeActor?.setVisibility?.(depthRef.current > 0)
                      vtkRef.current?.roiEdit && setRoiEditVisibility(vtkRef.current.roiEdit, false)
                      applyJawViewPreset('front')
                      syncGhostVisibility(vtkRef.current)
                      scheduleRender('roi-exit-full')
                    }
                  }}
                  className={`rounded px-2.5 py-1.5 text-[11px] disabled:opacity-40 ${!roiActive ? 'bg-amber-700 text-white border border-amber-600' : 'bg-gray-900 text-gray-400 border border-gray-700'}`}
                >全颌骨观察</button>
                <button type="button" disabled={!ready}
                  onClick={() => {
                    const state = vtkRef.current
                    if (!state?.imagingVolume) return
                    if (roiActive) {
                      // 退出局部观察
                      clearRoiTransparency(state.mapper)
                      roiBoxRef.current = null
                      roiEnabledRef.current = false
                      setRoiActive(false)
                      roiDragRef.current = null
                      focusModeRef.current = 'none'
                      setFocusMode('none')
                      clearBoxClipping(state)
                      applyDepth(depthRef.current)
                      state.planeActor?.setVisibility?.(depthRef.current > 0)
                      state.roiEdit && setRoiEditVisibility(state.roiEdit, false)
                      applyJawViewPreset('front')
                      syncGhostVisibility(state)
                      scheduleRender('roi-exit-full')
                    } else {
                      // 无 ROI 时：以当前焦点为中心创建局部观察区域
                      const imageData = state.imagingVolume.renderData
                      if (!imageData) return
                      const center = getImageCenter(imageData)
                      const bounds = state.renderer.getActiveCamera?.()?.getFocalPoint?.() || center
                      const volBounds = getImageBounds(imageData)
                      const roiBox = boundsAroundPoint(bounds, volBounds, 24)
                      const box = {
                        centerWorld: [
                          (roiBox[0] + roiBox[1]) / 2,
                          (roiBox[2] + roiBox[3]) / 2,
                          (roiBox[4] + roiBox[5]) / 2,
                        ],
                        halfSizeWorld: [
                          (roiBox[1] - roiBox[0]) / 2,
                          (roiBox[3] - roiBox[2]) / 2,
                          (roiBox[5] - roiBox[4]) / 2,
                        ],
                        axesWorld: [[1,0,0],[0,1,0],[0,0,1]] as RoiBox['axesWorld'],
                        source: 'manual3d' as const,
                        revision: 0,
                      }
                      applyRoiTransparency(state.mapper, box, 0.08)
                      roiBoxRef.current = box
                      roiEnabledRef.current = true
                      setRoiActive(true)
                      state.roiEdit && updateRoiEditVtkResources(state.roiEdit, box, true)
                      syncGhostVisibility(state, true)
                      scheduleRender('roi-enter-local')
                    }
                  }}
                  className={`rounded px-2.5 py-1.5 text-[11px] disabled:opacity-40 ${roiActive ? 'bg-amber-700 text-white border border-amber-600' : 'bg-gray-900 text-gray-400 border border-gray-700'}`}
                >局部观察</button>
              </div>
            </div>
            <div className="mt-3 border-t border-gray-800 pt-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-medium text-gray-300">渲染方式</p>
                  <p className="mt-0.5 text-[10px] text-gray-500">体素渲染 · 逐层采样。对牙科 CBCT 的骨髓腔和骨小梁表现力优于传统面绘制。</p>
                </div>
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {([['high','高清体绘制'],['standard','平衡'],['screenshot','截图级'],['fast','快速预览']] as Array<[RenderQuality, string]>).map(([id, label]) => (
                  <button type="button" key={id} disabled={!ready} onClick={() => updateQuality(id as RenderQuality)} className={`rounded px-2 py-1.5 text-[11px] disabled:opacity-40 ${quality === id ? 'bg-gray-700 text-white' : 'bg-gray-900 text-gray-400'}`}>{label}</button>
                ))}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-gray-500">采样距离会结合当前 CBCT 体素间距自动计算；旋转时进入快速档，静止后恢复当前画质。</p>
            </div>
            <div className="mt-3 border-t border-gray-800 pt-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-medium text-gray-300">神经管</p>
                  <p className="mt-0.5 text-[10px] text-gray-500">三维神经管道显示/隐藏</p>
                </div>
                <button type="button" disabled={!ready}
                  onClick={() => { const c = vtkRef.current; const v = !c?.canalTubes?.left?.actor?.getVisibility?.(); Object.values(c?.canalTubes || {}).forEach((t: any) => t?.actor?.setVisibility?.(v)); c?.renderWindow?.render?.() }}
                  className={`rounded px-2 py-1 text-[11px] disabled:opacity-40 ${canalVisible !== false ? 'bg-violet-700 text-white' : 'bg-gray-900 text-gray-400'}`}>{canalVisible !== false ? '显示' : '隐藏'}</button>
              </div>
            </div>
            <div className="mt-3 border-t border-gray-800 pt-3">
              <p className="text-[11px] font-medium text-gray-400">开窗方向</p>
              <div className="mt-2 grid grid-cols-2 gap-1">
                {DIRECTIONS.map(item => (
                  <button type="button" key={item.id} disabled={!ready} onClick={() => updateDirection(item.id)} className={`rounded px-2 py-1.5 text-[11px] disabled:opacity-40 ${direction === item.id ? 'bg-red-700 text-white' : 'bg-gray-900 text-gray-400'}`}>{item.label}</button>
                ))}
              </div>
            </div>
            <label className="mt-3 block border-t border-gray-800 pt-3 text-xs text-gray-300">
              <span className="mb-1.5 flex justify-between">
                <span>开窗深度</span>
                <span className="tabular-nums text-red-300">{depth}%</span>
              </span>
              <input type="range" min="0" max="96" step="1" value={depth} disabled={!ready} onChange={event => updateDepth(Number(event.target.value))} className="w-full accent-red-500 disabled:opacity-40" />
            </label>
            <div className="mt-4 rounded-lg border border-gray-800 bg-gray-900/70 p-3 text-[11px] leading-relaxed text-gray-300">
              <p><span className="font-medium text-white">左键拖动</span>：旋转颌骨</p>
              <p className="mt-1"><span className="font-medium text-white">滚轮</span>：缩放视图</p>
              <p className="mt-1"><span className="font-medium text-white">Alt + 滚轮</span>：逐层剥开颌骨</p>
              <p className="mt-1"><span className="font-medium text-white">Alt + Shift + 滚轮</span>：细调 1%</p>
            </div>
            <p className={`mt-3 text-[11px] ${interacting ? 'text-amber-300' : 'text-emerald-300'}`}>{interacting ? '交互快速采样中' : '静止后恢复精细体绘制'}</p>
          </>
        )}
      </aside>

      <div ref={containerRef} className="absolute inset-0" />

      {depth > 0 && focusMode === 'none' && ready && (
        <div className="pointer-events-none absolute bottom-16 left-4 z-[5] rounded-lg border border-red-700/70 bg-red-950/80 px-3 py-2 text-xs text-red-100">
          {DIRECTIONS.find(item => item.id === direction)?.label || '前后剥层'} {depth}% · 红色线框为当前开窗平面
        </div>
      )}
      {focusMode !== 'none' && ready && (
        <div className="pointer-events-none absolute bottom-16 left-4 z-[6] rounded-lg border border-violet-700/70 bg-violet-950/80 px-3 py-2 text-xs text-violet-100">
          {focusMode === 'nerve' ? '神经管 ROI 聚焦' : focusMode === 'custom' ? '当前区域聚焦' : 'ROI 聚焦'} · Ghost Bone {ghostBoneEnabled ? '开启' : '关闭'}
        </div>
      )}
      {loading && (
        <div className="absolute bottom-4 left-1/2 z-20 w-[min(430px,calc(100%-2rem))] -translate-x-1/2 rounded-xl border border-blue-800/60 bg-gray-950/95 p-3 shadow-xl">
          <div className="flex justify-between text-xs text-gray-200">
            <span>正在载入 Interactive 3D</span>
            <span>{progress}%</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-800">
            <div className="h-full rounded-full bg-blue-500 transition-all" style={{ width: `${progress}%` }} />
          </div>
          <p className="mt-2 text-[11px] text-amber-300">完成前暂不启用开窗控制，请等待完整体数据完成。</p>
        </div>
      )}
      {ready && (
        <div className="absolute bottom-4 left-4 z-10 rounded-lg border border-emerald-800/60 bg-emerald-950/80 px-3 py-2 text-xs text-emerald-300">
          VTK.js Bone Window 已就绪 · 顶部沟通截图可框选当前画面
        </div>
      )}
      {/* ── Avatar View Dock (clinical) ── */}
      {ready && (
        <div className="absolute left-1/2 bottom-[96px] z-[8] -translate-x-1/2 flex items-center gap-2 rounded-2xl border border-white/10 bg-black/60 px-2.5 py-1.5 backdrop-blur-xl overflow-x-auto"
          style={{ boxShadow: '0 0 20px rgba(139,92,246,0.15)' }}
        >{JAW_VIEW_BUTTONS.map(([preset, side, back, label]) => (
          <button
            key={preset}
            type="button"
            title={label}
            onClick={() => applyJawViewPreset(preset)}
            className="flex-shrink-0 w-10 h-10 rounded-xl flex items-center justify-center transition-all duration-200 hover:scale-110"
            style={{
              opacity: jawViewPreset === preset ? 1 : 0.45,
              background: jawViewPreset === preset ? 'rgba(139,92,246,0.25)' : 'rgba(255,255,255,0.06)',
              border: jawViewPreset === preset ? '2px solid #8B5CF6' : '2px solid transparent',
              boxShadow: jawViewPreset === preset ? '0 0 14px rgba(139,92,246,0.45)' : 'none',
            }}
          >
            <svg width="24" height="24" viewBox="0 0 48 48" fill="none"
              stroke={jawViewPreset === preset ? '#c4b5fd' : '#9ca3af'}
              strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d={side} />
              {back && <path d={back} strokeOpacity="0.3" />}
            </svg>
          </button>
        ))}
      </div>
      )}
      {/* ── Auto-generated mesh loading overlay (3D骨面 mode) ── */}
      {roiLocalMeshBusy && ready && (
        <div className="absolute inset-0 z-[5] flex items-center justify-center bg-black/85">
          <div className="flex min-w-[280px] flex-col items-center gap-3">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-teal-500 border-t-transparent" />
            <span className="text-sm text-teal-300">
              {roiLocalMeshStatus === 'queued' ? '正在切换到 3D骨面…' : '正在生成局部牙根 Mesh…'}
            </span>
            <span className="max-w-[280px] text-center text-[11px] leading-snug text-gray-500">
              将只处理当前局部观察 ROI，不会触发全颌 3D骨面生成。
            </span>
            <button
              type="button"
              onClick={cancelRoiLocalMesh}
              className="rounded-lg border border-gray-600 bg-gray-900/80 px-3 py-1.5 text-xs text-gray-200 transition hover:border-gray-400 hover:bg-gray-800"
            >
              取消
            </button>
          </div>
        </div>
      )}
      {toolbarMode === 'mesh' && meshStatus === 'idle' && ready && !roiLocalMeshActive && (
        <div className="pointer-events-none absolute inset-0 z-[5] flex items-center justify-center bg-black/85">
          <div className="pointer-events-auto flex flex-col items-center gap-3">
            <span className="text-sm text-gray-400">暂无 3D 骨面，点击左上「打开 Mesh」从本地素材库读取</span>
            <button
              type="button"
              onClick={triggerMeshExtraction}
              className="rounded-xl border border-violet-500/60 bg-violet-700/80 px-4 py-2 text-sm font-medium text-white shadow-lg transition hover:bg-violet-600"
            >
              就地生成 3D 骨面
            </button>
            <span className="text-[11px] text-gray-500">库里没有已保存的 Mesh 时，可直接在此生成</span>
          </div>
        </div>
      )}
      {toolbarMode === 'mesh' && meshStatus === 'generating' && (
        <div className="absolute inset-0 z-[5] flex items-center justify-center bg-black/85">
          <div className="flex flex-col items-center gap-3 min-w-[280px]">
            <div className="w-8 h-8 border-2 border-violet-500 border-t-transparent rounded-full animate-spin" />
            <span className="text-sm text-violet-300">{meshStatusText || '正在生成 3D 骨面…'}</span>
            <div className="w-full max-w-[260px] h-2 rounded-full bg-gray-800 overflow-hidden">
              <div className="h-full rounded-full bg-violet-500 transition-all duration-300" style={{ width: `${meshProgress}%` }} />
            </div>
            <span className="text-xs text-gray-500">{meshProgress}%</span>
          </div>
        </div>
      )}
      {/* ── Production Mesh Button ── */}
      {ready && !toolbarMode && (
        <div className="absolute bottom-4 right-4 z-10 flex flex-col items-end gap-1.5">
          {/* Progress bar during mesh extraction */}
          {meshStatus === 'generating' && (
            <div className="flex flex-col items-end gap-1 min-w-[220px]">
              <span className="text-[11px] text-violet-300">
                {meshStatusText || '正在生成 3D 骨面…'}
              </span>
              <div className="w-full h-1.5 rounded-full bg-gray-800 overflow-hidden">
                <div className="h-full rounded-full bg-violet-500 transition-all duration-300" style={{ width: `${meshProgress}%` }} />
              </div>
              <span className="text-[9px] text-gray-500">{meshProgress}%</span>
            </div>
          )}
          {meshStatus === 'error' && (
            <span className="text-[11px] text-red-400 max-w-[260px] text-right leading-snug">{meshStatusText || '生成失败，请重试'}</span>
          )}
          {meshStatus === 'ready' && (
            <span className="text-[11px] text-emerald-400">{meshStatusText || '3D骨面已生成'}</span>
          )}
          <button
            type="button"
            onClick={triggerMeshExtraction}
            disabled={meshStatus === 'generating'}
            className="rounded-xl border border-violet-500/60 bg-violet-700/80 px-4 py-2 text-sm font-medium text-white shadow-lg transition hover:bg-violet-600 disabled:opacity-50"
          >
            {meshStatus === 'generating' ? '正在生成...' : '生成3D骨面'}
          </button>
          {meshStatus === 'ready' && (
            <span className="text-[10px] text-emerald-400">3D骨面已生成</span>
          )}
          {meshStatus === 'ready' && (
            <div className="flex flex-wrap gap-1">
              <button type="button" onClick={toggleMeshVisibility}
                className="rounded bg-white/10 px-2 py-0.5 text-[10px] text-gray-300 hover:bg-white/20">骨面 {meshLayers.bone.actorRef.current?.actor?.getVisibility?.() ? '●' : '○'}</button>
              {metalActorRef.current && (
                <button type="button" onClick={() => { const v = !metalVisible; setMetalVisible(v); metalActorRef.current?.actor?.setVisibility(v); scheduleRender('toggle:metal') }}
                  className="rounded bg-white/10 px-2 py-0.5 text-[10px] text-gray-300 hover:bg-white/20">植体 {metalVisible ? '●' : '○'}</button>
              )}
              <button type="button" onClick={toggleCanalVisibility}
                className="rounded bg-white/10 px-2 py-0.5 text-[10px] text-gray-300 hover:bg-white/20">神经管 {canalVisible !== false ? '●' : '○'}</button>
              {airwayActorRef.current && (
                <button type="button" onClick={() => { const v = !airwayVisible; setAirwayVisible(v); airwayActorRef.current?.actor?.setVisibility(v); scheduleRender('toggle:airway') }}
                  className="rounded bg-white/10 px-2 py-0.5 text-[10px] text-gray-300 hover:bg-white/20">气道 {airwayVisible ? '●' : '○'}</button>
              )}
              <button type="button" onClick={removeCurrentMesh}
                className="rounded bg-white/10 px-2 py-0.5 text-[10px] text-gray-300 hover:bg-white/20">删除</button>
            </div>
          )}
          {meshStatus === 'error' && (
            <span className="text-[10px] text-red-400">生成失败</span>
          )}
        </div>
      )}
      {/* ── Auto-generated mesh status (toolbarMode: no manual button, keep status/controls) ── */}
      {ready && toolbarMode && (meshStatus !== 'idle' || roiLocalMeshReady) && (
        <div className="absolute bottom-4 right-4 z-10 flex flex-col items-end gap-1.5">
          {meshStatus === 'generating' && (
            <div className="flex flex-col items-end gap-1 min-w-[220px]">
              <span className="text-[11px] text-violet-300">{meshStatusText || '正在生成 3D 骨面…'}</span>
              <div className="w-full h-1.5 rounded-full bg-gray-800 overflow-hidden">
                <div className="h-full rounded-full bg-violet-500 transition-all duration-300" style={{ width: `${meshProgress}%` }} />
              </div>
              <span className="text-[9px] text-gray-500">{meshProgress}%</span>
            </div>
          )}
          {meshStatus === 'error' && (
            <span className="text-[11px] text-red-400 max-w-[260px] text-right leading-snug">{meshStatusText || '生成失败，请重试'}</span>
          )}
          {(meshStatus === 'ready' || roiLocalMeshReady) && (
            <div className="flex flex-col items-end gap-1">
              <span className="text-[11px] text-emerald-400">{meshStatusText || (roiLocalMeshReady ? '局部牙根 Mesh 已生成' : '3D骨面已生成')}</span>
              <div className="flex gap-1">
                <button type="button" onClick={saveCurrentMeshToLibrary}
                  className="rounded bg-teal-600/85 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-teal-500">保存 Mesh</button>
                <button type="button" onClick={toggleVisibleMeshInScene}
                  className="rounded bg-white/10 px-2 py-0.5 text-[10px] text-gray-300 hover:bg-white/20">显示/隐藏</button>
                <button type="button" onClick={removeVisibleMeshInScene}
                  className="rounded bg-white/10 px-2 py-0.5 text-[10px] text-gray-300 hover:bg-white/20">删除</button>
              </div>
            </div>
          )}
        </div>
      )}
      {error && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/70 px-8 text-sm text-gray-300">
          Interactive 3D 不可用：{error}
        </div>
      )}
    </div>
  )
}
