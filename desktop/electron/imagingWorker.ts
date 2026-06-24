// ── HHOYU Desktop — Imaging Worker Thread ──
//
// This worker loads the native Rust addon directly and executes long-running
// imaging commands synchronously inside a worker_threads Worker. The main
// process sends { id, command, args } pairs and receives { id, result } or
// { id, error }.
//
// LAYERED MESH CONTRACT (stable binary payload):
//   extractAutoBoneMesh returns { bone: NativeMeshPayload, metal: NativeMeshPayload, metrics }
//   where each NativeMeshPayload has pointsBuffer (Float32 ArrayBuffer) and
//   polysBuffer (Int32 ArrayBuffer) — never raw Node Buffer or Vec<i32>.
//   All ArrayBuffers are explicitly transferred to avoid structured-clone drops.

import { parentPort, workerData } from 'worker_threads'
import fs from 'fs'

const mod = require(workerData.addonPath)
console.log('[Mesh Worker] loaded .node from:', workerData.addonPath)

type Handler = (args: any[]) => any

interface LayeredMeshPayload {
  pointsBuffer: ArrayBuffer
  polysBuffer: ArrayBuffer
  pointCount: number
  triangleCount: number
  bounds: number[] | null
}

interface LayeredMeshResult {
  bone: LayeredMeshPayload
  metal: LayeredMeshPayload
  metrics: Record<string, any>
}

/** Normalize a NativeMeshPayload (from NAPI) into a transfer-safe plain object. */
function normalizePayload(payload: any): LayeredMeshPayload {
  const pointsBytes = Buffer.from(payload.points)
  const polysBytes = Buffer.from(payload.polys)
  const pb = pointsBytes.buffer.slice(
    pointsBytes.byteOffset,
    pointsBytes.byteOffset + pointsBytes.byteLength,
  ) as ArrayBuffer
  const plb = polysBytes.buffer.slice(
    polysBytes.byteOffset,
    polysBytes.byteOffset + polysBytes.byteLength,
  ) as ArrayBuffer
  return {
    pointsBuffer: pb,
    polysBuffer: plb,
    pointCount: payload.pointCount ?? payload.point_count,
    triangleCount: payload.triangleCount ?? payload.triangle_count,
    bounds: Array.isArray(payload.bounds) && payload.bounds.length === 6
      ? payload.bounds as number[]
      : null,
  }
}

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

  extractAutoBoneMesh: ([handleId, threshold, smoothingIterations, cropMarginVoxel, keepLargestComponents, minComponentVoxelCount, metalThreshold, airwayThreshold]) => {
    const native = mod.nativeExtractAutoBoneMesh(
      handleId, threshold, smoothingIterations, cropMarginVoxel,
      keepLargestComponents, minComponentVoxelCount, metalThreshold, airwayThreshold,
    )
    // Guard: verify new LayeredMeshNapiResult format
    if (!native || !native.bone || !native.metal || typeof (native.metricsJson ?? native.metrics_json) !== 'string') {
      console.warn('[Mesh Worker] native result KEYS:', Object.keys(native || {}), 'types:', Object.keys(native || {}).map(k => typeof (native as any)[k] + '/' + ((native as any)[k]?.constructor?.name || 'unknown')))
      // Fallback: detect old MeshRefineNapiResult format by checking for old-style .ok field or .points (TypedArray)
      const hasOldFormatPoints = native && (
        native.ok !== undefined ||
        (native.points !== undefined && native.bone === undefined)
      )
      if (hasOldFormatPoints && native.points && native.polys) {
        console.warn('[Mesh Worker] OLD native result format detected — wrapping in LayeredMeshResult')
        // Normalize old-format TypedArray/Float64Array points to Float32
        const toFloat32Buffer = (arr: Float64Array | Float32Array | number[]) => {
          const f32 = arr instanceof Float32Array ? arr : new Float32Array(arr)
          return Buffer.from(f32.buffer)
        }
        const toInt32Buffer = (arr: Int32Array | number[]) => {
          const i32 = arr instanceof Int32Array ? arr : new Int32Array(arr)
          return Buffer.from(i32.buffer)
        }
        // Build NativeMeshPayload-compatible objects from old flat fields
        const makePayload = (pts: any, polys: any, ptCount: number, triCount: number) => ({
          points: toFloat32Buffer(pts),
          polys: toInt32Buffer(polys),
          point_count: ptCount,
          triangle_count: triCount,
          bounds: native.bounds || [],
        })
        const bonePayload = makePayload(native.points, native.polys, native.point_count || 0, native.triangle_count || 0)
        const metalPoints: number[] = native.metal_points || []
        const metalPolys: number[] = native.metal_polys || []
        const metalPayload = makePayload(metalPoints, metalPolys, native.metal_point_count || 0, native.metal_tri_count || 0)

        // Build metrics_json from old format fields
        const oldMetrics = typeof native.metrics === 'string' ? JSON.parse(native.metrics) : (native.metrics || {})
        const metricsJson = JSON.stringify({
          boneMeshPoints: native.point_count || 0,
          boneMeshPolys: native.triangle_count || 0,
          metalMeshPoints: native.metal_point_count || 0,
          metalMeshPolys: native.metal_tri_count || 0,
          ...oldMetrics,
        })

        const bone = normalizePayload(bonePayload)
        const metal = normalizePayload(metalPayload)
        const metrics = JSON.parse(metricsJson)

        const transferables: ArrayBuffer[] = [bone.pointsBuffer, bone.polysBuffer]
        if (metal.pointsBuffer.byteLength > 0) transferables.push(metal.pointsBuffer, metal.polysBuffer)
        return { bone, metal, metrics, _transferables: transferables }
      }
      // Real format mismatch — throw as before
      throw new Error(
        '[Mesh Worker] native result has unexpected format (old .node loaded? ' +
        'expected LayeredMeshNapiResult with bone/metal/metrics_json). ' +
        'Re-run: cd packages/imaging-core && cargo build --release'
      )
    }
    console.log('[Mesh Worker] native bone:', native.bone.points.byteLength, 'bytes,',
      (native.bone.triangleCount ?? native.bone.triangle_count), 'tris')
    console.log('[Mesh Worker] native metal:', native.metal.points.byteLength, 'bytes,',
      (native.metal.triangleCount ?? native.metal.triangle_count), 'tris')

    const bone = normalizePayload(native.bone)
    const metal = normalizePayload(native.metal)

    console.log('[Mesh Worker] normalized metal triangleCount:', metal.triangleCount)

    // Airway channel (optional)
    let airway: LayeredMeshPayload | null = null
    if (native.airway) {
      airway = normalizePayload(native.airway)
      console.log('[Mesh Worker] native airway:', native.airway.points.byteLength, 'bytes,',
        (native.airway.triangleCount ?? native.airway.triangle_count), 'tris')
    }

    // Mandible channel (optional) — lower jaw split for distinct coloring
    let mandible: LayeredMeshPayload | null = null
    if (native.mandible) {
      mandible = normalizePayload(native.mandible)
    }

    // Teeth channel (optional) — roots separated from bone via the PDL gap
    let teeth: LayeredMeshPayload | null = null
    if (native.teeth) {
      teeth = normalizePayload(native.teeth)
    }

    const metrics = JSON.parse(native.metricsJson ?? native.metrics_json)

    // Collect all non-empty ArrayBuffers for transfer
    const transferables: ArrayBuffer[] = [bone.pointsBuffer, bone.polysBuffer]
    if (metal.pointsBuffer.byteLength > 0) transferables.push(metal.pointsBuffer)
    if (metal.polysBuffer.byteLength > 0) transferables.push(metal.polysBuffer)
    if (airway?.pointsBuffer.byteLength ?? 0 > 0) transferables.push(airway!.pointsBuffer)
    if (airway?.polysBuffer.byteLength ?? 0 > 0) transferables.push(airway!.polysBuffer)
    if (mandible?.pointsBuffer.byteLength ?? 0 > 0) transferables.push(mandible!.pointsBuffer)
    if (mandible?.polysBuffer.byteLength ?? 0 > 0) transferables.push(mandible!.polysBuffer)
    if (teeth?.pointsBuffer.byteLength ?? 0 > 0) transferables.push(teeth!.pointsBuffer)
    if (teeth?.polysBuffer.byteLength ?? 0 > 0) transferables.push(teeth!.polysBuffer)

    return { bone, metal, airway, mandible, teeth, metrics, _transferables: transferables }
  },
}

parentPort?.on('message', ({ id, command, args }: { id: number; command: string; args: any[] }) => {
  try {
    const handler = handlers[command]
    if (!handler) throw new Error(`Unknown imaging worker command: ${command}`)
    const result = handler(args)

    // extractAutoBoneMesh returns a normalized result with embedded transfer list
    if (result?._transferables) {
      const transferables = result._transferables as ArrayBuffer[]
      const { _transferables, ...clean } = result
      parentPort?.postMessage({ id, result: clean }, transferables)
      return
    }

    // Fallback: preserve original transfer logic for backward compat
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
      const transferred: ArrayBuffer[] = [points]
      const wrapped: any = { ...result, points }
      if (result?.metal_points && ArrayBuffer.isView(result.metal_points) && result.metal_points.byteLength > 0) {
        const metalPts = result.metal_points.buffer.slice(
          result.metal_points.byteOffset,
          result.metal_points.byteOffset + result.metal_points.byteLength,
        ) as ArrayBuffer
        wrapped.metal_points = metalPts
        transferred.push(metalPts)
      }
      parentPort?.postMessage({ id, result: wrapped }, transferred)
    } else {
      parentPort?.postMessage({ id, result })
    }
  } catch (error: any) {
    parentPort?.postMessage({ id, error: error?.message || String(error) })
  }
})
