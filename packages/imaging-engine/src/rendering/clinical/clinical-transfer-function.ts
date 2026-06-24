// ── Clinical Transfer Function — HU LUT Mapping ──
//
// Medical-grade Hounsfield Unit → color + opacity mapping.
// Non-linear ramp with contrast enhancement mode.

import type { ColorPoint, OpacityPoint } from '../vtk-descriptors'

export type HuTransferMode = 'diagnostic' | 'contrast-enhanced' | 'bone-emphasis'

export interface HuTransferFunction {
  mode: HuTransferMode
  colors: ColorPoint[]
  opacity: OpacityPoint[]
  gradient: [number, number, number, number]
  label: string
}

// ── Diagnostic mode: balanced HU window ──

const DIAGNOSTIC: HuTransferFunction = {
  mode: 'diagnostic',
  label: '诊断模式',
  colors: [
    [-1000, 0, 0, 0],         // air → transparent
    [-800, 0.02, 0.02, 0.04], // lung/large void → dark
    [-100, 0.12, 0.14, 0.22],  // fat → blue-gray
    [0, 0.35, 0.40, 0.50],     // water/fluid → medium gray
    [40, 0.50, 0.55, 0.60],    // soft tissue → gray-blue
    [100, 0.65, 0.62, 0.52],   // early cancellous → warm beige
    [300, 0.82, 0.78, 0.62],   // dense cancellous → warm
    [600, 0.94, 0.90, 0.78],   // cortical bone boundary → white
    [1200, 1.0, 0.96, 0.88],   // dense cortical → bright
    [2000, 1.0, 1.0, 1.0],     // metal/implant → pure white
    [3000, 0.90, 0.92, 1.0],   // very dense → cool white
  ],
  opacity: [
    [-1000, 0],
    [-800, 0.005],
    [-100, 0.02],
    [0, 0.04],
    [40, 0.06],
    [100, 0.12],
    [300, 0.35],
    [600, 0.68],
    [1200, 0.92],
    [2000, 0.98],
    [3000, 1.0],
  ],
  gradient: [8, 0.66, 120, 1.0],
}

// ── Contrast-enhanced mode: wider window, more dramatic ──

const CONTRAST_ENHANCED: HuTransferFunction = {
  mode: 'contrast-enhanced',
  label: '对比增强模式',
  colors: [
    [-1000, 0, 0, 0],
    [-200, 0.04, 0.05, 0.10],
    [0, 0.30, 0.35, 0.48],
    [50, 0.55, 0.52, 0.42],
    [200, 0.85, 0.80, 0.58],
    [600, 0.98, 0.94, 0.82],
    [1400, 1.0, 0.98, 0.94],
    [2500, 1.0, 1.0, 1.0],
    [3500, 0.88, 0.90, 1.0],
  ],
  opacity: [
    [-1000, 0],
    [-200, 0.01],
    [0, 0.04],
    [50, 0.08],
    [200, 0.28],
    [600, 0.65],
    [1400, 0.90],
    [2500, 0.98],
    [3500, 1.0],
  ],
  gradient: [6, 0.72, 100, 1.0],
}

// ── Bone-emphasis mode: suppress soft tissue, highlight dense structures ──

const BONE_EMPHASIS: HuTransferFunction = {
  mode: 'bone-emphasis',
  label: '骨强调模式',
  colors: [
    [-1000, 0, 0, 0],
    [200, 0.15, 0.12, 0.08],
    [400, 0.55, 0.48, 0.30],
    [600, 0.85, 0.78, 0.55],
    [800, 0.96, 0.90, 0.72],
    [1200, 1.0, 0.96, 0.88],
    [2000, 1.0, 1.0, 0.98],
    [3000, 0.92, 0.94, 1.0],
  ],
  opacity: [
    [-1000, 0],
    [200, 0],
    [400, 0.06],
    [600, 0.28],
    [800, 0.55],
    [1200, 0.82],
    [2000, 0.95],
    [3000, 1.0],
  ],
  gradient: [4, 0.80, 90, 1.0],
}

export const HU_TRANSFER_FUNCTIONS: Record<HuTransferMode, HuTransferFunction> = {
  'diagnostic': DIAGNOSTIC,
  'contrast-enhanced': CONTRAST_ENHANCED,
  'bone-emphasis': BONE_EMPHASIS,
}

export function getHuTransfer(mode: HuTransferMode): HuTransferFunction {
  return HU_TRANSFER_FUNCTIONS[mode]
}
