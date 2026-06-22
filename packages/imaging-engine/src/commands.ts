// ── HHOYU Imaging Engine — Command Handlers ──
//
// Each handler receives the engine state reference and typed args.
//
// Stateless handlers (Batch B Step 1):
//   engine.ping, engine.health, engine.echo
//
// Stateful handlers (Batch B Step 2):
//   engine.snapshot          — engine diagnostic snapshot
//   volume.create            — register a new volume
//   volume.load              — mark volume as ready (mock)
//   volume.release           — remove a volume
//   volume.getInfo           — get single volume metadata
//   volume.list              — list all volumes
//   volume.setActive         — set active volume

import type { IEngineState } from './engine-state'
import {
  createVolume,
  loadVolume,
  releaseVolume,
  getVolumeInfo,
  listVolumes,
} from './volume-manager'

// ── Public types ──

export interface EngineCommand {
  id: number
  command: string
  args: unknown[]
  startedAt: number
}

export interface EngineResponse {
  id: number
  result?: unknown
  error?: { code: string; message: string }
  elapsedMs: number
}

/**
 * Command handlers receive state ref + args and return a result.
 * Return value is directly sent back to the caller.
 * Throwing an error is caught by message-bus and wrapped as EngineResponse.error.
 */
export type CommandHandler = (state: IEngineState, args: unknown[]) => unknown

// ═══════════════════════════════════════════════════
// ├ Handler registry
// ═══════════════════════════════════════════════════

const handlers: Record<string, CommandHandler> = {
  // ── Stateless (Batch B Step 1 — unchanged) ──
  'engine.ping':   (_state) => ({ pong: true, timestamp: Date.now() }),
  'engine.health': (_state) => ({ status: 'running', uptime: process.uptime() }),
  'engine.echo':   (_state, args) => ({ echo: args[0], received: true }),

  // ── Stateful (Batch B Step 2) ──
  'engine.snapshot': (state) => state.snapshot(),

  'volume.create': (state, args) => createVolume(state, String(args[0] ?? '')),
  'volume.load':   (state, args) => loadVolume(state, String(args[0] ?? ''), args[1] as Record<string, unknown> | undefined),
  'volume.release':  (state, args) => releaseVolume(state, String(args[0] ?? '')),
  'volume.getInfo':  (state, args) => getVolumeInfo(state, String(args[0] ?? '')),
  'volume.list':     (state) => listVolumes(state),

  'volume.setActive': (state, args) => {
    const volId = args[0] === null ? null : String(args[0] ?? '')
    state.setActiveVolume(volId)
    return { activeVolumeId: volId, activeVolume: volId ? state.getActiveVolume() : null }
  },

  // ── Geometry (Batch C Step 1 — pure math, stateless) ──
  'geometry.worldToVoxel': (_state, args) => {
    const { worldToVoxel } = require('./geometry/coordinate-transform')
    return worldToVoxel(args[0], args[1])
  },
  'geometry.voxelToWorld': (_state, args) => {
    const { voxelToWorld } = require('./geometry/coordinate-transform')
    return voxelToWorld(args[0], args[1])
  },
  'geometry.invertMatrix': (_state, args) => {
    const { invertMat3x3 } = require('./geometry/matrix-utils')
    return invertMat3x3(args[0])
  },
  'geometry.roundTripError': (_state, args) => {
    const { coordinateRoundTripError } = require('./geometry/coordinate-transform')
    return coordinateRoundTripError(args[0], args[1])
  },
  'geometry.createVolume': (_state, args) => {
    const { createVolumeGeometry } = require('./geometry/coordinate-transform')
    return createVolumeGeometry(args[0])
  },

  // ── Algorithms (Batch C Step 3 — pure math, stateless) ──
  'spline.catmullRom': (_state, args) => {
    const { catmullRom } = require('./algorithms/spline')
    return catmullRom(args[0], args[1])
  },
  'spline.cleanPoints': (_state, args) => {
    const { cleanPoints } = require('./algorithms/spline')
    return cleanPoints(args[0], args[1])
  },
  'spline.smoothNerveCanal': (_state, args) => {
    const { smoothNerveCanal } = require('./algorithms/spline')
    return smoothNerveCanal(args[0], args[1], args[2])
  },
  'curve.cumulativeLengths': (_state, args) => {
    const { curveCumulativeLengths } = require('./algorithms/curve-math')
    return curveCumulativeLengths(args[0])
  },
  'curve.length': (_state, args) => {
    const { curveLengthMm } = require('./algorithms/curve-math')
    return curveLengthMm(args[0])
  },
  'curve.nearestIndex': (_state, args) => {
    const { nearestCurveIndex } = require('./algorithms/curve-math')
    return nearestCurveIndex(args[0], args[1])
  },
  'curve.indexToCanvasX': (_state, args) => {
    const { curveIndexToCanvasX } = require('./algorithms/curve-math')
    return curveIndexToCanvasX(args[0], args[1], args[2])
  },
  'curve.canvasXToIndex': (_state, args) => {
    const { canvasXToCurveIndex } = require('./algorithms/curve-math')
    return canvasXToCurveIndex(args[0], args[1], args[2])
  },
  'curve.pointArcFraction': (_state, args) => {
    const { curvePointArcFraction } = require('./algorithms/curve-math')
    return curvePointArcFraction(args[0], args[1])
  },

  // ── Execution Graph (Batch C Step 4) ──
  'pipeline.execute': (_state, args) => {
    const { getPipeline } = require('./execution/registry')
    const { executePipeline } = require('./execution/executor')
    const { createContext } = require('./execution/context')
    const name = String(args[0] ?? '')
    const pipeline = getPipeline(name)
    if (!pipeline) throw new Error(`Pipeline not found: ${name}`)
    const ctx = createContext(String(args[1] ?? `req-${Date.now()}`), args[2] || {})
    return executePipeline(pipeline, ctx)
  },
  'pipeline.list': (_state) => {
    const { listPipelines } = require('./execution/registry')
    return listPipelines()
  },

  // ── DICOM Volume Adapter (Batch D Step 1) ──
  'dicom.validate': (_state, args) => {
    const { validateDicomInput } = require('./io/dicom-loader')
    return validateDicomInput(args[0] || {})
  },
  'dicom.normalize': (_state, args) => {
    const { validateDicomInput } = require('./io/dicom-loader')
    const { normalizeVolume } = require('./io/volume-normalizer')
    const volId = String(args[1] ?? `vol-${Date.now()}`)
    const { ok, input, issues } = validateDicomInput(args[0] || {})
    if (!ok || !input) return { ok: false, issues }
    return normalizeVolume(input, volId)
  },
  'dicom.ingest': (state, args) => {
    const { validateDicomInput } = require('./io/dicom-loader')
    const { normalizeVolume } = require('./io/volume-normalizer')
    const { ingestVolume } = require('./io/volume-adapter')
    const volId = String(args[1] ?? `vol-${Date.now()}`)
    const { ok, input, issues: loaderIssues } = validateDicomInput(args[0] || {})
    if (!ok || !input) return { ok: false, issues: loaderIssues }
    const { ok: normOk, model, issues: normIssues } = normalizeVolume(input, volId)
    if (!normOk || !model) return { ok: false, issues: [...loaderIssues, ...normIssues] }
    const result = ingestVolume(state, model)
    // Also store geometry for rendering binder to use
    state.updateVolume(model.volumeId, {
      detail: {
        ...(result.details || {}),
        geometry: {
          dimensions: model.geometry.dimensions,
          spacing: model.geometry.spacing,
          origin: model.geometry.origin,
          direction: model.geometry.direction,
        },
      },
    })
    return { ...result, issues: [...loaderIssues, ...normIssues] }
  },

  // ── Rendering Binder (Batch D Step 2) ──
  'render.buildVolumeDescriptor': (state, args) => {
    const { buildVolumeDescriptor } = require('./rendering/volume-binder')
    const volId = String(args[0] ?? '')
    const vol = state.getVolume(volId)
    if (!vol) return { ok: false, error: { code: 'VOLUME_NOT_FOUND', message: `Volume ${volId} not found` } }
    const geo = (vol.detail?.geometry || {
      dimensions: [vol.metadata?.columns ?? 512, vol.metadata?.rows ?? 512, vol.metadata?.sliceCount ?? 1],
      spacing: [0.3, 0.3, 0.3],
      origin: [0, 0, 0],
      direction: [1,0,0,0,1,0,0,0,1],
    }) as { dimensions: [number,number,number]; spacing: [number,number,number]; origin: [number,number,number]; direction: [number,number,number,number,number,number,number,number,number] }
    const model = {
      volumeId: vol.volumeId,
      metadata: { sliceCount: vol.metadata?.sliceCount ?? 0, rows: vol.metadata?.rows ?? 0, columns: vol.metadata?.columns ?? 0, bitsAllocated: 16, pixelRepresentation: 0 },
      geometry: geo,
      estimatedMemoryBytes: vol.metadata?.estimatedMemoryBytes ?? 0,
      normalized: true,
      createdAt: vol.createdAt,
    }
    return { ok: true, data: buildVolumeDescriptor(model) }
  },
  'render.buildMprDescriptor': (state, args) => {
    const { buildMprDescriptor } = require('./rendering/mpr-binder')
    const volId = String(args[0] ?? '')
    const vol = state.getVolume(volId)
    if (!vol) return { ok: false, error: { code: 'VOLUME_NOT_FOUND', message: `Volume ${volId} not found` } }
    const geo = (vol.detail?.geometry || {
      dimensions: [vol.metadata?.columns ?? 512, vol.metadata?.rows ?? 512, vol.metadata?.sliceCount ?? 1],
      spacing: [0.3, 0.3, 0.3],
      origin: [0, 0, 0],
      direction: [1,0,0,0,1,0,0,0,1],
    }) as any
    const model = {
      volumeId: vol.volumeId,
      metadata: { sliceCount: vol.metadata?.sliceCount ?? 0, rows: vol.metadata?.rows ?? 0, columns: vol.metadata?.columns ?? 0, bitsAllocated: 16, pixelRepresentation: 0 },
      geometry: geo,
      estimatedMemoryBytes: vol.metadata?.estimatedMemoryBytes ?? 0,
      normalized: true,
      createdAt: vol.createdAt,
    }
    return { ok: true, data: buildMprDescriptor(model) }
  },
  'render.selectQuality': (_state, args) => {
    const { selectQualityProfile } = require('./rendering/render-config')
    const model = args[0] as any
    const opts = args[1] as any
    return selectQualityProfile(model, opts)
  },

  // ── Nerve Tracing (Clinical) ──
  'nerve.trace': (_state, args) => {
    const { traceNerveCanal } = require('./algorithms/nerve-tracing/tracing-pipeline')
    return traceNerveCanal(args[0])
  },

  // ── Interaction Sync (Batch D Step 3) ──
  'interaction.process': (_state, args) => {
    const { processInteractionEvent } = require('./interaction/sync-engine')
    return processInteractionEvent(args[0])
  },
  'interaction.batch': (_state, args) => {
    const { processInteractionBatch } = require('./interaction/sync-engine')
    return processInteractionBatch(args[0] || [])
  },
  'interaction.release': (_state, args) => {
    const { releaseInteractionState } = require('./interaction/sync-engine')
    releaseInteractionState(String(args[0] ?? ''))
    return { ok: true }
  },

  // ── Mesh / Actor Descriptors (Batch D Step 5) ──
  'mesh.splineToPolyline': (_state, args) => {
    const { splineToPolyline } = require('./mesh/spline-to-polyline')
    return splineToPolyline(args[0])
  },
  'mesh.curveToPolyline': (_state, args) => {
    const { curveToPolyline } = require('./mesh/curve-to-polyline')
    return curveToPolyline(args[0], args[1])
  },
  'mesh.buildNerveCanalActor': (_state, args) => {
    const { buildNerveCanalActor } = require('./mesh/mesh-builder')
    return buildNerveCanalActor(args[0], args[1])
  },
  'mesh.buildCprArchActor': (_state, args) => {
    const { buildCprArchActor } = require('./mesh/mesh-builder')
    return buildCprArchActor(args[0], args[1])
  },
  // ── Native Core smoke test ──
  'native.ping': (_state, _args) => {
    const { loadNativeCore, nativeCoreStatus } = require('./native-loader')
    const native = loadNativeCore() // force load attempt
    const status = nativeCoreStatus()
    if (!native) return { ok: false, loaded: false, error: 'native core not available', detail: status }
    try {
      const exports = Object.keys(native).filter(k => typeof native[k] === 'function')
      return { ok: true, loaded: true, apiCount: exports.length, exports: exports }
    } catch (e: any) {
      return { ok: false, loaded: true, error: e?.message ?? 'unknown' }
    }
  },
  // ── Read-only diagnostics (no force load) ──
  'native.diagnostics': (_state, _args) => {
    const { nativeCoreStatus } = require('./native-loader')
    return { ...nativeCoreStatus(), readOnly: true }
  },
  // ── Native mesh refine smoke test (simple triangle) ──
  'native.smokeTest': (_state, _args) => {
    const { loadNativeCore } = require('./native-loader')
    const native = loadNativeCore()
    if (!native?.nativeRefineMeshPolydata && !native?.native_refine_mesh_polydata)
      return { ok: false, error: 'nativeRefineMeshPolydata not in exports' }
    const refineFn = native.nativeRefineMeshPolydata || native.native_refine_mesh_polydata
    try {
      const result = refineFn(
        [0, 0, 0, 1, 0, 0, 0, 1, 0],  // points: triangle
        [3, 0, 1, 2],                    // polys: single triangle
        true, true, 2.0, true            // clean, fill_holes, hole_size, recompute_normals
      )
      return {
        ok: result?.ok ?? false,
        nativeOk: result?.ok ?? false,
        pointsCount: result?.points?.length ?? 0,
        polysCount: result?.polys?.length ?? 0,
        metrics: result?.metrics ?? null,
      }
    } catch (e: any) {
      return { ok: false, error: e?.message ?? 'smoke test crashed', stack: e?.stack?.slice?.(0, 500) }
    }
  },
  // ── PolyData Round Trip (no native modification — echo only) ──
  'native.echoPolyData': (_state, args) => {
    const t0 = performance.now()
    const input = args[0] as any
    if (!input?.points || !input?.polys) return { ok: false, error: 'missing points or polys' }
    const points = input.points; const polys = input.polys; const bounds = input.bounds ?? [0,0,0,0,0,0]
    const ms = Math.round(performance.now() - t0)
    return { ok: true, pointCount: (points as any)?.length ?? 0, polyCount: (polys as any)?.length ?? 0, points, polys, bounds, ms }
  },
  // ── CleanPolyData refinement (VTK.js in worker, future: native core) ──
  'native.cleanPolyData': (_state, args) => {
    const t0 = performance.now()
    const input = args[0] as any
    if (!input?.points || !input?.polys) return { ok: false, error: 'missing points or polys' }

    try {
      // Load VTK.js filters in worker context
      const vtkCleanPolyData = require('@kitware/vtk.js/Filters/Core/CleanPolyData')
      // Reconstruct PolyData from received buffers
      const vtkPolyData = require('@kitware/vtk.js/Common/DataModel/PolyData')
      const vtkPoints = require('@kitware/vtk.js/Common/Core/Points')
      const vtkCellArray = require('@kitware/vtk.js/Common/Core/CellArray')

      const pts = input.points
      const cells = input.polys
      const boundsBefore = input.bounds ?? [0,0,0,0,0,0]

      // Build vtkPoints from flat Float32Array
      const pd = vtkPolyData.default.newInstance()
      const vPoints = vtkPoints.default.newInstance()
      const floatArr = new Float32Array(pts)
      vPoints.setData(floatArr, 3) // 3 components per point
      pd.setPoints(vPoints)

      // Build vtkCellArray (polys) from flat Int32Array [n,i0,i1,i2, n,i0,i1,i2,...]
      const vCells = vtkCellArray.default.newInstance()
      const intArr = new Int32Array(cells)
      vCells.setData(intArr)
      pd.setPolys(vCells)

      const pointsBefore = vPoints.getNumberOfPoints?.() ?? pts.length / 3
      const polysBefore = vCells.getNumberOfCells?.() ?? 0

      // Run vtkCleanPolyData
      const cleaner = vtkCleanPolyData.default.newInstance(input.options ?? {})
      cleaner.setInputData(pd)
      const out = cleaner.getOutputData()

      // Extract refined points/polys
      const outPoints = out.getPoints?.()
      const outPolys = out.getPolys?.()
      const refinedPoints = outPoints?.getData?.() ?? new Float32Array(0)
      const refinedPolys = outPolys?.getData?.() ?? new Int32Array(0)
      const boundsAfter = out.getBounds?.() ?? [0,0,0,0,0,0]
      const pointsAfter = outPoints?.getNumberOfPoints?.() ?? 0
      const polysAfter = outPolys?.getNumberOfCells?.() ?? 0

      const boundsDelta = boundsAfter.map((v: number, i: number) => Math.abs(v - boundsBefore[i]))
      const nativeMs = Math.round(performance.now() - t0)

      return {
        ok: true,
        points: Array.from(refinedPoints),
        polys: Array.from(refinedPolys),
        metrics: {
          pointsBefore, pointsAfter, removedPoints: pointsBefore - pointsAfter,
          polysBefore, polysAfter, removedCells: polysBefore - polysAfter,
          boundsBefore, boundsAfter, boundsDelta,
          maxBoundsDelta: Math.max(...boundsDelta),
        },
        nativeMs,
      }
    } catch (e: any) {
      return { ok: false, fallback: true, error: e?.message ?? 'cleanPolyData failed' }
    }
  },
}

// ═══════════════════════════════════════════════════
// ├ Public API
// ═══════════════════════════════════════════════════

export function executeCommand(state: IEngineState, command: string, args: unknown[]): unknown {
  const handler = handlers[command]
  if (!handler) throw new Error(`Unknown engine command: ${command}`)
  return handler(state, args)
}

export function listCommands(): string[] {
  return Object.keys(handlers)
}
