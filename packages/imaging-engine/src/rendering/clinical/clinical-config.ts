// ── Clinical Rendering Config — Unified Specification ──
//
// Single entry point for all clinical-grade rendering parameters.
// The VTK.js renderer consumes this config to configure:
//   - Materials (9 medical PBR presets)
//   - Lighting (three-point clinical)
//   - HU Transfer Function (diagnostic/contrast/bone-emphasis)
//   - Camera (7 clinical presets)
//   - Post-Processing (6-pass pipeline)
//
// Usage:
//   import { CLINICAL_CONFIG } from 'imaging-engine/rendering/clinical'
//   vtkRenderer.configure(CLINICAL_CONFIG)

import { CLINICAL_MATERIALS, type ClinicalMaterialId } from './clinical-material'
import { CLINICAL_LIGHTING, lightingToVtk } from './clinical-lighting'
import { HU_TRANSFER_FUNCTIONS, type HuTransferMode, getHuTransfer } from './clinical-transfer-function'
import { CLINICAL_CAMERAS, type ClinicalCameraPreset, computeClinicalCamera } from './clinical-camera'
import { CLINICAL_POST_PROCESS } from './clinical-post-process'

export const CLINICAL_CONFIG = {
  materials: CLINICAL_MATERIALS,
  lighting: CLINICAL_LIGHTING,
  huTransfer: HU_TRANSFER_FUNCTIONS,
  cameras: CLINICAL_CAMERAS,
  postProcess: CLINICAL_POST_PROCESS,
} as const

export type {
  ClinicalMaterialId,
  HuTransferMode,
  ClinicalCameraPreset,
}

export {
  lightingToVtk,
  getHuTransfer,
  computeClinicalCamera,
}

// ── Re-export for convenience ──
export {
  CLINICAL_MATERIALS,
  CLINICAL_LIGHTING,
  HU_TRANSFER_FUNCTIONS,
  CLINICAL_CAMERAS,
  CLINICAL_POST_PROCESS,
}
