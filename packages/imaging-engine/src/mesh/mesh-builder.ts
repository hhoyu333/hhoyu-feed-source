// ── HHOYU Imaging Engine — Mesh Builder ──
//
// Builds VTK ActorDescriptors from engine output.
// This is the final step before the renderer creates actual VTK actors.

import type { MeshDescriptor, ActorDescriptor, MeshBuilderResult } from './mesh-types'
import type { SplinePolylineInput } from './spline-to-polyline'

// ── Pre-defined actor styles ──

const NERVE_CANAL_STYLE = { color: [0.92, 0.035, 0.025] as [number, number, number], opacity: 0.94, lineWidth: 3, renderMode: 'surface' as const, visible: true }
const CPR_ARCH_STYLE = { color: [0.05, 0.85, 0.25] as [number, number, number], opacity: 0.75, lineWidth: 2, renderMode: 'surface' as const, visible: true }
const ROI_BOX_STYLE = { color: [0.95, 0.32, 0.28] as [number, number, number], opacity: 0.32, lineWidth: 1, renderMode: 'wireframe' as const, visible: true }
const IMPLANT_STYLE = { color: [0.1, 0.65, 1] as [number, number, number], opacity: 0.85, lineWidth: 2, renderMode: 'surface' as const, visible: true }

const STYLES: Record<string, { color: [number, number, number]; opacity: number; lineWidth: number; renderMode: 'surface' | 'wireframe' | 'points'; visible: boolean }> = {
  'nerve-canal': NERVE_CANAL_STYLE,
  'cpr-arch': CPR_ARCH_STYLE,
  'roi-box': ROI_BOX_STYLE,
  'implant': IMPLANT_STYLE,
}

/**
 * Build an ActorDescriptor from a MeshDescriptor.
 * The renderer creates a vtkActor + vtkMapper + vtkPolyData from this.
 */
export function buildActorDescriptor(
  mesh: MeshDescriptor,
  actorId: string,
  label?: string,
): ActorDescriptor {
  const style = STYLES[mesh.source] || { color: [0.5, 0.5, 0.5] as [number, number, number], opacity: 0.5, lineWidth: 1, renderMode: 'surface' as const, visible: true }

  return {
    actorId,
    mesh,
    color: style.color,
    opacity: style.opacity,
    renderMode: style.renderMode,
    lineWidth: style.lineWidth,
    visible: style.visible,
    label: label ?? mesh.source,
  }
}

/**
 * Build a nerve canal actor from spline output.
 */
export function buildNerveCanalActor(
  points: Array<{ x: number; y: number; z: number }>,
  side: 'left' | 'right',
): MeshBuilderResult {
  if (points.length < 2) {
    return { ok: false, error: { code: 'INSUFFICIENT_POINTS', message: `Need >= 2 points for nerve canal, got ${points.length}` } }
  }

  const mesh: MeshDescriptor = {
    type: 'polyline',
    source: 'nerve-canal',
    vertices: points.flatMap(p => [p.x, p.y, p.z]),
    vertexCount: points.length,
    bounds: computeBounds(points),
    normals: [1.5], // tube radius
  }

  const actor = buildActorDescriptor(mesh, `nerve-${side}`, `神经管 ${side === 'left' ? '左侧' : '右侧'}`)
  return { ok: true, actor, mesh }
}

/**
 * Build a CPR arch actor from curve points.
 */
export function buildCprArchActor(
  points: Array<{ x: number; y: number; z: number }>,
): MeshBuilderResult {
  if (points.length < 2) {
    return { ok: false, error: { code: 'INSUFFICIENT_POINTS', message: `Need >= 2 points for CPR arch` } }
  }

  const mesh: MeshDescriptor = {
    type: 'polyline',
    source: 'cpr-arch',
    vertices: points.flatMap(p => [p.x, p.y, p.z]),
    vertexCount: points.length,
    bounds: computeBounds(points),
    normals: [2.0], // wider tube for arch visibility
  }

  const actor = buildActorDescriptor(mesh, 'cpr-arch', '牙弓曲线')
  return { ok: true, actor, mesh }
}

function computeBounds(points: Array<{ x: number; y: number; z: number }>): [number, number, number, number, number, number] {
  const xs = points.map(p => p.x)
  const ys = points.map(p => p.y)
  const zs = points.map(p => p.z)
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), Math.min(...zs), Math.max(...zs)]
}
