// ── Mesh Cache ──
//
// Deterministic cache for extracted meshes.
// Key = hash(volumeId + ROI bounds + threshold + spacing).
// Cache hit → instant return, no recomputation.

import type { MeshExtractResult } from './vtk/VtkNativeMeshExtractor'

export interface CacheEntry {
  result: MeshExtractResult
  timestamp: number
  hitCount: number
}

export interface MeshCacheStore {
  has(key: string): boolean
  get(key: string): MeshExtractResult | null
  set(key: string, result: MeshExtractResult): void
  invalidate(volumeId?: string): number
  stats(): { size: number; totalHits: number }
}

export function createMeshKey(params: {
  volumeId: string
  roi: [number, number, number, number, number, number]
  threshold: number
  spacing?: [number, number, number]
}): string {
  const parts = [
    params.volumeId,
    params.roi.map(v => Math.round(v)).join(','),
    params.threshold,
    params.spacing?.map(v => v.toFixed(2)).join(',') ?? 'default',
  ]
  return parts.join('::')
}

let store = new Map<string, CacheEntry>()
let totalHits = 0
// Bounded to avoid unbounded memory growth — each entry holds full polyData. (M2)
const MAX_CACHE_ENTRIES = 16

export function createMeshCache(): MeshCacheStore {
  return {
    has(key: string): boolean {
      return store.has(key)
    },

    get(key: string): MeshExtractResult | null {
      const entry = store.get(key)
      if (entry) {
        totalHits++
        entry.hitCount++
        if (import.meta.env.DEV) console.log('[MeshCache] HIT for key:', key)
        return entry.result
      }
      if (import.meta.env.DEV) console.log('[MeshCache] MISS for key:', key)
      return null
    },

    set(key: string, result: MeshExtractResult): void {
      // Evict the oldest entry (Map preserves insertion order) when at capacity. (M2)
      if (!store.has(key) && store.size >= MAX_CACHE_ENTRIES) {
        const oldest = store.keys().next().value
        if (oldest !== undefined) store.delete(oldest)
      }
      store.set(key, {
        result,
        timestamp: Date.now(),
        hitCount: 0,
      })
    },

    invalidate(volumeId?: string): number {
      let removed = 0
      if (volumeId) {
        for (const [key] of store) {
          if (key.startsWith(volumeId + '::')) {
            store.delete(key)
            removed++
          }
        }
      } else {
        removed = store.size
        store.clear()
      }
      return removed
    },

    stats() {
      return { size: store.size, totalHits }
    },
  }
}
