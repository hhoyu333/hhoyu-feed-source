import { useState, useEffect, useRef, useCallback } from 'react'

// ═══════════════════════════════════════════════════
// HHOYU Desktop — GPU Memory Monitor Hook
// ═══════════════════════════════════════════════════
//
// Polls the Electron main process for native GPU video-memory usage via
// window.electronAPI.gpu.getUsage() (P3 GPU observability). Derives a
// heuristic "pressure" level from used/budget ratio.
//
// Render quality decisions can consume `pressure` and `gpuForcedQuality`
// to step-down the VTK volume render quality when the GPU is under memory
// pressure, then restore the user's chosen quality when pressure subsides.
//
// The native query (DXGI QueryVideoMemoryInfo) only measures the calling
// process — it does NOT include the Chromium GPU subprocess. Therefore:
//   - `available === false`  →  native module absent / non-Windows / query
//                                failed. Do NOT degrade quality.
//   - `available === true`   →  use `pressure` to decide whether to force a
//                                lower quality tier.
//
// Pressure thresholds are calibrated conservatively: we only downgrade when
// the process is using >75% of its OS-assigned budget, because the budget
// already accounts for cross-process sharing.

export type GpuPressureLevel = 'normal' | 'moderate' | 'high' | 'critical'

export interface GpuMonitorState {
  /** Whether the native GPU query succeeded. False = do NOT degrade. */
  available: boolean

  /** Heuristic pressure level derived from usedRatio. */
  pressure: GpuPressureLevel

  /** Process-used video memory, in MB. */
  usedMB: number

  /** OS-assigned process budget, in MB (NOT total VRAM). */
  budgetMB: number

  /** usedMB / budgetMB, clamped to [0, 1]. */
  usedRatio: number

  /**
   * When the GPU is under memory pressure, this field suggests the
   * render-quality tier that should be forced. When pressure subsides it
   * becomes null (no override active).
   */
  gpuForcedQuality: 'fast' | 'standard' | null
}

/** Polling interval for GPU queries (ms). */
const POLL_MS = 2000

/** Map from user's chosen quality to the forced-down quality at each
 *  pressure level. pressure→quality map: higher pressure = lower quality.
 *  'high' + 'screenshot' → 'standard'; 'standard' → 'fast'. */
function forcedQuality(userQuality: string, pressure: GpuPressureLevel): 'fast' | 'standard' | null {
  if (pressure === 'normal' || pressure === 'moderate') {
    // Mild pressure does not warrant a downgrade — we trust the user's choice.
    if (pressure === 'moderate' && userQuality === 'screenshot') {
      // Screenshot quality is extremely GPU-intensive. Downgrade it on
      // moderate pressure to avoid stutter.
      return 'high'
    }
    return null
  }

  // High / critical pressure: step down one tier.
  if (userQuality === 'screenshot') return 'standard'
  if (userQuality === 'high') return 'standard'
  if (userQuality === 'standard') return 'fast'
  // Already at 'fast' — no further downgrade.
  return null
}

/**
 * Return the pressure level for a given used ratio.
 *
 * Thresholds are intentionally conservative because:
 *   1. The OS budget is already shared across processes.
 *   2. We only measure the native addon process, not Chromium GPU.
 *   3. False-positives (unnecessary downgrade) degrade user experience.
 */
function pressureLevel(ratio: number): GpuPressureLevel {
  if (ratio < 0.5) return 'normal'
  if (ratio < 0.75) return 'moderate'
  if (ratio < 0.90) return 'high'
  return 'critical'
}

export function useGpuMonitor(): GpuMonitorState {
  const [state, setState] = useState<GpuMonitorState>({
    available: false,
    pressure: 'normal',
    usedMB: 0,
    budgetMB: 0,
    usedRatio: 0,
    gpuForcedQuality: null,
  })

  // Keep a ref so the polling interval always reads the latest user quality.
  const userQualityRef = useRef<string>('standard')

  const poll = useCallback(async () => {
    try {
      const api = (window as any).electronAPI?.gpu
      if (!api?.getUsage) {
        setState(s => (s.available ? { ...s, available: false, gpuForcedQuality: null } : s))
        return
      }
      const result = await api.getUsage()
      if (!result?.available) {
        setState(s => (s.available ? { ...s, available: false, gpuForcedQuality: null } : s))
        return
      }

      const usedMB = Math.max(0, result.usedMB ?? 0)
      const budgetMB = Math.max(1, result.budgetMB ?? 1) // avoid div/0
      const ratio = Math.min(1, usedMB / budgetMB)
      const pressure = pressureLevel(ratio)
      const forced = forcedQuality(userQualityRef.current, pressure)

      setState({
        available: true,
        pressure,
        usedMB: Math.round(usedMB),
        budgetMB: Math.round(budgetMB),
        usedRatio: Math.round(ratio * 100) / 100,
        gpuForcedQuality: forced,
      })
    } catch {
      // Degrade gracefully: mark unavailable until next successful poll.
      setState(s => (s.available ? { ...s, available: false, gpuForcedQuality: null } : s))
    }
  }, [])

  useEffect(() => {
    // Poll immediately and then every POLL_MS.
    poll()
    const id = setInterval(poll, POLL_MS)
    return () => clearInterval(id)
  }, [poll])

  /**
   * Set the user's currently chosen quality so the hook can compute the
   * correct forced-downgrade tier. Call this whenever the user changes
   * quality in the viewer UI.
   */
  const setUserQuality = useCallback((q: string) => {
    userQualityRef.current = q
    // Re-evaluate immediately on quality change.
    poll()
  }, [poll])

  // Attach setUserQuality so the viewer can call it without importing extra
  // plumbing. The state object is stable (useState reference) but we attach
  // the function via a non-enumerable property so React doesn't diff it.
  const augmented = state as GpuMonitorState & { setUserQuality: (q: string) => void }
  Object.defineProperty(augmented, 'setUserQuality', {
    value: setUserQuality,
    writable: false,
    enumerable: false,
    configurable: false,
  })
  return augmented
}
