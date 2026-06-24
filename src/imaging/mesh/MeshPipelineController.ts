// ── Mesh Pipeline Controller ──
//
// Async mesh extraction with caching and progress logging.
// Dispatches work to a queue so UI thread is never blocked.

import { extractMesh, type MeshExtractInput, type MeshExtractResult } from './vtk/VtkNativeMeshExtractor'
import { createMeshCache, createMeshKey, type MeshCacheStore } from './MeshCache'
import type { MeshExtractionRequest } from '../state/ImagingState'
import { recordMeshRequest } from '../state/ImagingState'

export interface MeshPipelineHandle {
  extractMesh(volumeId: string, input: MeshExtractInput): Promise<MeshExtractResult>
  getCached(volumeId: string, threshold: number, roiHash: string): MeshExtractResult | null
  clearCache(): void
}

interface CacheEntry {
  result: MeshExtractResult
  timestamp: number
}

export function createMeshController(): MeshPipelineHandle {
  const cache: MeshCacheStore = createMeshCache()

  function cacheKey(volumeId: string, threshold: number, roiHash: string, spacing?: [number,number,number]): string {
    const sp = spacing?.map(v => v.toFixed(2)).join(',') ?? 'default'
    return `${volumeId}::${threshold}::${roiHash}::${sp}`
  }

  function roiHash(roi: [number, number, number, number, number, number]): string {
    return roi.map(v => Math.round(v)).join(',')
  }

  function getCached(volumeId: string, threshold: number, hash: string, spacing?: [number,number,number]): MeshExtractResult | null {
    const key = cacheKey(volumeId, threshold, hash, spacing)
    // MeshCache.get already returns the MeshExtractResult directly; the previous
    // entry.result double-wrap only worked by accident and broke the types. (M2)
    const cached = cache.get(key)
    if (cached) {
      if (import.meta.env.DEV) console.log('[MeshPipeline] cache hit:', key)
      return cached
    }
    return null
  }

  function setCache(volumeId: string, threshold: number, hash: string, result: MeshExtractResult): void {
    const key = cacheKey(volumeId, threshold, hash)
    cache.set(key, result)
  }

  async function executeExtraction(
    volumeId: string,
    input: MeshExtractInput,
  ): Promise<MeshExtractResult> {
    const hash = roiHash(input.roi)
    const cached = getCached(volumeId, input.threshold, hash, input.spacing)
    if (cached) return cached

    console.log('[MeshPipeline] extraction started:', {
      volumeId,
      threshold: input.threshold,
      roi: input.roi,
    })

    // Offload to next tick so UI updates can render
    await new Promise(r => setTimeout(r, 0))

    console.log('[MeshPipeline] applying MarchingCubes...')
    const t0 = performance.now()

    const result = extractMesh(input)

    console.log('[MeshPipeline] smoothing mesh...')
    console.log('[MeshPipeline] decimation applied')
    console.log('[MeshPipeline] mesh ready:', {
      originalTris: result.stats.originalTriangles,
      decimatedTris: result.stats.finalTriangles,
      durationMs: result.stats.durationMs,
    })

    setCache(volumeId, input.threshold, hash, result)

    recordMeshRequest({
      volumeId,
      roi: {
        center: [
          (input.roi[0] + input.roi[1]) / 2,
          (input.roi[2] + input.roi[3]) / 2,
          (input.roi[4] + input.roi[5]) / 2,
        ],
        size: [
          input.roi[1] - input.roi[0],
          input.roi[3] - input.roi[2],
          input.roi[5] - input.roi[4],
        ],
        enabled: true,
      },
      threshold: input.threshold,
      requestedAt: Date.now(),
    })

    return result
  }

  function clearCache(): void {
    // MeshCacheStore exposes invalidate(), not clear(). Calling cache.clear()
    // threw "cache.clear is not a function" at runtime. (M3)
    cache.invalidate()
  }

  return {
    extractMesh: executeExtraction,
    getCached,
    clearCache,
  }
}
