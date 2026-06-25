// ── ROI Local High-Quality Mesh · Type Contract (Phase 1) ──
// Pure types + lightweight helpers only. NO vtk.js / React / Electron / native
// imports. The ROI contract (`NormalizedROI`) reuses the canonical `RoiBox` so
// we never introduce a second ROI concept.

import type { RoiBox } from '../roi/roi-transparency'

/** Canonical ROI contract (SAL patient-world millimetres). Reused as-is. */
export type NormalizedROI = RoiBox

export type RoiLocalMeshQuality = 'fast' | 'balanced' | 'clinical'

export type RoiLocalMeshSource = 'volumeClipping' | 'cpr-local-observe' | 'manual'

export type RoiLocalMeshStatus = 'idle' | 'queued' | 'running' | 'ready' | 'failed'

export interface RoiLocalMeshRequest {
  requestId: string
  roi: NormalizedROI
  volumeHandleId?: string
  volumeId?: string
  source: RoiLocalMeshSource
  quality: RoiLocalMeshQuality
  threshold?: number
  toothEnhance?: boolean
  includeNerve?: boolean
  includeGhostBone?: boolean
  createdAt: number
}

export type RoiLocalMeshLayerKind =
  | 'local-tooth-root'
  | 'local-bone'
  | 'ghost-bone'
  | 'nerve-canal'
  | 'debug-roi-box'

export interface RoiLocalMeshLayer {
  id: string
  kind: RoiLocalMeshLayerKind
  visible: boolean
  opacity: number
  color?: [number, number, number]
  /** @deprecated Do not store vtkPolyData in ClinicalState. Use the viewer-local
   * cache (roiLocalMeshPolyDataCache) via polyDataRefId. */
  polyData?: unknown
  /** Viewer-local cache key for the layer's vtkPolyData (NOT the polyData itself). */
  polyDataRefId?: string
  pointCount?: number
  cellCount?: number
  triangleCount?: number
  metadata?: Record<string, unknown>
}

export interface RoiLocalMeshStats {
  voxelCount?: number
  triangleCount?: number
  durationMs?: number
  thresholdUsed?: number
  quality: RoiLocalMeshQuality
}

export interface RoiLocalMeshResult {
  requestId: string
  roi: NormalizedROI
  layers: RoiLocalMeshLayer[]
  stats: RoiLocalMeshStats
  warnings: string[]
}

export interface RoiLocalMeshState {
  status: RoiLocalMeshStatus
  currentRequest?: RoiLocalMeshRequest
  result?: RoiLocalMeshResult
  error?: string
  updatedAt?: number
}

/** Build a RoiLocalMeshRequest, filling requestId + createdAt when absent. */
export function createRoiLocalMeshRequest(
  input: Omit<RoiLocalMeshRequest, 'requestId' | 'createdAt'> & { requestId?: string },
): RoiLocalMeshRequest {
  return {
    ...input,
    requestId: input.requestId ?? `roi-local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
  }
}

export const EMPTY_ROI_LOCAL_MESH_STATE: RoiLocalMeshState = { status: 'idle' }
