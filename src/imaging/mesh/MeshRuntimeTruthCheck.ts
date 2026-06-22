// ── Mesh Runtime Truth Check (extended) ──
//
// 6-point pipeline verification after extraction.

import type { MeshActorResult } from './vtk/VtkJsMeshActorFactory'

export interface TruthCheckOpts {
  imageData: any
  roi: any
  actor: MeshActorResult | null
  addedToRenderer: boolean
  rendered: boolean
  /** Does ROI actually affect the extraction? true=cropping, false=metadata-only */
  roiParticipatesInExtraction: boolean
  /** Was cache hit on this extraction? */
  cacheHit: boolean
  /** Number of meshes in scene after add */
  sceneMeshCount: number
  /** Is the mesh visible after add? */
  meshVisible: boolean
  /** Can mesh be hidden? */
  meshHideable: boolean
  /** Can mesh be removed? */
  meshRemovable: boolean
}

export function meshTruthCheck(opts: TruthCheckOpts): { pass: boolean; failures: string[]; warnings: string[] } {
  const failures: string[] = []
  const warnings: string[] = []

  if (!opts.imageData) failures.push('imageData missing')
  if (!opts.roi) failures.push('ROI missing')
  if (!opts.actor) failures.push('actor missing')
  if (!opts.actor?.polyData) failures.push('polyData missing')
  if (!opts.addedToRenderer) failures.push('actor not added to renderer')
  if (!opts.rendered) failures.push('renderWindow.render() not called')
  if (!opts.meshVisible) failures.push('mesh not visible after add')

  if (!opts.roiParticipatesInExtraction) {
    warnings.push('⚠ ROI is metadata-only — not used for volume cropping')
  }

  if (opts.sceneMeshCount > 1) {
    warnings.push(`⚠ Multiple meshes in scene: ${opts.sceneMeshCount} — possible actor leak`)
  }

  const pass = failures.length === 0

  if (pass) {
    console.log('[MeshTruthCheck] PASS')
  } else {
    console.error('[MeshTruthCheck] FAIL:', failures.join(', '))
  }
  if (warnings.length) {
    console.warn('[MeshTruthCheck] warnings:', warnings.join(', '))
  }

  return { pass, failures, warnings }
}
