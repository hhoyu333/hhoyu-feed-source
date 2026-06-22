// ── HHOYU Imaging Engine — Message Bus ──
//
// Unified command pipeline (Batch B Finalization):
//   validate → execute(state) → snapshot-check → response
//
// If validation fails → return error (never execute)
// If execution throws → catch → return INTERNAL_ERROR
// Snapshot check runs only in dev mode, logs warnings on mismatch

import type { EngineCommand, EngineResponse } from './commands'
import { executeCommand } from './commands'
import { EngineState } from './engine-state'
import { validateCommand, validateAllVolumes } from './validate'
import { validateSnapshot } from './snapshot-validator'

const engineState = new EngineState()
const DEFAULT_TIMEOUT_MS = 5000

function buildError(id: number, code: string, message: string, elapsedMs = 0): EngineResponse {
  return { id, error: { code, message }, elapsedMs }
}

/**
 * Unified command pipeline.
 *
 * Phase 1: VALIDATE — check input correctness, volume existence, invariants
 * Phase 2: EXECUTE — run handler with EngineState
 * Phase 3: CHECK   — (dev) run snapshot validator, warn on inconsistencies
 * Phase 4: RESPOND — wrap result in EngineResponse envelope
 */
export function handleMessage(command: EngineCommand): EngineResponse {
  const startedAt = Date.now()

  // Phase 0: Queue-time timeout guard
  const queueTime = startedAt - command.startedAt
  if (queueTime > DEFAULT_TIMEOUT_MS) {
    return buildError(
      command.id,
      'TIMEOUT',
      `Command queued for ${queueTime}ms before execution`,
    )
  }

  // ── Phase 1: VALIDATE ──
  const validation = validateCommand(engineState, command.command, command.args)
  if (!validation.ok) {
    return buildError(
      command.id,
      validation.error!.code,
      validation.error!.message,
      Date.now() - startedAt,
    )
  }

  // ── Phase 2: EXECUTE ──
  let result: unknown
  try {
    result = executeCommand(engineState, command.command, command.args)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    return buildError(command.id, 'INTERNAL_ERROR', message, Date.now() - startedAt)
  }

  const elapsedMs = Date.now() - startedAt

  // ── Phase 3: CHECK (dev-only self-consistency) ──
  const snapshotCheck = validateSnapshot(engineState)
  if (!snapshotCheck.allPassed) {
    const failures = snapshotCheck.checks.filter(c => !c.passed)
    console.warn('[ImagingEngine] Snapshot inconsistency detected:', failures)
  }

  // Periodic volume health scan (every 10 commands)
  // Using a counter on the state.uptime would be wasteful; using modulo would
  // make it predictable. Instead, use randomized sampling: ~10% of commands.
  if (Math.random() < 0.1) {
    const volumeIssues = validateAllVolumes(engineState)
    if (volumeIssues.length > 0) {
      console.warn('[ImagingEngine] Volume health issues:', volumeIssues)
    }
  }

  // ── Phase 4: RESPOND ──
  return {
    id: command.id,
    result,
    elapsedMs,
  }
}

/**
 * Set up the worker message listener.
 */
export function startWorker(parentPort: any): void {
  if (!parentPort) {
    console.error('[ImagingEngine] No parentPort — running standalone')
    return
  }

  parentPort.on('message', (command: EngineCommand) => {
    const response = handleMessage(command)
    parentPort.postMessage(response)
  })

  const { listCommands } = require('./commands')
  console.log(
    '[ImagingEngine] Worker ready, pipeline: validate→execute→check→respond',
    `(${listCommands().length} commands)`,
  )
}
