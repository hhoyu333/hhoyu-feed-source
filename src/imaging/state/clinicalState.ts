// ── Clinical State Sync Layer ──
// Single source of truth for all clinical rendering state.
// All modules READ from here; all user actions WRITE through here.
// No window globals, no scattered local state, no polling.

import type { BoneProfile, QualityProfile } from '../../components/dicom/renderingProfiles'
import type { RoiBox } from '../roi/roi-transparency'
import type { ClinicalView } from '../camera/clinical-views'

export interface ClinicalState {
  // CPR selection: arch curve index range (null = no selection)
  cprSelection: { start: number; end: number } | null
  // Derived from cprSelection
  roiBox: RoiBox | null
  roiEnabled: boolean
  // Camera
  cameraView: ClinicalView | null
  // Presets
  bonePreset: BoneProfile
  qualityPreset: QualityProfile
  // Visibility
  meshVisible: boolean
  nerveVisible: boolean
  ghostVisible: boolean
  ghostOpacity: number
  // Screenshot
  screenshotRequested: boolean
}

export type StateChangeHandler = (state: ClinicalState, changed: (keyof ClinicalState)[]) => void

let state: ClinicalState = {
  cprSelection: null,
  roiBox: null,
  roiEnabled: false,
  cameraView: null,
  bonePreset: 'dentalBone',
  qualityPreset: 'high',
  meshVisible: false,
  nerveVisible: true,
  ghostVisible: true,
  ghostOpacity: 0.20,
  screenshotRequested: false,
}

const listeners = new Set<StateChangeHandler>()

export function getClinicalState(): Readonly<ClinicalState> {
  return state
}

export function updateClinicalState(patch: Partial<ClinicalState>): void {
  const changed: (keyof ClinicalState)[] = []
  for (const key of Object.keys(patch) as (keyof ClinicalState)[]) {
    if (patch[key] !== undefined && patch[key] !== state[key]) {
      changed.push(key)
    }
  }
  if (changed.length === 0) return
  Object.assign(state, patch)
  listeners.forEach(fn => fn(state, changed))
}

export function subscribeClinicalState(handler: StateChangeHandler): () => void {
  listeners.add(handler)
  return () => { listeners.delete(handler) }
}

// ── Higher-level actions ──

/** CPR selection → derive ROI box */
export function setCprSelection(start: number, end: number, roiBox: RoiBox): void {
  updateClinicalState({
    cprSelection: { start, end },
    roiBox,
    roiEnabled: true,
  })
}

/** Clear CPR selection and ROI */
export function clearCprSelection(): void {
  updateClinicalState({
    cprSelection: null,
    roiBox: null,
    roiEnabled: false,
  })
}

/** Set bone rendering profile */
export function setBonePreset(preset: BoneProfile): void {
  updateClinicalState({ bonePreset: preset })
}

/** Set render quality */
export function setQualityPreset(preset: QualityProfile): void {
  updateClinicalState({ qualityPreset: preset })
}

/** Set camera clinical view */
export function setCameraView(view: ClinicalView | null): void {
  updateClinicalState({ cameraView: view })
}

/** Toggle mesh visibility */
export function setMeshVisible(visible: boolean): void {
  updateClinicalState({ meshVisible: visible })
}

// ── Debug ──
;(window as any).debugClinicalState = () => {
  console.log('[ClinicalState]', JSON.parse(JSON.stringify(state)))
  return { ...state }
}
