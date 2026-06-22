// ── HHOYU Imaging Engine — Sync Engine ──
//
// Dispatches interaction events and returns updated render descriptors.
// Uses Diff Engine for incremental updates (no full recompute unless needed).

import type { InteractionEvent, InteractionResponse } from './event-types'
import {
  applyInteraction,
  createInteractionState,
  type InteractionState,
} from './diff-engine'

/** Per-volume interaction state cache */
const stateCache = new Map<string, InteractionState>()

function getOrCreateState(volumeId: string): InteractionState {
  let s = stateCache.get(volumeId)
  if (!s) {
    s = createInteractionState(volumeId)
    stateCache.set(volumeId, s)
  }
  return s
}

/**
 * Process an interaction event.
 * Returns only the changes — no full descriptor recompute.
 */
export function processInteractionEvent(
  event: InteractionEvent,
): InteractionResponse {
  const state = getOrCreateState(event.volumeId)
  return applyInteraction(state, event)
}

/**
 * Process a batch of interaction events (e.g., drag frames).
 * Returns the last response and skips intermediate events.
 */
export function processInteractionBatch(
  events: InteractionEvent[],
): InteractionResponse {
  if (events.length === 0) {
    return { type: 'mpr.scroll', recomputed: false, changes: ['empty-batch'], elapsedMs: 0 }
  }

  // Only process the last event if it's a continuous interaction (drag/scroll)
  const last = events[events.length - 1]
  const state = getOrCreateState(last.volumeId)

  // For continuous events, skip intermediate frames
  const isContinuous = last.type.includes('scroll') || last.type.includes('drag') || last.type.includes('rotate') || last.type.includes('zoom')
  if (isContinuous) {
    return applyInteraction(state, last)
  }

  // For discrete events (point-insert, point-delete), process all
  let response: InteractionResponse = { type: 'mpr.scroll', recomputed: false, changes: [], elapsedMs: 0 }
  for (const event of events) {
    response = applyInteraction(state, event)
  }
  return response
}

/**
 * Clean up interaction state for a volume.
 */
export function releaseInteractionState(volumeId: string): void {
  stateCache.delete(volumeId)
}
