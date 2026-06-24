// ── Imaging Runtime Hook ──
//
// One-time initialization of the imaging runtime pipeline.
// Call this hook in any imaging component to activate:
//   - RuntimeStabilizer (frame scheduler + event batch)
//
// Returns the stabilizer instance for stats queries.

import { useRef, useEffect } from 'react'
import { createRuntimeStabilizer, type RuntimeStabilizer } from './runtime-stabilizer'

let globalStabilizer: RuntimeStabilizer | null = null

export function useImagingRuntime(): RuntimeStabilizer | null {
  const initialised = useRef(false)

  useEffect(() => {
    if (initialised.current) return
    initialised.current = true

    if (!globalStabilizer) {
      globalStabilizer = createRuntimeStabilizer()
      console.log('[RuntimeStabilizer] active — frame scheduling ON')
    }

    return () => {
      // Don't destroy — shared across components
    }
  }, [])

  return globalStabilizer
}

export function getImagingStabilizer(): RuntimeStabilizer | null {
  return globalStabilizer
}
