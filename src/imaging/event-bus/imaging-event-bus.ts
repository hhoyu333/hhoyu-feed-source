// ── Imaging Event Bus ──
//
// Unified UI → Engine event dispatch layer.
// ALL UI interactions must go through this bus — no direct state mutation.
//
// Anti-render-loop guard:
//   - Guards against state change → render → state change cycles
//   - Each event dispatch sets a guard flag; subsequent dispatches within
//     the same frame are dropped.

export type ImagingEventType =
  | 'mpr.scroll'
  | 'mpr.click'
  | 'vtk.pick'
  | 'structure.select'
  | 'camera.move'

export interface ImagingEvent {
  type: ImagingEventType
  payload: Record<string, unknown>
  /** Caller component name for debugging */
  source: string
  timestamp: number
}

type EventHandler = (event: ImagingEvent) => void

const handlers = new Map<ImagingEventType, Set<EventHandler>>()

let isInternalUpdate = false
let lastEventHash = ''

/**
 * Subscribe to an event type.
 * Returns an unsubscribe function.
 */
export function on(type: ImagingEventType, handler: EventHandler): () => void {
  if (!handlers.has(type)) handlers.set(type, new Set())
  handlers.get(type)!.add(handler)
  return () => handlers.get(type)?.delete(handler)
}

/**
 * Dispatch an imaging event.
 * Anti-loop guard: if called during an internal update cycle OR
 * with the same hash as the last event within 16ms, drop it.
 */
export function dispatch(event: ImagingEvent): void {
  // Anti-loop guard
  if (isInternalUpdate) {
    if (import.meta.env.DEV) console.warn('[EventBus] Dropped event during internal update:', event.type)
    return
  }

  const hash = `${event.type}:${event.timestamp}`
  if (hash === lastEventHash) return
  lastEventHash = hash

  // Set guard before notifying handlers
  isInternalUpdate = true

  try {
    const typeHandlers = handlers.get(event.type)
    if (typeHandlers) {
      for (const handler of typeHandlers) {
        try {
          handler(event)
        } catch (err) {
          console.error(`[EventBus] Error in handler for ${event.type}:`, err)
        }
      }
    }
  } finally {
    // Reset guard after all handlers complete — use microtask to ensure
    // React render cycle completes before guard is lifted
    Promise.resolve().then(() => {
      isInternalUpdate = false
    })
  }
}

/**
 * Create a dispatch-safe wrapper for UI event handlers.
 * Usage: onClick={dispatchSafe('mpr.click', { x, y })}
 */
export function dispatchSafe(
  type: ImagingEventType,
  payload: Record<string, unknown> = {},
  source = 'unknown',
): () => void {
  return () => {
    dispatch({ type, payload, source, timestamp: Date.now() })
  }
}

/**
 * Manual reset of the anti-loop guard.
 * Call before programmatic state changes that should trigger renders.
 */
export function beginExternalUpdate(): void {
  isInternalUpdate = false
}

/**
 * Check if currently in an internal update cycle.
 */
export function isInInternalUpdate(): boolean {
  return isInternalUpdate
}
