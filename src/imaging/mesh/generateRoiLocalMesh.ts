// ── ROI Local High-Quality Mesh · Generator (Phase 5) ──
// Runs vtk.js ImageMarchingCubes + WindowedSinc on the small ROI sub-volume to
// produce two local polyData layers (ghost-bone + local-tooth-root) and a
// RoiLocalMeshResult. Does NOT add actors, does NOT touch MeshLifecycleManager,
// native, IPC, worker, the global mesh pipeline, or the nerve overlay.

import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData'
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray'
import vtkImageMarchingCubes from '@kitware/vtk.js/Filters/General/ImageMarchingCubes'
import vtkWindowedSincPolyDataFilter from '@kitware/vtk.js/Filters/General/WindowedSincPolyDataFilter'

import type { RoiSubVolume } from './roiSubVolume'
import type { RoiLocalMeshRequest, RoiLocalMeshResult, RoiLocalMeshLayer } from './roi-local-mesh'
import { putRoiLocalMeshPolyData } from './roiLocalMeshPolyDataCache'

const ROI_LOCAL_MESH_SCALARS = 'ROI_LOCAL_MESH_SCALARS'
const MAX_SMOOTH_POINTS = 180_000

export interface GenerateRoiLocalMeshInput {
  request: RoiLocalMeshRequest
  subVolume: RoiSubVolume
}

function nowMs(): number {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()
}

function resolveRoiLocalMeshParams(request: RoiLocalMeshRequest): {
  boneThreshold: number
  toothThreshold: number
  smoothingIterations: number
} {
  const q = request.quality
  const defaultBone = q === 'fast' ? 650 : q === 'clinical' ? 450 : 550
  const smoothingIterations = q === 'fast' ? 0 : q === 'clinical' ? 24 : 16
  const boneThreshold = request.threshold ?? defaultBone
  // toothThreshold is always >= boneThreshold (enhanced/denser layer).
  const toothThreshold = boneThreshold + 250
  return { boneThreshold, toothThreshold, smoothingIterations }
}

function createVtkImageDataFromSubVolume(subVolume: RoiSubVolume): any {
  const imageData = vtkImageData.newInstance()
  imageData.setDimensions(subVolume.dims)
  imageData.setSpacing(subVolume.spacing)
  imageData.setOrigin(subVolume.originWorld)
  if (subVolume.direction && (imageData as any).setDirection) {
    // Direction is AABB-fallback (Phase 4); apply when available, ignore on error.
    try { (imageData as any).setDirection(subVolume.direction) } catch { /* keep identity */ }
  }
  const scalars = vtkDataArray.newInstance({
    name: ROI_LOCAL_MESH_SCALARS,
    values: subVolume.scalarData,
    numberOfComponents: 1,
  })
  imageData.getPointData().setScalars(scalars)
  imageData.modified()
  return imageData
}

function runMarchingCubes(imageData: any, threshold: number, warnings: string[]): { polyData: any; points: number; polys: number } {
  const mc = vtkImageMarchingCubes.newInstance({
    contourValue: threshold,
    computeNormals: true,
    computeGradients: false,
    computeScalars: false,
    mergePoints: true,
  })
  mc.setInputData(imageData)
  const polyData = mc.getOutputData()
  const points = polyData?.getPoints?.()?.getNumberOfPoints?.() ?? 0
  const polys = polyData?.getPolys?.()?.getNumberOfCells?.() ?? 0
  if (points === 0) warnings.push(`No surface extracted at threshold ${threshold}`)
  return { polyData, points, polys }
}

function smoothPolyData(polyData: any, iterations: number, warnings: string[]): any {
  const points = polyData?.getPoints?.()?.getNumberOfPoints?.() ?? 0
  if (points === 0) return polyData
  if (iterations <= 0 || points > MAX_SMOOTH_POINTS) {
    if (points > MAX_SMOOTH_POINTS) warnings.push(`Smoothing skipped for ${points} points`)
    return polyData
  }
  try {
    const smoother = vtkWindowedSincPolyDataFilter.newInstance({
      numberOfIterations: iterations,
      passBand: 0.1,
      boundarySmoothing: false,
      featureEdgeSmoothing: false,
      nonManifoldSmoothing: true,
      normalizeCoordinates: true,
    })
    smoother.setInputData(polyData)
    return smoother.getOutputData()
  } catch (error) {
    warnings.push('Smoothing failed; using unsmoothed polyData')
    return polyData
  }
}

export function generateRoiLocalMesh(input: GenerateRoiLocalMeshInput): RoiLocalMeshResult {
  const startedAt = nowMs()
  const { request, subVolume } = input
  const warnings: string[] = [...subVolume.warnings]
  const { boneThreshold, toothThreshold, smoothingIterations } = resolveRoiLocalMeshParams(request)

  if (!subVolume.dims[0] || !subVolume.dims[1] || !subVolume.dims[2]) {
    warnings.push('Empty ROI sub-volume')
    return {
      requestId: request.requestId,
      roi: request.roi,
      layers: [],
      stats: { voxelCount: 0, triangleCount: 0, durationMs: Math.round(nowMs() - startedAt), thresholdUsed: boneThreshold, quality: request.quality },
      warnings,
    }
  }

  const imageData = createVtkImageDataFromSubVolume(subVolume)

  // ghost-bone: low threshold, translucent bone environment.
  const ghostMc = runMarchingCubes(imageData, boneThreshold, warnings)
  const ghostPoly = smoothPolyData(ghostMc.polyData, smoothingIterations, warnings)
  const ghostPolys = ghostPoly?.getPolys?.()?.getNumberOfCells?.() ?? ghostMc.polys

  // local-tooth-root: high threshold, solid ivory enhancement layer.
  // NOTE: no central connected-component filtering yet (kept simple per Phase 5);
  // if separation is unreliable this high-threshold polyData acts as the enhancement.
  const toothMc = runMarchingCubes(imageData, toothThreshold, warnings)
  const toothPoly = smoothPolyData(toothMc.polyData, smoothingIterations, warnings)
  const toothPolys = toothPoly?.getPolys?.()?.getNumberOfCells?.() ?? toothMc.polys

  // P0-1: store vtkPolyData in the viewer-local cache (NOT in the result/ClinicalState).
  const ghostPoints = ghostPoly?.getPoints?.()?.getNumberOfPoints?.() ?? ghostMc.points
  const toothPoints = toothPoly?.getPoints?.()?.getNumberOfPoints?.() ?? toothMc.points
  const ghostId = `roi-local-${request.requestId}-ghost-bone`
  const toothId = `roi-local-${request.requestId}-tooth-root`
  const ghostRefId = putRoiLocalMeshPolyData({ requestId: request.requestId, layerId: ghostId, kind: 'ghost-bone', polyData: ghostPoly, pointCount: ghostPoints, cellCount: ghostPolys })
  const toothRefId = putRoiLocalMeshPolyData({ requestId: request.requestId, layerId: toothId, kind: 'local-tooth-root', polyData: toothPoly, pointCount: toothPoints, cellCount: toothPolys })

  const layers: RoiLocalMeshLayer[] = [
    {
      id: ghostId,
      kind: 'ghost-bone',
      visible: true,
      opacity: 0.12,
      color: [0.85, 0.85, 0.82],
      polyDataRefId: ghostRefId,
      pointCount: ghostPoints,
      cellCount: ghostPolys,
      triangleCount: ghostPolys,
      metadata: { threshold: boneThreshold },
    },
    {
      id: toothId,
      kind: 'local-tooth-root',
      visible: true,
      opacity: 1.0,
      color: [1.0, 0.96, 0.82],
      polyDataRefId: toothRefId,
      pointCount: toothPoints,
      cellCount: toothPolys,
      triangleCount: toothPolys,
      metadata: { threshold: toothThreshold },
    },
  ]

  return {
    requestId: request.requestId,
    roi: request.roi,
    layers,
    stats: {
      voxelCount: subVolume.stats.voxelCount,
      triangleCount: ghostPolys + toothPolys,
      durationMs: Math.round(nowMs() - startedAt),
      thresholdUsed: boneThreshold,
      quality: request.quality,
    },
    warnings,
  }
}
