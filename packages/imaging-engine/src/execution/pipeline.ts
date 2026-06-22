// ── HHOYU Imaging Engine — Pipeline Definition ──

import type { ExecutionContext } from './context'

/**
 * A single pipeline step.
 * Receives the context, mutates it, and returns it.
 * If ctx.error is set, subsequent steps are skipped.
 */
export type PipelineStep = (ctx: ExecutionContext) => ExecutionContext

/**
 * A pipeline is a named sequence of steps.
 */
export interface Pipeline {
  name: string
  steps: PipelineStep[]
}

/**
 * Pipeline execution result.
 */
export interface PipelineResult {
  requestId: string
  pipelineName: string
  ok: boolean
  outputs: Record<string, unknown>
  error?: { code: string; message: string; step: string }
  elapsedMs: number
  stepTimings: Array<{ step: string; elapsedMs: number }>
}

// ── Step factory helpers ──

/** Create a step from a pure function: (ctx) => { ctx.intermediates[key] = fn(...) } */
export function createStep(
  name: string,
  fn: (ctx: ExecutionContext) => void,
): PipelineStep {
  return (ctx: ExecutionContext) => {
    ctx.currentStep = name
    if (ctx.error) return ctx // skip if already errored

    const start = Date.now()
    try {
      fn(ctx)
    } catch (err: unknown) {
      ctx.error = {
        code: 'PIPELINE_STEP_ERROR',
        message: err instanceof Error ? err.message : String(err),
      }
    }
    ctx.stepTimings.push({ step: name, elapsedMs: Date.now() - start })
    return ctx
  }
}

/** Create a geometry transform step: ctx.inputs[key] → worldToVoxel → ctx.intermediates[outKey] */
export function createGeometryStep(
  name: string,
  fn: (ctx: ExecutionContext) => void,
): PipelineStep {
  return createStep(`geometry.${name}`, fn)
}

/** Create an algorithm step */
export function createAlgorithmStep(
  name: string,
  fn: (ctx: ExecutionContext) => void,
): PipelineStep {
  return createStep(`algorithm.${name}`, fn)
}
