// ── HHOYU Imaging Engine — Interaction Event Types ──
//
// All user interactions are deserialized into these events.
// The engine processes them and returns updated descriptors.

/** Event categories */
export type InteractionCategory = 'mpr' | 'cpr' | 'nerve' | 'roi' | 'camera'

/** Specific event types within each category */
export type InteractionType =
  // MPR
  | 'mpr.scroll' | 'mpr.drag'
  // CPR
  | 'cpr.point-drag' | 'cpr.arch-adjust'
  // Nerve canal
  | 'nerve.point-insert' | 'nerve.point-delete' | 'nerve.point-move'
  // ROI
  | 'roi.resize' | 'roi.move'
  // Camera
  | 'camera.rotate' | 'camera.zoom' | 'camera.pan'

/** Base event payload */
export interface InteractionEvent {
  /** Unique event id for dedup */
  eventId: string
  /** Event type */
  type: InteractionType
  /** Target volume */
  volumeId: string
  /** Event-specific data */
  payload: Record<string, unknown>
  /** Timestamp (caller side) */
  timestamp: number
  /** Sequence number for ordering */
  sequence: number
}

// ── Specific payloads ──

export interface MprScrollPayload {
  plane: 'axial' | 'coronal' | 'sagittal'
  sliceIndex: number
}

export interface MprDragPayload {
  plane: 'axial' | 'coronal' | 'sagittal'
  deltaX: number
  deltaY: number
}

export interface CprPointDragPayload {
  pointIndex: number
  newPosition: { x: number; y: number; z: number }
}

export interface NervePointMovePayload {
  side: 'left' | 'right'
  pointIndex: number
  newPosition: { x: number; y: number; z: number }
}

export interface NervePointInsertPayload {
  side: 'left' | 'right'
  point: { x: number; y: number; z: number }
  afterIndex: number
}

export interface RoiResizePayload {
  newSize: number  // mm
  center: { x: number; y: number; z: number }
}

export interface CameraRotatePayload {
  deltaAzimuth: number
  deltaElevation: number
}

/** Response from interaction handler */
export interface InteractionResponse {
  /** Echoed event type */
  type: InteractionType
  /** Whether the event triggered a recompute */
  recomputed: boolean
  /** What changed (for incremental update) */
  changes: string[]
  /** Updated render descriptors (only fields that changed) */
  updated?: {
    mpr?: { plane: string; sliceIndex: number }
    camera?: { position?: [number, number, number]; focalPoint?: [number, number, number] }
    clipping?: { depth: number }
    nerve?: { smoothed: unknown[] }
  }
  /** Engine processing time (ms) */
  elapsedMs: number
}
