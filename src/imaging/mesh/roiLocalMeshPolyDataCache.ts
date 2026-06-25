// ── ROI Local Mesh · viewer-local polyData cache (P0-1 fix) ──
// Keeps vtkPolyData ONLY in the renderer process — never in ClinicalState/React
// state. Bounded to the most recent 2 requestIds; older requests are deleted
// (calls polyData.delete() when available). All paths fail-soft.

export interface RoiLocalMeshPolyDataEntry {
  requestId: string
  layerId: string
  kind: string
  polyData: unknown
  pointCount?: number
  cellCount?: number
}

const MAX_REQUESTS = 2
const cache = new Map<string, RoiLocalMeshPolyDataEntry>()
const requestOrder: string[] = []

function refIdFor(requestId: string, layerId: string): string {
  return `${requestId}:${layerId}`
}

function tryDeletePoly(polyData: any): void {
  try { polyData?.delete?.() } catch { /* fail-soft */ }
}

export function putRoiLocalMeshPolyData(entry: RoiLocalMeshPolyDataEntry): string {
  const refId = refIdFor(entry.requestId, entry.layerId)
  if (!requestOrder.includes(entry.requestId)) {
    requestOrder.push(entry.requestId)
    while (requestOrder.length > MAX_REQUESTS) {
      const old = requestOrder.shift()
      if (old) deleteRoiLocalMeshPolyDataForRequest(old)
    }
  }
  cache.set(refId, entry)
  return refId
}

export function getRoiLocalMeshPolyData(refId: string): unknown | null {
  return cache.get(refId)?.polyData ?? null
}

export function deleteRoiLocalMeshPolyData(refId: string): void {
  const e = cache.get(refId)
  if (!e) return
  tryDeletePoly(e.polyData)
  cache.delete(refId)
}

export function deleteRoiLocalMeshPolyDataForRequest(requestId: string): void {
  for (const [refId, e] of Array.from(cache.entries())) {
    if (e.requestId === requestId) {
      tryDeletePoly(e.polyData)
      cache.delete(refId)
    }
  }
  const i = requestOrder.indexOf(requestId)
  if (i >= 0) requestOrder.splice(i, 1)
}

export function clearRoiLocalMeshPolyDataCache(): void {
  for (const e of cache.values()) tryDeletePoly(e.polyData)
  cache.clear()
  requestOrder.length = 0
}

export function debugRoiLocalMeshPolyDataCache(): unknown {
  return {
    requests: [...requestOrder],
    entries: Array.from(cache.entries()).map(([refId, e]) => ({
      refId, requestId: e.requestId, layerId: e.layerId, kind: e.kind,
      pointCount: e.pointCount, cellCount: e.cellCount, hasPolyData: Boolean(e.polyData),
    })),
  }
}

if (typeof window !== 'undefined') {
  ;(window as any).debugRoiLocalMeshPolyDataCache = debugRoiLocalMeshPolyDataCache
}
