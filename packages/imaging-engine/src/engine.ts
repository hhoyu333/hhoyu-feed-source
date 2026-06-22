// ── HHOYU Imaging Engine — Worker Entry ──
//
// This file is loaded by Electron main process via `new Worker()`.
// It does NOT import React, VTK, DICOM loaders, or any UI modules.
//
// Architecture:
//   Electron Main (engine-bridge.ts)
//     └─ new Worker('packages/imaging-engine/src/engine.ts')
//        └─ message-bus.ts startWorker()
//           └─ commands.ts executeCommand()

import { loadNativeCore } from './native-loader'

// Preload native core at worker startup to eliminate 500-800ms cold start
// Failure is silent — worker continues without native core
try { loadNativeCore() } catch {}
//
// Message protocol:
//   Main → Worker:  { id: number, command: string, args: unknown[], startedAt: number }
//   Worker → Main:  { id: number, result?: unknown, error?: {...}, elapsedMs: number }

import { isMainThread, parentPort } from 'worker_threads'
import { startWorker } from './message-bus'

if (isMainThread) {
  throw new Error('[ImagingEngine] This file must run as a Worker thread')
}

startWorker(parentPort)
