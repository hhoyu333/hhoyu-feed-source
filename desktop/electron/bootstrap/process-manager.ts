// ── HHOYU Desktop — Process Manager ──
//
// Watchdog that monitors engine health and auto-restarts on crash.
// Runs a heartbeat check every 5 seconds.

import { getEngineWorker, isEngineReady, startEngine, stopEngine } from './engine-bootstrap'

const HEARTBEAT_INTERVAL_MS = 5000
const HEARTBEAT_TIMEOUT_MS = 4000
const MAX_CONSECUTIVE_FAILURES = 3

let heartbeatTimer: NodeJS.Timeout | null = null
let consecutiveFailures = 0
let totalRestarts = 0
let restarting = false
let pingInFlight = false

/**
 * Start the health heartbeat.
 *
 * Even when the engine failed to boot, we start the heartbeat so the watchdog
 * can recover it: on the first tick that finds no ready worker, we trigger an
 * immediate restart attempt (instead of waiting for MAX_CONSECUTIVE_FAILURES).
 * This makes first-boot engine failures self-healing.
 */
export function startHeartbeat(): void {
  if (heartbeatTimer) return

  heartbeatTimer = setInterval(heartbeatTick, HEARTBEAT_INTERVAL_MS)
  console.log('[ProcessManager] Heartbeat started (5s interval)')
}

function recordFailure(reason: string): void {
  consecutiveFailures++
  console.warn(
    `[ProcessManager] Engine heartbeat failed (${consecutiveFailures}/${MAX_CONSECUTIVE_FAILURES}): ${reason}`,
  )

  if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
    void tryRestart()
  }
}

async function heartbeatTick(): Promise<void> {
  if (restarting) return

  // A ping from the previous tick never came back → worker hung (alive but
  // unresponsive). Count it as a failure and do not stack another ping.
  if (pingInFlight) {
    pingInFlight = false
    recordFailure('previous ping did not respond in time')
    return
  }

  const worker = getEngineWorker()

  // No worker at all, or worker present but never reached ready state.
  // Decision: first-boot self-heal → immediate restart instead of waiting.
  if (!worker || !isEngineReady()) {
    if (!worker) {
      // Truly no worker instance: tryRestart will spawn a fresh one.
      recordFailure('engine worker not present')
    } else {
      recordFailure('engine worker present but not ready')
    }
    return
  }

  // Single in-flight ping with its own response timeout.
  pingInFlight = true
  const id = Date.now()
  let settled = false

  const pingHandler = (msg: { id: number; result?: { pong?: boolean } }) => {
    if (msg.id !== id) return
    if (settled) return
    settled = true
    clearTimeout(timer)
    worker.removeListener('message', pingHandler)
    pingInFlight = false
    if (msg.result?.pong) {
      consecutiveFailures = 0 // healthy
    } else {
      recordFailure('ping returned no pong')
    }
  }

  const timer = setTimeout(() => {
    if (settled) return
    settled = true
    worker.removeListener('message', pingHandler) // always clean up listener
    pingInFlight = false
    recordFailure('ping timed out')
  }, HEARTBEAT_TIMEOUT_MS)

  try {
    worker.on('message', pingHandler)
    worker.postMessage({
      id,
      command: 'engine.ping',
      args: [],
      startedAt: Date.now(),
    })
  } catch (err: unknown) {
    if (!settled) {
      settled = true
      clearTimeout(timer)
      worker.removeListener('message', pingHandler)
      pingInFlight = false
      recordFailure(`ping postMessage threw: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
}

/**
 * Attempt to restart the engine worker.
 */
export async function tryRestart(): Promise<boolean> {
  if (restarting) return false
  restarting = true
  console.log('[ProcessManager] Restarting engine worker...')

  try {
    await stopEngine() // fully terminate + invalidate stale callbacks
    await startEngine()
    consecutiveFailures = 0
    totalRestarts++
    console.log(`[ProcessManager] Engine restarted successfully (total restarts: ${totalRestarts})`)
    return true
  } catch (err: unknown) {
    console.error(
      '[ProcessManager] Engine restart failed:',
      err instanceof Error ? err.message : String(err),
    )
    consecutiveFailures = MAX_CONSECUTIVE_FAILURES
    return false
  } finally {
    restarting = false
  }
}

/**
 * Stop the heartbeat.
 */
export function stopHeartbeat(): void {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
    console.log('[ProcessManager] Heartbeat stopped')
  }
}

/**
 * Get process manager stats.
 */
export function getStats() {
  return {
    consecutiveFailures,
    totalRestarts,
    engineReady: isEngineReady(),
  }
}
