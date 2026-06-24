// ══ EXPERIMENTAL / NOT ACTIVE IN CURRENT RUNTIME PIPELINE ══
// Not part of production Native VTK Mesh Extraction → VTK.js Mesh Actor path.
// This module is defined but createMeshStateManager() is never called.
// Keep as reference for future multi-mesh scene management.
// ════════════════════════════════════════════════════════

// ── Mesh State Manager ──
//
// Central registry for ALL generated meshes.
// Multi-mesh scene support: mandible, maxilla, nerve, implant.
// Lifecycle: add → generate → ready → update → remove.

import type { MeshExtractResult } from '../mesh/vtk/VtkNativeMeshExtractor'
import type { MeshActorResult } from '../mesh/vtk/VtkJsMeshActorFactory'
import { createMeshCache, type MeshCacheStore } from '../mesh/MeshCache'
import { getCurrentLod, type MeshLOD } from '../mesh/lod/MeshLODController'

export type MeshStatus = 'idle' | 'generating' | 'ready' | 'error'

export interface MeshStateEntry {
  id: string
  volumeId: string
  roiHash: string
  threshold: number
  status: MeshStatus
  result: MeshExtractResult | null
  actor: MeshActorResult | null
  currentLod: MeshLOD
  createdAt: number
  updatedAt: number
}

export interface SceneManager {
  addMeshActor(actor: MeshActorResult, meshId: string): void
  removeMeshActor(meshId: string): void
  getActiveActors(): Map<string, MeshActorResult>
}

export interface MeshStateManager {
  register(id: string, volumeId: string, roiHash: string, threshold: number): MeshStateEntry
  get(id: string): MeshStateEntry | null
  setResult(id: string, result: MeshExtractResult, actor: MeshActorResult): void
  updateLod(id: string, lod: MeshLOD): void
  remove(id: string): void
  invalidate(volumeId?: string): number
  getActive(): MeshStateEntry[]
  stats(): { total: number; ready: number; generating: number }
  cache: MeshCacheStore
}

const meshes = new Map<string, MeshStateEntry>()

export function createMeshStateManager(): MeshStateManager {
  const cache = createMeshCache()

  function register(id: string, volumeId: string, roiHash: string, threshold: number): MeshStateEntry {
    const existing = meshes.get(id)
    if (existing) {
      existing.roiHash = roiHash
      existing.threshold = threshold
      existing.updatedAt = Date.now()
      existing.status = 'generating'
      return existing
    }
    const entry: MeshStateEntry = {
      id, volumeId, roiHash, threshold,
      status: 'idle',
      result: null,
      actor: null,
      currentLod: getCurrentLod(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    meshes.set(id, entry)
    return entry
  }

  function get(id: string): MeshStateEntry | null { return meshes.get(id) ?? null }

  function setResult(id: string, result: MeshExtractResult, actor: MeshActorResult): void {
    const entry = meshes.get(id)
    if (!entry) return
    entry.result = result
    entry.actor = actor
    entry.status = 'ready'
    entry.updatedAt = Date.now()
  }

  function updateLod(id: string, lod: MeshLOD): void {
    const entry = meshes.get(id)
    if (!entry) return
    entry.currentLod = lod
    entry.updatedAt = Date.now()
  }

  function remove(id: string): void {
    const entry = meshes.get(id)
    if (entry?.actor) { entry.actor.actor?.delete?.(); entry.actor.mapper?.delete?.() }
    meshes.delete(id)
  }

  function invalidate(volumeId?: string): number {
    let removed = 0
    for (const [id, entry] of meshes) {
      if (!volumeId || entry.volumeId === volumeId) { remove(id); removed++ }
    }
    cache.invalidate(volumeId)
    return removed
  }

  function getActive(): MeshStateEntry[] {
    return Array.from(meshes.values()).filter(m => m.status === 'ready')
  }

  function stats() {
    let ready = 0, generating = 0
    for (const m of meshes.values()) {
      if (m.status === 'ready') ready++
      else if (m.status === 'generating') generating++
    }
    return { total: meshes.size, ready, generating }
  }

  return { register, get, setResult, updateLod, remove, invalidate, getActive, stats, cache }
}
