// ── HHOYU Desktop — App Bootstrap ──
//
// Orchestrates the full startup sequence.
// Called from main.ts: app.whenReady → bootstrap()
//
// Boot order:
//   1. verify native module availability
//   2. start engine worker (eager)
//   3. verify engine health
//   4. create window + load renderer
//   5. start process heartbeat

import { BrowserWindow } from 'electron'
import { startEngine } from './engine-bootstrap'
import { startHeartbeat } from './process-manager'
import { checkRuntime } from './runtime-checker'

export interface BootstrapResult {
  success: boolean
  engineReady: boolean
  totalMs: number
  errors: string[]
}

/**
 * Run the full bootstrap sequence.
 * Called once from main.ts on app.whenReady.
 */
export async function bootstrap(
  createWindowFn: () => BrowserWindow,
): Promise<BootstrapResult> {
  const startedAt = Date.now()
  const errors: string[] = []
  console.log('[App] ═══ HHOYU Imaging Engine v1.0 ═══')
  console.log('[App] Boot sequence starting...')

  // ── Phase 1: Runtime check ──
  console.log('[Bootstrap] Phase 1: Runtime check...')
  const runtime = checkRuntime()
  if (!runtime.gpuReady) errors.push('GPU not ready')
  console.log(`[Bootstrap]   GPU: ${runtime.gpuReady ? 'OK' : 'FAIL'}`)
  console.log(`[Bootstrap]   Native module: ${runtime.nativeModuleReady ? 'OK' : 'JS fallback'}`)

  // ── Phase 2: Start engine ──
  console.log('[Bootstrap] Phase 2: Starting engine worker...')
  let engineReady = false
  try {
    // 5s timeout — if engine doesn't respond, continue without it
    await Promise.race([
      startEngine(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('Engine start timed out after 5s')), 5000)),
    ])
    engineReady = true
    console.log('[Bootstrap]   Engine: OK')
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    errors.push(`Engine start failed: ${msg}`)
    console.error('[Bootstrap]   Engine: FAILED —', msg)
    // Continue without engine — UI still loads, just imaging features unavailable
  }

  // ── Phase 3: Create window ──
  console.log('[Bootstrap] Phase 3: Creating window...')
  const window = createWindowFn()
  console.log('[Bootstrap]   Window: OK')

  // ── Phase 4: Start heartbeat ──
  // Decision: start the watchdog even if the engine failed to boot. The first
  // heartbeat tick will find no ready worker and immediately attempt a restart,
  // so first-boot engine failures become self-healing instead of permanent.
  console.log('[Bootstrap] Phase 4: Starting heartbeat...')
  startHeartbeat()

  const totalMs = Date.now() - startedAt
  console.log(`[App] ✓ Boot complete in ${totalMs}ms`)
  console.log(`[App]   Engine: ${engineReady ? 'RUNNING' : 'UNAVAILABLE'}`)
  if (errors.length) console.log(`[App]   Warnings: ${errors.join('; ')}`)
  console.log('[App] READY')

  return {
    success: engineReady,
    engineReady,
    totalMs,
    errors,
  }
}
