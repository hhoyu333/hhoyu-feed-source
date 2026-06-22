// ── HHOYU Desktop — Engine Bootstrap ──
//
// Eagerly starts the imaging engine Worker at app boot.
// This replaces the lazy spawn in engine-bridge.ts.
//
// The bridge still handles IPC, but the worker is alive before
// the renderer window loads.

import { Worker } from 'worker_threads'
import * as path from 'path'
import * as fs from 'fs'
import { app } from 'electron'

const HEALTH_TIMEOUT_MS = 3000

let engineWorker: Worker | null = null
let engineReady = false
let engineError: string | null = null
// Monotonic generation. Every worker callback closes over the generation it
// was created in and no-ops if it no longer matches the current one. This
// prevents a stale (old) worker's late `error`/`exit`/`message` events from
// clobbering the state of a freshly started worker during a restart.
let engineGeneration = 0

/**
 * Resolve the engine.js path for dev or production.
 */
export function resolveEnginePath(): string {
  if (app.isPackaged) {
    return path.resolve(process.resourcesPath, 'imaging-engine', 'engine.js')
  }

  // Dev: compiled JS in packages/imaging-engine/dist/
  // __dirname = desktop/dist/bootstrap/ → up 3 to project root
  const devPath = path.resolve(
    __dirname,
    '../../../packages/imaging-engine/dist/engine.js',
  )

  if (fs.existsSync(devPath)) return devPath

  // Fallback: try src/engine.ts (if ts-node is available — unlikely)
  console.warn('[EngineBootstrap] Compiled engine not found at:', devPath)
  throw new Error(
    'Imaging engine not compiled. Run: cd packages/imaging-engine && npx tsc',
  )
}

/**
 * Start the engine worker and wait for health confirmation.
 */
export function startEngine(): Promise<void> {
  return new Promise((resolve, reject) => {
    const myGen = ++engineGeneration
    try {
      const enginePath = resolveEnginePath()
      console.log('[Bootstrap] Starting engine worker:', enginePath)

      const worker = new Worker(enginePath, { workerData: {} })
      engineWorker = worker

      const healthTimeout = setTimeout(() => {
        // Health check timed out: this worker is dead weight. Tear it down
        // explicitly so it cannot linger or emit late events, and clear the
        // engineWorker reference only if it still points at this worker.
        worker.removeListener('message', healthHandler)
        worker.removeListener('error', onError)
        worker.removeListener('exit', onExit)
        worker.terminate().catch(() => {})
        if (engineWorker === worker) engineWorker = null
        if (engineGeneration === myGen) engineReady = false
        reject(new Error('Engine worker health check timed out'))
      }, HEALTH_TIMEOUT_MS)

      const onError = (err: Error) => {
        if (myGen !== engineGeneration) return // stale worker event
        clearTimeout(healthTimeout)
        worker.removeListener('message', healthHandler)
        engineError = err.message
        engineReady = false
        if (engineWorker === worker) engineWorker = null
        console.error('[Bootstrap] Engine worker error:', err.message)
        reject(err)
      }

      const onExit = (code: number) => {
        if (myGen !== engineGeneration) return // stale worker event
        clearTimeout(healthTimeout)
        worker.removeListener('message', healthHandler)
        engineReady = false
        if (engineWorker === worker) engineWorker = null
        if (code !== 0) {
          engineError = `Engine exited with code ${code}`
          console.error('[Bootstrap] Engine exited:', code)
        }
      }

      const healthHandler = (msg: { id: number; result?: unknown }) => {
        if (myGen !== engineGeneration) return // stale worker event
        if (msg.id === 0 && msg.result) {
          clearTimeout(healthTimeout)
          worker.removeListener('error', onError)
          worker.removeListener('exit', onExit)
          engineReady = true
          engineError = null
          console.log('[Bootstrap] Engine worker healthy:', msg.result)
          resolve()
        }
      }

      worker.on('error', onError)
      worker.on('exit', onExit)
      worker.on('message', healthHandler)

      // Send a health check immediately
      worker.postMessage({
        id: 0,
        command: 'engine.health',
        args: [],
        startedAt: Date.now(),
      })

    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      engineError = message
      if (engineGeneration === myGen) engineReady = false
      console.error('[Bootstrap] Failed to start engine:', message)
      reject(err)
    }
  })
}

/**
 * Get the current engine worker instance.
 */
export function getEngineWorker(): Worker | null {
  return engineWorker
}

/**
 * Check if the engine is ready.
 */
export function isEngineReady(): boolean {
  return engineReady
}

/**
 * Get the last engine error, if any.
 */
export function getEngineError(): string | null {
  return engineError
}

/**
 * Stop the engine worker gracefully.
 *
 * Returns a Promise that resolves once the worker has actually terminated.
 * Bumping engineGeneration invalidates every in-flight callback bound to the
 * old worker, so any late `error`/`exit`/`message` events from it are ignored.
 *
 * `force` should be false when the caller can await (e.g. tryRestart); in the
 * app `quit` hook the process is exiting anyway, so callers there may ignore
 * the returned Promise.
 */
export async function stopEngine(): Promise<void> {
  const worker = engineWorker
  engineGeneration++ // invalidate stale callbacks first
  engineWorker = null
  engineReady = false
  if (worker) {
    try {
      await worker.terminate()
    } catch {
      // terminate() rejection should not block shutdown / restart.
    }
    console.log('[Bootstrap] Engine worker stopped')
  }
}
