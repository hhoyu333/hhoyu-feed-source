// ── HHOYU Imaging Engine — Volume Manager ──
//
// Handles the volume lifecycle: create, load, access, release.
// This is the first "stateful" module that uses EngineState.
//
// In Batch B Step 2, this is a mock implementation.
// Real DICOM/image loading will be added in Batch D.

import type { IEngineState, VolumeState } from './engine-state'

type VolumeManagerResult<T = unknown> = {
  ok: boolean
  data?: T
  error?: { code: string; message: string }
}

/**
 * Register a new volume intent.
 * The volume is NOT loaded yet — this creates a placeholder.
 */
export function createVolume(
  state: IEngineState,
  volumeId: string,
): VolumeManagerResult<VolumeState> {
  if (!volumeId || typeof volumeId !== 'string') {
    return { ok: false, error: { code: 'VOLUME_INVALID_ID', message: 'volumeId must be a non-empty string' } }
  }

  const existing = state.getVolume(volumeId)
  if (existing) {
    return { ok: true, data: existing }
  }

  const entry = state.registerVolume(volumeId)
  return { ok: true, data: entry }
}

/**
 * Mark a volume as fully loaded (simulates successful DICOM load).
 * In Batch D, this will be called after the native DICOM loader completes.
 */
export function loadVolume(
  state: IEngineState,
  volumeId: string,
  metadata?: Record<string, unknown>,
): VolumeManagerResult<VolumeState> {
  const updated = state.updateVolume(volumeId, {
    status: 'ready',
    metadata: metadata
      ? {
          seriesInstanceUid: metadata.seriesInstanceUid as string | undefined,
          sliceCount: metadata.sliceCount as number | undefined,
          rows: metadata.rows as number | undefined,
          columns: metadata.columns as number | undefined,
          estimatedMemoryBytes: metadata.estimatedMemoryBytes as number | undefined,
        }
      : undefined,
  })

  if (!updated) {
    return { ok: false, error: { code: 'VOLUME_NOT_FOUND', message: `Volume ${volumeId} not registered. Call createVolume first.` } }
  }

  return { ok: true, data: updated }
}

/**
 * Release a volume and its associated resources.
 */
export function releaseVolume(
  state: IEngineState,
  volumeId: string,
): VolumeManagerResult<{ released: boolean }> {
  const existed = state.releaseVolume(volumeId)
  return {
    ok: true,
    data: { released: existed },
  }
}

/**
 * Get info for a specific volume.
 */
export function getVolumeInfo(
  state: IEngineState,
  volumeId: string,
): VolumeManagerResult<VolumeState> {
  const volume = state.getVolume(volumeId)
  if (!volume) {
    return { ok: false, error: { code: 'VOLUME_NOT_FOUND', message: `Volume ${volumeId} not found` } }
  }
  return { ok: true, data: volume }
}

/**
 * List all registered volumes.
 */
export function listVolumes(state: IEngineState): VolumeManagerResult<VolumeState[]> {
  return { ok: true, data: state.listVolumes() }
}
