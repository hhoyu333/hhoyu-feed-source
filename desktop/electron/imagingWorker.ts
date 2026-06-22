// ── HHOYU Desktop — Imaging Worker Thread ──
//
// This worker loads the native Rust addon directly and executes long-running
// imaging commands synchronously inside a worker_threads Worker. The main
// process sends { id, command, args } pairs and receives { id, result } or
// { id, error }. Large ArrayBuffer results are sent via transferList so the
// main process receives the buffer ownership without a structured-clone copy.

import { parentPort, workerData } from 'worker_threads'
import fs from 'fs'

const mod = require(workerData.addonPath)

type Handler = (args: any[]) => any

const handlers: Record<string, Handler> = {
  loadSeries: ([filePaths]) => mod.loadSeries(filePaths),

  itkLoadSeries: ([folderPath, seriesUid]) => mod.itkLoadSeriesFromFolder(folderPath, seriesUid),

  itkLoadSeriesFromFiles: ([filePaths]) => mod.itkLoadSeriesFromFiles(filePaths),

  panoramicCompute: ([handleId, curvePoints, stripWidth, outputHeight, projectionMode, surfaceOffsetMm, crossSectionLineAngleDeg]) =>
    mod.panoramicCompute(handleId, curvePoints, stripWidth, outputHeight, projectionMode, surfaceOffsetMm, crossSectionLineAngleDeg),

  getArbitrarySlicesBatch: ([handleId, requests, sizeMm, outputPx]) =>
    mod.getArbitrarySlicesBatch(handleId, requests, sizeMm, outputPx),

  resampleIsotropic: ([handleId, targetSpacing]) =>
    mod.resampleIsotropicVolume(handleId, targetSpacing),

  getVolumeInfo: ([handleId]) => mod.getVolumeInfo(handleId),

  extractLabelmapMesh: ([labelmapPath, geometry, segmentIndex, smoothingIterations]) => {
    const labels = fs.readFileSync(labelmapPath)
    return mod.nativeExtractLabelmapMesh(
      labels,
      geometry.dimensions,
      geometry.spacing,
      geometry.origin,
      geometry.direction,
      segmentIndex,
      smoothingIterations,
    )
  },

  extractAutoBoneMesh: ([handleId, threshold, smoothingIterations, cropMarginVoxel, keepLargestComponents, minComponentVoxelCount, metalThreshold]) =>
    mod.nativeExtractAutoBoneMesh(handleId, threshold, smoothingIterations, cropMarginVoxel, keepLargestComponents, minComponentVoxelCount, metalThreshold),
}

parentPort?.on('message', ({ id, command, args }: { id: number; command: string; args: any[] }) => {
  try {
    const handler = handlers[command]
    if (!handler) throw new Error(`Unknown imaging worker command: ${command}`)
    const result = handler(args)
    // If the result is (or wraps) an ArrayBuffer we transfer ownership so the
    // main process avoids a structured-clone copy of potentially large buffers.
    if (result instanceof ArrayBuffer) {
      parentPort?.postMessage({ id, result }, [result])
    } else if (ArrayBuffer.isView(result)) {
      const ab = result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength) as ArrayBuffer
      parentPort?.postMessage({ id, result: ab }, [ab])
    } else if (result?.points && ArrayBuffer.isView(result.points)) {
      const points = result.points.buffer.slice(
        result.points.byteOffset,
        result.points.byteOffset + result.points.byteLength,
      ) as ArrayBuffer
      parentPort?.postMessage({ id, result: { ...result, points } }, [points])
    } else {
      parentPort?.postMessage({ id, result })
    }
  } catch (error: any) {
    parentPort?.postMessage({ id, error: error?.message || String(error) })
  }
})
