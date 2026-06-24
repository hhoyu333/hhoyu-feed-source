// ── Clinical Lighting System — Three-Point Medical Lighting ──
//
// Replaces VTK.js default flat lighting with:
//   Key Light   — 45° anterior-superior (primary illumination)
//   Fill Light  — low-intensity contralateral fill
//   Rim Light   — posterior contour separation
//
// VTK.js Phong model parameters mapped to this clinical setup.

export interface ClinicalLight {
  /** Direction vector [x, y, z] */
  direction: [number, number, number]
  /** Color [r, g, b] 0-1 */
  color: [number, number, number]
  /** Intensity multiplier */
  intensity: number
}

export interface ClinicalLightingConfig {
  key: ClinicalLight
  fill: ClinicalLight
  rim: ClinicalLight
  // ── Global ambient ──
  globalAmbient: number
  // ── Shadow settings (for custom shader) ──
  shadows: {
    enabled: boolean
    softness: number        // 0 = hard, 1 = very soft
    opacity: number         // shadow darkness
    bias: number           // depth bias
  }
}

export const CLINICAL_LIGHTING: ClinicalLightingConfig = {
  key: {
    direction: [0.45, -0.65, 0.60],   // 45° anterior-superior-right
    color: [1.0, 0.98, 0.95],          // warm white
    intensity: 1.0,
  },
  fill: {
    direction: [-0.35, -0.20, 0.10],   // contralateral low-angle
    color: [0.55, 0.60, 0.70],         // cool blue-gray
    intensity: 0.35,
  },
  rim: {
    direction: [0, -0.15, -0.70],      // posterior-superior
    color: [0.70, 0.75, 0.85],         // neutral highlight
    intensity: 0.40,
  },
  globalAmbient: 0.22,                 // ensures no pure-black areas
  shadows: {
    enabled: true,
    softness: 0.6,
    opacity: 0.35,
    bias: 0.02,
  },
}

/**
 * Convert clinical lighting to VTK.js volume property parameters.
 * VTK.js uses ambient/diffuse/specular coefficients per-actor,
 * not separate light objects. This function computes aggregate
 * coefficients that approximate the three-point setup.
 */
export function lightingToVtk(): {
  ambient: number
  diffuse: number
  specular: number
  specularPower: number
} {
  const { key, fill, rim, globalAmbient } = CLINICAL_LIGHTING

  // Aggregate diffuse from key + fill as primary illumination
  const totalDiffuse = (key.intensity * 0.65 + fill.intensity * 0.25 + rim.intensity * 0.10)

  return {
    ambient: globalAmbient,
    diffuse: Math.min(1.0, totalDiffuse),
    specular: 0.35,
    specularPower: 48,
  }
}
