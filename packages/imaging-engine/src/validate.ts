// ── HHOYU Imaging Engine — Command Validator ──
//
// Validates incoming commands BEFORE execution.
// Returns a structured error or passes through to the handler.
//
// Validates:
//   1. Required args are present and well-formed
//   2. volumeId targets exist for stateful commands
//   3. Runtime invariants (e.g., can't load a non-existent volume)

import type { IEngineState } from './engine-state'

export interface ValidationError {
  code: string
  message: string
}

export interface ValidationResult {
  ok: boolean
  error?: ValidationError
}

// ── Per-command validation rules ──

interface CommandSpec {
  /** Required args count (minimum) */
  minArgs?: number
  /** Whether volumeId (args[0]) must exist in state */
  requireVolume?: boolean
  /** Whether volumeId must NOT exist (for create) */
  forbidExistingVolume?: boolean
}

const COMMAND_SPECS: Record<string, CommandSpec> = {
  // Stateless — no validation needed
  'engine.ping':    {},
  'engine.health':  {},
  'engine.echo':    {},
  'engine.snapshot': {},

  // Volume lifecycle
  'volume.create':   { minArgs: 1, forbidExistingVolume: true },
  'volume.load':     { minArgs: 1, requireVolume: true },
  'volume.release':  { minArgs: 1, requireVolume: true },
  'volume.getInfo':  { minArgs: 1, requireVolume: true },
  'volume.list':     {},
  'volume.setActive': { minArgs: 1, requireVolume: true },
}

// ── Public API ──

export function validateCommand(
  state: IEngineState,
  command: string,
  args: unknown[],
): ValidationResult {
  const spec = COMMAND_SPECS[command]

  // Unknown command — let the handler throw (backward compat)
  if (!spec) return { ok: true }

  // ── Arg count check ──
  if (spec.minArgs && args.length < spec.minArgs) {
    return {
      ok: false,
      error: {
        code: 'INVALID_ARGS',
        message: `Command '${command}' requires at least ${spec.minArgs} argument(s), got ${args.length}`,
      },
    }
  }

  // ── Volume existence checks ──
  const volumeId = args[0] ? String(args[0]) : ''

  if (spec.requireVolume && !volumeId) {
    return {
      ok: false,
      error: {
        code: 'INVALID_ARGS',
        message: `Command '${command}' requires a non-empty volumeId`,
      },
    }
  }

  if (spec.requireVolume && volumeId) {
    const volume = state.getVolume(volumeId)
    if (!volume) {
      return {
        ok: false,
        error: {
          code: 'VOLUME_NOT_FOUND',
          message: `Volume '${volumeId}' not found. Call volume.create first.`,
        },
      }
    }
  }

  if (spec.forbidExistingVolume && volumeId) {
    const volume = state.getVolume(volumeId)
    if (volume) {
      return {
        ok: false,
        error: {
          code: 'VOLUME_ALREADY_LOADED',
          message: `Volume '${volumeId}' already exists (status: ${volume.status})`,
        },
      }
    }
  }

  return { ok: true }
}

/**
 * Check all volumes for consistency violations.
 * Returns an array of issues (empty = clean).
 */
export function validateAllVolumes(state: IEngineState): ValidationError[] {
  const issues: ValidationError[] = []
  const volumes = state.listVolumes()
  const activeId = state.snapshot().activeVolumeId

  // Active volume must exist
  if (activeId && !volumes.some(v => v.volumeId === activeId)) {
    issues.push({
      code: 'STATE_INCONSISTENT',
      message: `Active volume '${activeId}' not found in volumes map`,
    })
  }

  // No volume should be 'loading' indefinitely (> 60s)
  const now = Date.now()
  for (const vol of volumes) {
    if (vol.status === 'loading') {
      const age = now - new Date(vol.createdAt).getTime()
      if (age > 60_000) {
        issues.push({
          code: 'STALE_LOADING',
          message: `Volume '${vol.volumeId}' has been loading for ${Math.round(age / 1000)}s`,
        })
      }
    }
  }

  return issues
}
