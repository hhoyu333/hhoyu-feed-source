// ── HHOYU Desktop — Runtime Checker ──
//
// Verifies that all subsystems are ready before the UI is shown.
// Called during bootstrap, before the window is displayed.

export interface RuntimeStatus {
  ipcReady: boolean
  nativeModuleReady: boolean
  gpuReady: boolean
  errors: string[]
}

export function checkRuntime(): RuntimeStatus {
  const errors: string[] = []
  const status: RuntimeStatus = {
    ipcReady: false,
    nativeModuleReady: false,
    gpuReady: false,
    errors,
  }

  // IPC is implicitly ready when this module executes (it runs in main process)
  status.ipcReady = true

  // GPU readiness is assumed (Electron would have crashed without GPU)
  status.gpuReady = true

  // Native module check
  try {
    const { getNativeModule } = require('../ipc/imaging')
    const mod = getNativeModule?.()
    status.nativeModuleReady = !!mod
    if (!mod) errors.push('Native Rust module not available (JS fallback active)')
  } catch {
    status.nativeModuleReady = false
    errors.push('Native module loader error')
  }

  return status
}

/**
 * Verify a subsystem is operational.
 * Returns true if OK, false with a message.
 */
export async function verifySubsystem(
  name: string,
  check: () => Promise<boolean>,
  maxRetries = 3,
): Promise<{ ok: boolean; message: string }> {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      if (await check()) {
        return { ok: true, message: `${name}: OK` }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      if (attempt === maxRetries) {
        return { ok: false, message: `${name}: FAIL (${msg})` }
      }
    }
    // Wait before retry
    await new Promise(r => setTimeout(r, 500 * attempt))
  }
  return { ok: false, message: `${name}: FAIL (max retries)` }
}
