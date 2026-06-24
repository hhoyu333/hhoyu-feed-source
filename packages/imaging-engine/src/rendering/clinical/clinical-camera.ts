// ── Clinical Camera System ──
//
// Fixed medical preset cameras. No free orbit.
// All positions are relative to volume center.

export type ClinicalCameraPreset =
  | 'front'
  | 'left'
  | 'right'
  | 'occlusal'
  | 'implant_planning'
  | 'nerve_tracking'
  | 'bone_survey'

export interface ClinicalCamera {
  preset: ClinicalCameraPreset
  label: string
  labelZh: string
  /** Direction from volume center (normalized) */
  direction: [number, number, number]
  /** View-up vector */
  viewUp: [number, number, number]
  /** Distance multiplier (× diagonal) */
  distanceMultiplier: number
  /** Whether parallel projection is used */
  parallelProjection: boolean
}

export const CLINICAL_CAMERAS: Record<ClinicalCameraPreset, ClinicalCamera> = {
  front: {
    preset: 'front', label: 'Frontal', labelZh: '正面',
    direction: [0, -1, 0.08],
    viewUp: [0, 0, 1],
    distanceMultiplier: 1.25,
    parallelProjection: true,
  },
  left: {
    preset: 'left', label: 'Left Lateral', labelZh: '左侧面',
    direction: [1, 0, 0.08],
    viewUp: [0, 0, 1],
    distanceMultiplier: 1.25,
    parallelProjection: true,
  },
  right: {
    preset: 'right', label: 'Right Lateral', labelZh: '右侧面',
    direction: [-1, 0, 0.08],
    viewUp: [0, 0, 1],
    distanceMultiplier: 1.25,
    parallelProjection: true,
  },
  occlusal: {
    preset: 'occlusal', label: 'Occlusal', labelZh: '咬合面',
    direction: [0, 0.04, 1],
    viewUp: [0, -1, 0],
    distanceMultiplier: 0.90,
    parallelProjection: true,
  },
  implant_planning: {
    preset: 'implant_planning', label: 'Implant Planning', labelZh: '种植规划视角',
    direction: [0.25, -0.85, 0.45],
    viewUp: [0, 0.25, 0.97],
    distanceMultiplier: 0.80,
    parallelProjection: false,
  },
  nerve_tracking: {
    preset: 'nerve_tracking', label: 'Nerve Tracking', labelZh: '神经管追踪',
    direction: [0, -0.30, 0.95],
    viewUp: [0, -0.95, -0.30],
    distanceMultiplier: 0.65,
    parallelProjection: false,
  },
  bone_survey: {
    preset: 'bone_survey', label: 'Bone Survey', labelZh: '骨结构总览',
    direction: [0.30, -0.60, 0.72],
    viewUp: [0, 0, 1],
    distanceMultiplier: 1.40,
    parallelProjection: true,
  },
}

/**
 * Compute camera position from a clinical preset + volume geometry.
 * Returns [position, focalPoint, viewUp] for VTK.js camera.
 */
export function computeClinicalCamera(
  preset: ClinicalCameraPreset,
  volumeCenter: [number, number, number],
  volumeDiagonal: number,
): {
  position: [number, number, number]
  focalPoint: [number, number, number]
  viewUp: [number, number, number]
  parallelProjection: boolean
  parallelScale: number
} {
  const cam = CLINICAL_CAMERAS[preset]
  const dist = volumeDiagonal * cam.distanceMultiplier

  return {
    position: [
      volumeCenter[0] + cam.direction[0] * dist,
      volumeCenter[1] + cam.direction[1] * dist,
      volumeCenter[2] + cam.direction[2] * dist,
    ],
    focalPoint: volumeCenter,
    viewUp: cam.viewUp,
    parallelProjection: cam.parallelProjection,
    parallelScale: volumeDiagonal * 0.40,
  }
}
