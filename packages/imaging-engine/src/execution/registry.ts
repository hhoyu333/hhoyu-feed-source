// ── HHOYU Imaging Engine — Pipeline Registry ──
//
// Pre-built pipelines wrapping geometry + algorithms.
// Renderer calls these instead of raw algorithm functions.

import type { Pipeline } from './pipeline'
import { createGeometryStep, createAlgorithmStep } from './pipeline'
import type { ExecutionContext } from './context'
import { catmullRom, cleanPoints } from '../algorithms/spline'
import { curveCumulativeLengths, curveLengthMm, nearestCurveIndex, curveIndexToCanvasX } from '../algorithms/curve-math'

// ── Nerve Canal Pipeline ──
// Input:  ctx.inputs.points, ctx.inputs.subdivisions
// Output: ctx.outputs.smoothed, ctx.outputs.count

const nerveCanalPipeline: Pipeline = {
  name: 'nerve-canal',
  steps: [
    createAlgorithmStep('cleanPoints', (ctx) => {
      const pts = ctx.inputs.points as any[]
      ctx.intermediates.cleaned = cleanPoints(pts, 0.05)
    }),
    createAlgorithmStep('catmullRom', (ctx) => {
      const pts = ctx.intermediates.cleaned as any[]
      const sub = (ctx.inputs.subdivisions as number) ?? 8
      ctx.outputs.smoothed = catmullRom(pts, sub)
      ctx.outputs.count = (ctx.outputs.smoothed as any[]).length
    }),
  ],
}

// ── Curve Info Pipeline ──
// Input:  ctx.inputs.points
// Output: ctx.outputs.length, ctx.outputs.cumulativeLengths, ctx.outputs.count

const curveInfoPipeline: Pipeline = {
  name: 'curve-info',
  steps: [
    createAlgorithmStep('cumulativeLengths', (ctx) => {
      const pts = ctx.inputs.points as any[]
      ctx.outputs.cumulativeLengths = curveCumulativeLengths(pts)
    }),
    createAlgorithmStep('length', (ctx) => {
      const pts = ctx.inputs.points as any[]
      ctx.outputs.length = curveLengthMm(pts)
      ctx.outputs.count = pts.length
    }),
  ],
}

// ── Curve Query Pipeline ──
// Input:  ctx.inputs.points, ctx.inputs.queryPoint, ctx.inputs.width (optional)
// Output: ctx.outputs.nearestIndex, ctx.outputs.canvasX, ctx.outputs.arcFraction

const curveQueryPipeline: Pipeline = {
  name: 'curve-query',
  steps: [
    createAlgorithmStep('nearestIndex', (ctx) => {
      const curve = ctx.inputs.points as any[]
      const pt = ctx.inputs.queryPoint as any
      ctx.outputs.nearestIndex = nearestCurveIndex(curve, pt)
    }),
    createAlgorithmStep('canvasX', (ctx) => {
      const curve = ctx.inputs.points as any[]
      const idx = ctx.outputs.nearestIndex as number
      const w = (ctx.inputs.width as number) ?? 800
      ctx.outputs.canvasX = curveIndexToCanvasX(curve, idx, w)
    }),
  ],
}

// ── Registry ──

const registry = new Map<string, Pipeline>()

registry.set(nerveCanalPipeline.name, nerveCanalPipeline)
registry.set(curveInfoPipeline.name, curveInfoPipeline)
registry.set(curveQueryPipeline.name, curveQueryPipeline)

export function getPipeline(name: string): Pipeline | undefined {
  return registry.get(name)
}

export function listPipelines(): string[] {
  return Array.from(registry.keys())
}
