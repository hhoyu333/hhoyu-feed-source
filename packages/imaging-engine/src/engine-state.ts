// ── HHOYU Imaging Engine — State Model ──
//
// Holds all persistent state for the engine worker process.
// This is a singleton — created once when the worker starts.
// Each command handler receives a reference to this state.

export interface VolumeState {
  /** Unique volume identifier (from the caller) */
  volumeId: string

  /** Metadata populated after load completes */
  metadata?: {
    seriesInstanceUid?: string
    sliceCount?: number
    rows?: number
    columns?: number
    estimatedMemoryBytes?: number
  }

  /** Current lifecycle status */
  status: 'loading' | 'ready' | 'error'

  /** Stage-specific detail */
  detail?: Record<string, unknown>

  /** ISO 8601 creation time */
  createdAt: string

  /** Last access time for LRU eviction (epoch ms) */
  lastAccessedAt: number
}

export interface EngineStateSnapshot {
  volumeCount: number
  activeVolumeId: string | null
  totalEstimatedMemoryBytes: number
  uptime: number
}

export interface IEngineState {
  // ── Volume management ──
  registerVolume(volumeId: string): VolumeState
  updateVolume(volumeId: string, update: Partial<Pick<VolumeState, 'status' | 'metadata' | 'detail'>>): VolumeState | null
  releaseVolume(volumeId: string): boolean
  getVolume(volumeId: string): VolumeState | null
  listVolumes(): VolumeState[]

  // ── Active volume ──
  setActiveVolume(volumeId: string | null): void
  getActiveVolume(): VolumeState | null

  // ── Diagnostics ──
  snapshot(): EngineStateSnapshot
}

/**
 * Concrete implementation of the engine state.
 * Single instance per worker process.
 */
export class EngineState implements IEngineState {
  private volumes: Map<string, VolumeState> = new Map()
  private activeVolumeId: string | null = null
  private startedAt: number = Date.now()

  registerVolume(volumeId: string): VolumeState {
    const existing = this.volumes.get(volumeId)
    if (existing) {
      existing.lastAccessedAt = Date.now()
      return existing
    }

    const entry: VolumeState = {
      volumeId,
      status: 'loading',
      createdAt: new Date().toISOString(),
      lastAccessedAt: Date.now(),
    }

    this.volumes.set(volumeId, entry)
    return entry
  }

  updateVolume(
    volumeId: string,
    update: Partial<Pick<VolumeState, 'status' | 'metadata' | 'detail'>>,
  ): VolumeState | null {
    const volume = this.volumes.get(volumeId)
    if (!volume) return null

    if (update.status !== undefined) volume.status = update.status
    if (update.metadata !== undefined) {
      volume.metadata = { ...volume.metadata, ...update.metadata }
    }
    if (update.detail !== undefined) volume.detail = update.detail
    volume.lastAccessedAt = Date.now()

    return volume
  }

  releaseVolume(volumeId: string): boolean {
    const existed = this.volumes.has(volumeId)
    this.volumes.delete(volumeId)
    if (this.activeVolumeId === volumeId) {
      this.activeVolumeId = null
    }
    return existed
  }

  getVolume(volumeId: string): VolumeState | null {
    const volume = this.volumes.get(volumeId)
    if (volume) volume.lastAccessedAt = Date.now()
    return volume ?? null
  }

  listVolumes(): VolumeState[] {
    return Array.from(this.volumes.values())
  }

  setActiveVolume(volumeId: string | null): void {
    if (volumeId && !this.volumes.has(volumeId)) {
      throw new Error(`Volume not found: ${volumeId}`)
    }
    this.activeVolumeId = volumeId
  }

  getActiveVolume(): VolumeState | null {
    if (!this.activeVolumeId) return null
    return this.volumes.get(this.activeVolumeId) ?? null
  }

  snapshot(): EngineStateSnapshot {
    let totalBytes = 0
    for (const v of this.volumes.values()) {
      totalBytes += v.metadata?.estimatedMemoryBytes ?? 0
    }

    return {
      volumeCount: this.volumes.size,
      activeVolumeId: this.activeVolumeId,
      totalEstimatedMemoryBytes: totalBytes,
      uptime: Math.round((Date.now() - this.startedAt) / 1000),
    }
  }
}
