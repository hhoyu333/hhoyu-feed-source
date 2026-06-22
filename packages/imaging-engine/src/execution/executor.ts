// ── HHOYU Imaging Engine — Pipeline Executor ──
//
// Runs a Pipeline against an ExecutionContext.
// Each step receives the context in order. If any step sets ctx.error,
// subsequent steps are skipped and execution terminates early.

import type { Pipeline, PipelineResult } from './pipeline'
import type { ExecutionContext } from './context'

/**
 * Execute a pipeline against a context.
 * Returns a PipelineResult with outputs and timing information.
 */
export function executePipeline(
  pipeline: Pipeline,
  ctx: ExecutionContext,
): PipelineResult {
  const startedAt = Date.now()

  for (const step of pipeline.steps) {
    step(ctx)

    if (ctx.error) {
      return {
        requestId: ctx.requestId,
        pipelineName: pipeline.name,
        ok: false,
        outputs: ctx.outputs,
        error: {
          code: ctx.error.code,
          message: ctx.error.message,
          step: ctx.currentStep,
        },
        elapsedMs: Date.now() - startedAt,
        stepTimings: ctx.stepTimings,
      }
    }
  }

  return {
    requestId: ctx.requestId,
    pipelineName: pipeline.name,
    ok: true,
    outputs: ctx.outputs,
    elapsedMs: Date.now() - startedAt,
    stepTimings: ctx.stepTimings,
  }
}
