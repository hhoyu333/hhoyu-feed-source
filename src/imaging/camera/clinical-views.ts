// ── Clinical Camera Presets ──
// 7 standard dental clinical views with smooth animation.
// Uses computeWorldCenter for unified coordinate system.

import { computeWorldCenter } from '../../imaging/core/imagingCoordinateService'

export type ClinicalView =
  | 'frontal' | 'left' | 'right'
  | 'occlusal' | 'mandible' | 'maxilla'
  | 'nerveTrack'

export interface ClinicalViewDef {
  label: string
  labelZh: string
  position: [number, number, number]   // camera position relative to center
  focalPoint: [number, number, number] // look-at relative to center
  viewUp: [number, number, number]
}

const VIEWS: Record<ClinicalView, ClinicalViewDef> = {
  frontal: {
    label: 'Frontal', labelZh: '正面',
    position: [0, 0, 1], focalPoint: [0, 0, 0], viewUp: [0, -1, 0],
  },
  left: {
    label: 'Left', labelZh: '左侧',
    position: [-1, 0, 0], focalPoint: [0, 0, 0], viewUp: [0, 0, 1],
  },
  right: {
    label: 'Right', labelZh: '右侧',
    position: [1, 0, 0], focalPoint: [0, 0, 0], viewUp: [0, 0, 1],
  },
  occlusal: {
    label: 'Occlusal', labelZh: '咬合面',
    position: [0, 0, -1], focalPoint: [0, 0, 0], viewUp: [0, -1, 0],
  },
  mandible: {
    label: 'Mandible', labelZh: '下颌',
    position: [0, 0.5, 0.8], focalPoint: [0, -0.1, 0], viewUp: [0, 0, 1],
  },
  maxilla: {
    label: 'Maxilla', labelZh: '上颌',
    position: [0, -0.5, 0.8], focalPoint: [0, 0.1, 0], viewUp: [0, 0, 1],
  },
  nerveTrack: {
    label: 'Nerve', labelZh: '神经管',
    position: [-0.7, 0.3, 0.3], focalPoint: [0, 0, 0], viewUp: [0, 0, 1],
  },
}

export const CLINICAL_VIEWS: ClinicalView[] = [
  'frontal', 'left', 'right', 'occlusal', 'mandible', 'maxilla', 'nerveTrack',
]

/**
 * Apply a clinical camera view to a VTK.js renderer.
 * Uses world-center from volume geometry. Smooth transition via camera motion.
 */
export function applyClinicalView(
  view: ClinicalView,
  renderer: any,
  renderWindow: any,
  camera: any,
  worldCenter: [number, number, number],
  diagonal: number,
  animate = true,
  durationMs = 200,
) {
  const def = VIEWS[view]
  if (!def) return

  const distance = diagonal * 1.5 // distance from center proportional to volume size

  // World-space camera position and focal point
  const [cx, cy, cz] = worldCenter
  const focal = [cx + def.focalPoint[0] * diagonal * 0.3,
                cy + def.focalPoint[1] * diagonal * 0.3,
                cz + def.focalPoint[2] * diagonal * 0.3] as [number, number, number]
  const pos = [cx + def.position[0] * distance,
               cy + def.position[1] * distance,
               cz + def.position[2] * distance] as [number, number, number]

  if (animate && durationMs > 0) {
    animateCameraTo(camera, renderer, renderWindow, pos, focal, def.viewUp, durationMs)
  } else {
    camera.setPosition(...pos)
    camera.setFocalPoint(...focal)
    camera.setViewUp(...def.viewUp)
    camera.setClippingRange(0.1, diagonal * 5)
    renderer.resetCameraClippingRange()
    renderWindow?.render?.()
  }
}

function animateCameraTo(
  camera: any, renderer: any, renderWindow: any,
  targetPos: [number, number, number],
  targetFocal: [number, number, number],
  targetUp: [number, number, number],
  durationMs: number,
) {
  const startPos = camera.getPosition() as [number, number, number]
  const startFocal = camera.getFocalPoint() as [number, number, number]
  const startUp = camera.getViewUp() as [number, number, number]
  const startTime = performance.now()

  function step() {
    const elapsed = performance.now() - startTime
    const t = Math.min(elapsed / durationMs, 1.0)
    // Ease out cubic
    const e = 1 - Math.pow(1 - t, 3)

    camera.setPosition(
      startPos[0] + (targetPos[0] - startPos[0]) * e,
      startPos[1] + (targetPos[1] - startPos[1]) * e,
      startPos[2] + (targetPos[2] - startPos[2]) * e,
    )
    camera.setFocalPoint(
      startFocal[0] + (targetFocal[0] - startFocal[0]) * e,
      startFocal[1] + (targetFocal[1] - startFocal[1]) * e,
      startFocal[2] + (targetFocal[2] - startFocal[2]) * e,
    )
    camera.setViewUp(
      startUp[0] + (targetUp[0] - startUp[0]) * e,
      startUp[1] + (targetUp[1] - startUp[1]) * e,
      startUp[2] + (targetUp[2] - startUp[2]) * e,
    )
    renderer.resetCameraClippingRange()
    renderWindow?.render?.()

    if (t < 1.0) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}
