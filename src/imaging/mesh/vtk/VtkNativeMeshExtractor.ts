// ── VTK.js Native Mesh Extractor ──
// Full pipeline: ImageData → ROI crop → MarchingCubes → Normals → Smooth →
// Hole Filling → Island Cleanup → Decimation → PolyData

import vtkImageMarchingCubes from '@kitware/vtk.js/Filters/General/ImageMarchingCubes'
import vtkPolyDataNormals from '@kitware/vtk.js/Filters/Core/PolyDataNormals'
import vtkWindowedSincPolyDataFilter from '@kitware/vtk.js/Filters/General/WindowedSincPolyDataFilter'
// Note: vtkQuadricDecimation, vtkFillHolesFilter, vtkConnectivityFilter are
// NOT in the standard VTK.js 34.x bundle. Phase 4-6 require native VTK worker.
import { cropImageDataToROI } from '../roi/cropImageDataToROI'
import { getMeshQualityConfig, type MeshQualityMode, type MeshQualityConfig } from '../meshQualityPresets'

export { type MeshQualityMode, type MeshQualityConfig } from '../meshQualityPresets'

export interface MeshExtractInput {
  imageData: any
  roi: [number, number, number, number, number, number]
  spacing?: [number, number, number]
  threshold: number
  smoothPasses?: number
  quality?: MeshQualityMode
}

export interface MeshExtractResult {
  polyData: any
  stats: {
    originalTriangles: number
    finalTriangles: number
    durationMs: number
    roi: [number, number, number, number, number, number]
    threshold: number
    effectiveThreshold: number
    smoothIterations: number
    featureAngle: number
    quality: string
    roiParticipates: 'cropped-volume' | 'metadata-only'
    holesFilled?: number
    islandsRemoved?: number
    pointsBeforeDecimation?: number
    pointsAfterDecimation?: number
    decimationRatio?: number
  }
}

function tryHoleFilling(polyData: any, config: MeshQualityConfig): { polyData: any; holesFilled: number } {
  if (!config.holeFilling) return { polyData, holesFilled: 0 }
  try {
    // vtkFillHolesFilter may not be in the standard VTK.js bundle
    if (import.meta.env.DEV) console.log('[Mesh] hole filling not available (requires vtkFillHolesFilter extension)')
    return { polyData, holesFilled: 0 }
  } catch (e) {
    if (import.meta.env.DEV) console.warn('[Mesh] hole filling failed:', e)
    return { polyData, holesFilled: 0 }
  }
}

function tryIslandCleanup(polyData: any, config: MeshQualityConfig): { polyData: any; islandsRemoved: number } {
  if (!config.islandCleanup) return { polyData, islandsRemoved: 0 }
  try {
    const connectivity = (window as any).vtkConnectivityFilter?.newInstance
    if (!connectivity) {
      if (import.meta.env.DEV) console.log('[Mesh] island cleanup not available (vtkConnectivityFilter missing)')
      return { polyData, islandsRemoved: 0 }
    }
    const filter = connectivity({ extractionMode: 0 /* largest region */ })
    filter.setInputData(polyData)
    const out = filter.getOutputData()
    const beforeCells = polyData.getPolys?.()?.getNumberOfCells?.() ?? 0
    const afterCells = out.getPolys?.()?.getNumberOfCells?.() ?? 0
    const removed = Math.max(0, beforeCells - afterCells)
    return { polyData: out, islandsRemoved: removed }
  } catch (e) {
    if (import.meta.env.DEV) console.warn('[Mesh] island cleanup failed:', e)
    return { polyData, islandsRemoved: 0 }
  }
}

function tryDecimation(polyData: any, config: MeshQualityConfig): { polyData: any; beforePoints: number; afterPoints: number } {
  const pts = polyData.getPoints?.()?.getNumberOfPoints?.() ?? 0
  if (!config.decimation || config.targetReduction <= 0) {
    return { polyData, beforePoints: pts, afterPoints: pts }
  }
  // vtkQuadricDecimation is NOT in the standard VTK.js 34.x bundle.
  // Requires native VTK worker. Return unchanged for now.
  return { polyData, beforePoints: pts, afterPoints: pts }
}

export function extractMesh(input: MeshExtractInput): MeshExtractResult {
  const startedAt = performance.now()
  const quality = input.quality ?? 'balanced'
  const config = getMeshQualityConfig(quality)
  const effectiveThreshold = input.threshold + config.thresholdBias
  const log: Record<string, any> = { quality, effectiveThreshold, smoothIter: config.smoothIterations }

  // ── Phase 0: ROI Cropping ──
  const cropResult = cropImageDataToROI(input.imageData, input.roi)
  const workImageData = cropResult.imageData
  const roiParticipates = workImageData !== input.imageData ? 'cropped-volume' : 'metadata-only'

  // ── Phase 1: Marching Cubes ──
  const mcStarted = performance.now()
  const marchingCubes = vtkImageMarchingCubes.newInstance({
    contourValue: effectiveThreshold,
    computeNormals: true, computeGradients: false, computeScalars: false, mergePoints: true,
  })
  marchingCubes.setInputData(workImageData)
  const rawPolyData = marchingCubes.getOutputData()
  log.pointsAfterMC = rawPolyData.getPoints?.()?.getNumberOfPoints?.() ?? 0
  log.polysAfterMC = rawPolyData.getPolys?.()?.getNumberOfCells?.() ?? 0
  log.mcMs = Math.round(performance.now() - mcStarted)

  // ── Phase 2: Smoothing ──
  // Must run BEFORE normals: WindowedSinc moves vertices, so normals computed
  // earlier would no longer match the geometry and cause shading artifacts. (M4)
  const smoothStarted = performance.now()
  const smoother = vtkWindowedSincPolyDataFilter.newInstance({
    numberOfIterations: config.smoothIterations, passBand: config.passBand,
    boundarySmoothing: true, featureEdgeSmoothing: true, featureAngle: config.featureAngle,
    nonManifoldSmoothing: true, normalizeCoordinates: true,
  })
  smoother.setInputData(rawPolyData)
  const smoothedPolyData = smoother.getOutputData()
  log.polysAfterSmooth = smoothedPolyData.getPolys?.()?.getNumberOfCells?.() ?? 0
  log.smoothMs = Math.round(performance.now() - smoothStarted)

  // ── Phase 3: Normals (recomputed on the smoothed geometry) ──
  const normStarted = performance.now()
  const normalsFilter = vtkPolyDataNormals.newInstance({
    consistency: true, autoOrientNormals: true, computePointNormals: true,
    computeCellNormals: false, splitting: true, featureAngle: config.featureAngle, flipNormals: false,
  })
  normalsFilter.setInputData(smoothedPolyData)
  let polyData = normalsFilter.getOutputData()
  log.normMs = Math.round(performance.now() - normStarted)

  // ── Phase 4: Hole Filling ──
  log.holeFillingRequested = config.holeFilling
  const holeStarted = performance.now()
  const holeResult = tryHoleFilling(polyData, config)
  polyData = holeResult.polyData
  log.holeFillingApplied = holeResult.holesFilled !== 0
  log.holeFillingFilter = holeResult.holesFilled === -1 ? 'vtkFillHolesFilter' : (holeResult.holesFilled === 0 ? 'N/A (unavailable)' : 'vtkFillHolesFilter')
  log.holesFilled = holeResult.holesFilled
  log.polysAfterHoleFilling = polyData.getPolys?.()?.getNumberOfCells?.() ?? 0
  log.holeMs = Math.round(performance.now() - holeStarted)

  // ── Phase 5: Island Cleanup ──
  log.islandCleanupRequested = config.islandCleanup
  const islandStarted = performance.now()
  const islandResult = tryIslandCleanup(polyData, config)
  polyData = islandResult.polyData
  log.islandCleanupApplied = islandResult.islandsRemoved > 0
  log.islandCleanupFilter = islandResult.islandsRemoved > 0 ? 'vtkConnectivityFilter' : 'N/A (unavailable)'
  log.islandsRemoved = islandResult.islandsRemoved
  log.polysAfterIslandCleanup = polyData.getPolys?.()?.getNumberOfCells?.() ?? 0
  log.islandMs = Math.round(performance.now() - islandStarted)

  // ── Phase 6: Decimation ──
  log.decimationRequested = config.decimation
  const decStarted = performance.now()
  const decResult = tryDecimation(polyData, config)
  polyData = decResult.polyData
  log.decimationApplied = decResult.beforePoints !== decResult.afterPoints
  log.decimationFilter = decResult.beforePoints !== decResult.afterPoints ? 'vtkQuadricDecimation' : 'N/A (unavailable)'
  log.pointsBeforeDec = decResult.beforePoints
  log.pointsAfterDec = decResult.afterPoints
  log.polysAfterDecimation = polyData.getPolys?.()?.getNumberOfCells?.() ?? 0
  log.decMs = Math.round(performance.now() - decStarted)

  log.totalMs = Math.round(performance.now() - startedAt)
  log.pointsFinal = polyData.getPoints?.()?.getNumberOfPoints?.() ?? 0
  log.polysFinal = polyData.getPolys?.()?.getNumberOfCells?.() ?? 0

  if (import.meta.env.DEV) {
    console.log('[MeshPipeline]', JSON.stringify(log, null, 0))
  }

  return {
    polyData,
    stats: {
      originalTriangles: log.polysAfterMC,
      finalTriangles: log.polysFinal,
      durationMs: log.totalMs,
      roi: input.roi,
      threshold: input.threshold,
      effectiveThreshold,
      smoothIterations: config.smoothIterations,
      featureAngle: config.featureAngle,
      quality,
      roiParticipates,
      holesFilled: log.holesFilled ?? 0,
      islandsRemoved: log.islandsRemoved ?? 0,
      pointsBeforeDecimation: decResult.beforePoints,
      pointsAfterDecimation: decResult.afterPoints,
      decimationRatio: decResult.afterPoints > 0 ? Math.round((1 - decResult.afterPoints / decResult.beforePoints) * 100) / 100 : 0,
    },
  }
}
