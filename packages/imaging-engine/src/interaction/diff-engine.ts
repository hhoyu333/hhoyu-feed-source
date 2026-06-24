// ── HHOYU Imaging Engine — Diff Engine ──
//
// Tracks interaction state changes to avoid full recompute.
// Only returns updated fields — the renderer applies partial updates.

import type { InteractionEvent, InteractionResponse } from './event-types'

export interface InteractionState {
  volumeId: string
  /** Last known MPR slice indices */
  mprSlices: { axial: number; coronal: number; sagittal: number }
  /** Last known clipping depth */
  clippingDepth: number
  /** Last known camera */
  camera: { position: [number, number, number]; focalPoint: [number, number, number] }
  /** Last processed event sequence */
  lastSequence: number
  /** Total events processed */
  eventCount: number
}

export function createInteractionState(volumeId: string): InteractionState {
  return {
    volumeId,
    mprSlices: { axial: 0, coronal: 0, sagittal: 0 },
    clippingDepth: 0,
    camera: { position: [0, 0, -200], focalPoint: [0, 0, 0] },
    lastSequence: 0,
    eventCount: 0,
  }
}

/**
 * Apply an interaction event and return only what changed.
 * Late/duplicate events are detected via sequence number.
 */
export function applyInteraction(
  state: InteractionState,
  event: InteractionEvent,
): InteractionResponse {
  const startedAt = Date.now()
  const changes: string[] = []
  const updated: InteractionResponse['updated'] = {}
  let recomputed = false

  // Dedup: reject events with sequence <= last processed
  if (event.sequence <= state.lastSequence) {
    return {
      type: event.type,
      recomputed: false,
      changes: ['dedup'],
      elapsedMs: Date.now() - startedAt,
    }
  }

  state.lastSequence = event.sequence
  state.eventCount++

  // ── MPR scroll ──
  if (event.type === 'mpr.scroll') {
    const p = event.payload as { plane: string; sliceIndex: number }
    const idx = Math.max(0, Math.round(p.sliceIndex))
    if (p.plane === 'axial') state.mprSlices.axial = idx
    else if (p.plane === 'coronal') state.mprSlices.coronal = idx
    else state.mprSlices.sagittal = idx
    updated.mpr = { plane: p.plane, sliceIndex: idx }
    changes.push(`mpr.${p.plane}=${idx}`)
  }

  // ── ROI resize ──
  if (event.type === 'roi.resize') {
    const p = event.payload as { newSize: number }
    changes.push(`roi.size=${p.newSize}`)
    recomputed = true
  }

  // ── ROI move ──
  if (event.type === 'roi.move') {
    const p = event.payload as { center?: { x: number; y: number; z: number } }
    if (p.center) {
      updated.clipping = { depth: 0 }
      changes.push(`roi.move`)
      recomputed = true
    }
  }

  // ── Nerve point move ──
  if (event.type === 'nerve.point-move') {
    const p = event.payload as { side: string; pointIndex: number; newPosition: { x: number; y: number; z: number } }
    changes.push(`nerve.${p.side}[${p.pointIndex}]`)
    recomputed = true
  }

  // ── Camera rotate/zoom/pan ──
  if (event.type === 'camera.rotate') {
    const p = event.payload as { deltaAzimuth: number; deltaElevation: number }
    changes.push(`camera.rotate(${p.deltaAzimuth},${p.deltaElevation})`)
  }
  if (event.type === 'camera.zoom') {
    changes.push('camera.zoom')
  }
  if (event.type === 'camera.pan') {
    changes.push('camera.pan')
  }

  return {
    type: event.type,
    recomputed,
    changes,
    updated,
    elapsedMs: Date.now() - startedAt,
  }
}
