// ── HHOYU Imaging Engine — Electron Main Process Bridge ──
//
// IPC handlers for renderer ↔ engine communication.
// The engine Worker is started by bootstrap/engine-bootstrap.ts at app boot.
// IPC handlers are registered eagerly (even before engine is ready).

import { ipcMain } from 'electron'
import { Worker } from 'worker_threads'

const TIMEOUT_MS = 5000

let nextId = 1

// Each pending request remembers which worker it was sent to, so that when a
// worker exits we can reject exactly that worker's pending requests instead of
// waiting TIMEOUT_MS for them to time out.
const pendingRequests = new Map<
  number,
  {
    resolve: (value: unknown) => void
    reject: (reason: Error) => void
    timer: NodeJS.Timeout
    worker: Worker
  }
>()

// Track which workers already have the shared 'message'/'exit' listeners
// attached. Using a WeakSet means a per-worker binding that is GC'd together
// with the worker — and crucially, a freshly started (post-restart) worker is
// NOT in the set, so its listeners get attached. This replaces the old
// module-level boolean that was never reset and caused the new worker after a
// restart to never receive a message listener.
const attachedWorkers = new WeakSet<Worker>()

function getWorker(): Worker | null {
  try {
    const { getEngineWorker } = require('../bootstrap/engine-bootstrap')
    return getEngineWorker()
  } catch {
    return null
  }
}

function failPendingForWorker(worker: Worker, reason: string): void {
  for (const [id, pending] of pendingRequests) {
    if (pending.worker !== worker) continue
    clearTimeout(pending.timer)
    pendingRequests.delete(id)
    pending.reject(new Error(reason))
  }
}

function attachWorkerHandlers(worker: Worker): void {
  if (attachedWorkers.has(worker)) return
  attachedWorkers.add(worker)

  worker.on('message', (response: { id: number; result?: unknown; error?: { code: string; message: string }; elapsedMs?: number }) => {
    const pending = pendingRequests.get(response.id)
    if (!pending) return
    if (pending.worker !== worker) return // response arrived on the wrong worker; ignore

    clearTimeout(pending.timer)
    pendingRequests.delete(response.id)

    if (response.error) {
      pending.reject(new Error(`[${response.error.code}] ${response.error.message}`))
    } else {
      pending.resolve({
        requestId: response.id,
        ok: true,
        data: response.result,
        elapsedMs: response.elapsedMs ?? 0,
      })
    }
  })

  // As soon as a worker exits, fail every request still waiting on it instead
  // of letting each one sit through the full TIMEOUT_MS.
  worker.on('exit', () => {
    failPendingForWorker(worker, 'Engine worker exited before responding')
  })
}

function sendWorkerCommand(command: string, args: unknown[] = []): Promise<unknown> {
  const worker = getWorker()
  if (!worker) {
    return Promise.reject(new Error('Engine worker not started yet. Please wait for bootstrap.'))
  }

  attachWorkerHandlers(worker)

  return new Promise((resolve, reject) => {
    const id = nextId++

    const timer = setTimeout(() => {
      pendingRequests.delete(id)
      reject(new Error(`Engine command '${command}' timed out after ${TIMEOUT_MS}ms`))
    }, TIMEOUT_MS)

    pendingRequests.set(id, { resolve, reject, timer, worker })

    worker.postMessage({
      id,
      command,
      args,
      startedAt: Date.now(),
    })

    // RuntimeGraphRouter hook (Node.js main process — inline, no import.meta)
    if (process.env.HHOYU_TRACE_ENGINE === '1') {
      console.log(`[RuntimeGraph] engine.command ← bridge | ${command} | id=${id}`)
    }
  })
}

// ── IPC Handlers (registered eagerly — work once engine is ready) ──

export function registerEngineIpcHandlers(): void {
  ipcMain.handle('imaging:engine-ping', async () => {
    return sendWorkerCommand('engine.ping')
  })

  ipcMain.handle('imaging:engine-health', async () => {
    return sendWorkerCommand('engine.health')
  })

  ipcMain.handle('imaging:engine-echo', async (_event, payload: unknown) => {
    return sendWorkerCommand('engine.echo', [payload])
  })

  ipcMain.handle('imaging:engine-command', async (_event, payload: { command: string; args?: unknown[] }) => {
    if (!payload || typeof payload.command !== 'string') {
      throw new Error('Invalid engine command payload: { command: string, args?: unknown[] }')
    }
    return sendWorkerCommand(payload.command, payload.args ?? [])
  })

  console.log('[EngineBridge] IPC handlers registered (engine may still be booting)')
}
