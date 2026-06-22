// ── Runtime Graph Router ──
//
// Non-invasive runtime observability layer.
// Hooks into existing event flows WITHOUT modifying core logic.
//
// API:
//   emit(type, payload)  — capture runtime event
//   on(type, handler)    — subscribe to event type
//   trace(type, payload) — structured log output
//
// Three target flows:
//   A. vtk.pick      → router → crosshair (existing, unchanged)
//   B. mpr.scroll     → router → Cornerstone3D (existing, unchanged)
//   C. engine.command  → router → worker IPC (existing, unchanged)

export type RuntimeEventType = 'vtk.pick' | 'mpr.scroll' | 'engine.command'

export interface RuntimeEvent {
  type: RuntimeEventType
  payload: Record<string, unknown>
  timestamp: number
  source: string
}

type Handler = (event: RuntimeEvent) => void

const handlers = new Map<RuntimeEventType, Set<Handler>>()
const traceLog: RuntimeEvent[] = []
const MAX_TRACE = 200

let traceEnabled = import.meta.env?.DEV ?? false
// In Electron main process, import.meta is not available
if (typeof import.meta === 'undefined') traceEnabled = false

export function emit(type: RuntimeEventType, payload: Record<string, unknown> = {}, source = 'unknown'): void {
  const event: RuntimeEvent = {
    type,
    payload,
    timestamp: Date.now(),
    source,
  }

  trace(type, event)

  const typeHandlers = handlers.get(type)
  if (!typeHandlers) return

  for (const handler of typeHandlers) {
    try {
      handler(event)
    } catch (err) {
      console.error(`[RuntimeGraph] Handler error for ${type}:`, err)
    }
  }
}

export function on(type: RuntimeEventType, handler: Handler): () => void {
  if (!handlers.has(type)) handlers.set(type, new Set())
  handlers.get(type)!.add(handler)
  return () => handlers.get(type)?.delete(handler)
}

function trace(type: RuntimeEventType, event: RuntimeEvent): void {
  traceLog.push(event)
  if (traceLog.length > MAX_TRACE) traceLog.shift()

  if (traceEnabled) {
    const payloadStr = JSON.stringify(event.payload).slice(0, 120)
    console.log(`[RuntimeGraph] ${type} ← ${event.source} | ${payloadStr}`)
  }
}

export function enableTrace(): void {
  traceEnabled = true
}

export function disableTrace(): void {
  traceEnabled = false
}

export function getTraceLog(): RuntimeEvent[] {
  return [...traceLog]
}

export function getTraceSummary(): Record<string, number> {
  const summary: Record<string, number> = {}
  for (const evt of traceLog) {
    summary[evt.type] = (summary[evt.type] ?? 0) + 1
  }
  return summary
}

export function clearTrace(): void {
  traceLog.length = 0
}
