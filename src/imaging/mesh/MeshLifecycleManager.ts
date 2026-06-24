// ── Mesh Lifecycle Manager ──
//
// Single authority for add/replace/hide/show/remove of mesh actors.
// Prevents actor leaks. All mesh scene operations MUST go through this.

import type { MeshActorResult } from './vtk/VtkJsMeshActorFactory'

export interface MeshLifecycleHandle {
  addMesh(id: string, actor: MeshActorResult, renderer: any): void
  replaceMesh(id: string, actor: MeshActorResult, renderer: any): void
  hideMesh(id: string): void
  showMesh(id: string): void
  removeMesh(id: string, renderer: any): void
  clearAllMeshes(renderer: any): void
  getActive(): { id: string; actor: MeshActorResult; visible: boolean }[]
  sceneDebug(): { meshCount: number; actorCount: number; visibleCount: number; hiddenCount: number }
}

interface MeshEntry {
  actor: MeshActorResult
  visible: boolean
}

export function createMeshLifecycle(): MeshLifecycleHandle {
  const meshes = new Map<string, MeshEntry>()

  function addMesh(id: string, actor: MeshActorResult, renderer: any): void {
    // Remove existing with same id
    const existing = meshes.get(id)
    if (existing) {
      renderer.removeActor(existing.actor.actor)
      existing.actor.actor?.delete?.()
      existing.actor.mapper?.delete?.()
    }

    renderer.addActor(actor.actor)
    meshes.set(id, { actor, visible: true })
    console.log(`[Scene] mesh added: ${id}, total meshes: ${meshes.size}`)
  }

  function replaceMesh(id: string, actor: MeshActorResult, renderer: any): void {
    const existing = meshes.get(id)
    if (existing) {
      renderer.removeActor(existing.actor.actor)
      existing.actor.actor?.delete?.()
      existing.actor.mapper?.delete?.()
    }
    renderer.addActor(actor.actor)
    meshes.set(id, { actor, visible: true })
    console.log(`[Scene] mesh replaced: ${id}`)
  }

  function hideMesh(id: string): void {
    const entry = meshes.get(id)
    if (entry) { entry.actor.actor.setVisibility(false); entry.visible = false }
  }

  function showMesh(id: string): void {
    const entry = meshes.get(id)
    if (entry) { entry.actor.actor.setVisibility(true); entry.visible = true }
  }

  function removeMesh(id: string, renderer: any): void {
    const entry = meshes.get(id)
    if (entry) {
      renderer.removeActor(entry.actor.actor)
      entry.actor.actor?.delete?.()
      entry.actor.mapper?.delete?.()
      meshes.delete(id)
      console.log(`[Scene] mesh removed: ${id}, remaining: ${meshes.size}`)
    }
  }

  function clearAllMeshes(renderer: any): void {
    for (const [id, entry] of meshes) {
      renderer.removeActor(entry.actor.actor)
      entry.actor.actor?.delete?.()
      entry.actor.mapper?.delete?.()
    }
    meshes.clear()
    console.log('[Scene] all meshes cleared')
  }

  function getActive() {
    return Array.from(meshes.entries()).map(([id, entry]) => ({ id, actor: entry.actor, visible: entry.visible }))
  }

  function sceneDebug() {
    let visibleCount = 0, hiddenCount = 0
    for (const entry of meshes.values()) {
      if (entry.visible) visibleCount++; else hiddenCount++
    }
    const stats = { meshCount: meshes.size, actorCount: meshes.size, visibleCount, hiddenCount }
    console.log('[MeshScene] Active Meshes:', stats.meshCount, stats)
    return stats
  }

  return { addMesh, replaceMesh, hideMesh, showMesh, removeMesh, clearAllMeshes, getActive, sceneDebug }
}
