// ── Imaging State — Central Source of Truth ──
//
// Single reactive state store for all imaging data.
// Pub-sub pattern — UI subscribes, EventBus → Orchestrator writes.
//
// Flow: EventBus → ImagingState → UI (reactive)

export interface CrosshairPosition {
  x: number
  y: number
  z: number
}

export interface SliceIndices {
  axial: number
  coronal: number
  sagittal: number
}

export interface RoiRegion {
  center: [number, number, number]
  size: [number, number, number]
  enabled: boolean
}

export interface MeshExtractionRequest {
  volumeId: string
  roi: RoiRegion
  threshold: number
  requestedAt: number
}

export interface ImagingStateSnapshot {
  crosshair: CrosshairPosition
  sliceIndex: SliceIndices
  selectedStructure: string | null
  activeViewport: '2D' | '3D'
  volumeId: string | null
  roi: RoiRegion | null
  lastMeshRequest: MeshExtractionRequest | null
}

type Listener = (state: ImagingStateSnapshot) => void

const listeners = new Set<Listener>()

let state: ImagingStateSnapshot = {
  crosshair: { x: 0, y: 0, z: 0 },
  sliceIndex: { axial: 0, coronal: 0, sagittal: 0 },
  selectedStructure: null,
  activeViewport: '3D',
  volumeId: null,
  roi: null,
  lastMeshRequest: null,
}

function notify(): void {
  const snap = getState()
  for (const listener of listeners) {
    try { listener(snap) } catch (err) { console.error('[ImagingState] listener error:', err) }
  }
}

export function setCrosshair(pos: CrosshairPosition): void {
  state.crosshair = pos
  if (import.meta.env.DEV) console.log('[ImagingState] crosshair updated:', pos)
  notify()
}

export function setSliceIndex(axis: keyof SliceIndices, value: number): void {
  state.sliceIndex[axis] = value
  if (import.meta.env.DEV) console.log('[ImagingState] sliceIndex updated:', axis, '=', value)
  notify()
}

export function setSliceIndices(indices: SliceIndices): void {
  state.sliceIndex = indices
  if (import.meta.env.DEV) console.log('[ImagingState] sliceIndex updated:', indices)
  notify()
}

export function setSelectedStructure(id: string | null): void {
  state.selectedStructure = id
  if (import.meta.env.DEV) console.log('[ImagingState] structure selected:', id)
  notify()
}

export function setActiveViewport(mode: '2D' | '3D'): void {
  state.activeViewport = mode
  notify()
}

export function setVolume(volumeId: string): void {
  state.volumeId = volumeId
  notify()
}

export function setRoi(roi: RoiRegion | null): void {
  state.roi = roi
  if (import.meta.env.DEV && roi) console.log('[ImagingState] ROI set:', roi)
  notify()
}

export function recordMeshRequest(request: MeshExtractionRequest): void {
  state.lastMeshRequest = request
  if (import.meta.env.DEV) console.log('[ImagingState] mesh extraction requested (NOT executed):', request)
  notify()
}

export function getState(): ImagingStateSnapshot {
  return { ...state }
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
