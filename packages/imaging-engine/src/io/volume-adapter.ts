// ── HHOYU Imaging Engine — Volume Adapter ──
//
// Bridges the IO layer (VolumeModel) to the EngineState.
// This is where validated/normalized volumes enter the compute kernel.
//
// FLOW: VolumeModel → engine.volume.create() → engine.volume.load() → EngineState

import type { IEngineState } from '../engine-state'
import type { VolumeModel } from './volume-model'

export interface AdapterResult {
  ok: boolean
  volumeId: string
  error?: { code: string; message: string }
  details?: {
    geometry: { dims: [number, number, number]; spacing: [number, number, number]; origin: [number, number, number] }
    metadata: { sliceCount: number; rows: number; columns: number; estimatedMemoryBytes: number }
  }
}

/**
 * Full adapter pipeline:
 *   1. Register volume in EngineState (volume.create)
 *   2. Load metadata into volume (volume.load)
 *   3. Return standardized details
 *
 * This is the ONLY path for DICOM data to enter the compute kernel.
 */
export function ingestVolume(state: IEngineState, model: VolumeModel): AdapterResult {
  // Step 1: Register
  const registered = state.registerVolume(model.volumeId)

  // Step 2: Load metadata
  const loaded = state.updateVolume(model.volumeId, {
    status: 'ready',
    metadata: {
      seriesInstanceUid: model.metadata.seriesInstanceUid,
      sliceCount: model.metadata.sliceCount,
      rows: model.metadata.rows,
      columns: model.metadata.columns,
      estimatedMemoryBytes: model.estimatedMemoryBytes,
    },
    detail: {
      modality: model.metadata.modality,
      manufacturer: model.metadata.manufacturer,
      normalized: model.normalized,
      source: 'dicom-adapter',
    },
  })

  if (!loaded) {
    return {
      ok: false,
      volumeId: model.volumeId,
      error: { code: 'VOLUME_LOAD_FAILED', message: `Failed to load metadata for ${model.volumeId}` },
    }
  }

  return {
    ok: true,
    volumeId: model.volumeId,
    details: {
      geometry: {
        dims: model.geometry.dimensions,
        spacing: model.geometry.spacing,
        origin: model.geometry.origin,
      },
      metadata: {
        sliceCount: model.metadata.sliceCount,
        rows: model.metadata.rows,
        columns: model.metadata.columns,
        estimatedMemoryBytes: model.estimatedMemoryBytes,
      },
    },
  }
}
