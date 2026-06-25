// ── ROI Local High-Quality Mesh · Orchestrator (Phase 3) ──
// Listens for `hhoyu:generate-roi-local-mesh`, advances state queued → running,
// and asks the layout to switch to mesh3d via `hhoyu:open-mesh3d`.
// NO mesh generation, NO marching cubes, NO scalarData, NO MeshLifecycleManager,
// NO native/IPC/worker. Pure event orchestration. All paths fail-soft.

import {
  setRoiLocalMeshRunning,
  setRoiLocalMeshFailed,
} from '../state/clinicalState'

import type { RoiLocalMeshRequest } from './roi-local-mesh'

let installed = false

/** Lightweight runtime guard — no schema library. */
function isRoiLocalMeshRequest(value: unknown): value is RoiLocalMeshRequest {
  if (!value || typeof value !== 'object') return false
  const r = value as Partial<RoiLocalMeshRequest>
  const roi = r.roi as { centerWorld?: unknown; halfSizeWorld?: unknown } | undefined
  return (
    typeof r.requestId === 'string' &&
    !!roi &&
    Array.isArray(roi.centerWorld) &&
    Array.isArray(roi.halfSizeWorld) &&
    typeof r.quality === 'string'
  )
}

function handleGenerateRoiLocalMesh(event: CustomEvent<RoiLocalMeshRequest>): void {
  console.info('[ROI Local Mesh] orchestrator event received', (event as CustomEvent).detail)
  try {
    const request = event.detail
    if (!isRoiLocalMeshRequest(request)) {
      console.warn('[ROI Local Mesh] invalid request event detail', event.detail)
      return
    }

    setRoiLocalMeshRunning(request)

    console.info('[ROI Local Mesh] request accepted', {
      requestId: request.requestId,
      source: request.source,
      quality: request.quality,
      roiCenter: request.roi.centerWorld,
      roiHalfSize: request.roi.halfSizeWorld,
    })

    console.info('[ROI Local Mesh] dispatching open-mesh3d', { requestId: request.requestId })
    window.dispatchEvent(new CustomEvent('hhoyu:open-mesh3d', {
      detail: {
        source: 'roi-local-mesh',
        requestId: request.requestId,
      },
    }))
    console.info('[ROI Local Mesh] open-mesh3d dispatched', request.requestId)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[ROI Local Mesh] orchestrator failed', error)
    setRoiLocalMeshFailed(message)
  }
}

/** Install the orchestrator. Idempotent — safe to call from a React effect. */
export function installRoiLocalMeshOrchestrator(): void {
  if (installed) return
  if (typeof window === 'undefined') return
  window.addEventListener('hhoyu:generate-roi-local-mesh', handleGenerateRoiLocalMesh as EventListener)
  installed = true
  console.info('[ROI Local Mesh] orchestrator installed')
}

/** Uninstall the orchestrator. */
export function uninstallRoiLocalMeshOrchestrator(): void {
  if (!installed || typeof window === 'undefined') return
  window.removeEventListener('hhoyu:generate-roi-local-mesh', handleGenerateRoiLocalMesh as EventListener)
  installed = false
  console.info('[ROI Local Mesh] orchestrator uninstalled')
}
