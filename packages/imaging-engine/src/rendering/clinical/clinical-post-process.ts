// ── Clinical Post-Processing Pipeline ──
//
// Defines the rendering post-process stack in strict order.
// These are configuration parameters — the actual GPU passes
// are implemented in the VTK.js renderer via WebGL extensions.

export interface PostProcessConfig {
  /** Execution order marker (1-6) */
  pass: number
  /** Pass name */
  name: string
  /** Whether this pass is enabled */
  enabled: boolean
  /** Pass-specific parameters */
  params: Record<string, number | boolean>
}

export interface ClinicalPostProcessPipeline {
  passes: PostProcessConfig[]
}

export const CLINICAL_POST_PROCESS: ClinicalPostProcessPipeline = {
  passes: [
    // ── Pass 1: Depth ──
    {
      pass: 1, name: 'depth', enabled: true,
      params: { nearClip: 0.1, farClip: 1000, writeToTexture: 1 },
    },
    // ── Pass 2: SSAO ──
    {
      pass: 2, name: 'ssao', enabled: true,
      params: {
        radius: 4.0,          // sample radius (world-space mm equivalent)
        intensity: 0.80,      // occlusion strength
        bias: 0.02,           // depth bias to prevent self-occlusion
        samples: 16,          // sample count (quality vs performance)
        falloff: 0.0001,      // distance falloff
      },
    },
    // ── Pass 3: Edge Enhancement ──
    {
      pass: 3, name: 'edge-enhancement', enabled: true,
      params: {
        sobelThreshold: 0.12,    // edge detection sensitivity
        edgeColorR: 0.1,         // edge darkening color
        edgeColorG: 0.08,
        edgeColorB: 0.05,
        edgeWidth: 1.2,          // edge thickness (pixels)
        depthSensitivity: 0.5,   // how much depth gradient contributes
        applyToBone: 1,          // enhance bone edges
        applyToImplant: 1,       // enhance implant edges
      },
    },
    // ── Pass 4: Bloom ──
    {
      pass: 4, name: 'bloom', enabled: true,
      params: {
        threshold: 0.85,     // luminance above this blooms
        intensity: 0.30,     // bloom strength
        radius: 8,           // blur radius
        iterations: 3,       // downsample passes
        applyToImplant: 1,   // implant metal → bloom
        applyToNerve: 1,     // nerve emissive → bloom
        applyToEnamel: 0.2,  // subtle enamel bloom
      },
    },
    // ── Pass 5: Tone Mapping (ACES Filmic) ──
    {
      pass: 5, name: 'tone-mapping', enabled: true,
      params: {
        exposure: 1.0,
        contrast: 1.05,
        shoulder: 0.95,      // highlight rolloff
        midIn: 0.35,
        midOut: 0.10,
      },
    },
    // ── Pass 6: Gamma Correction ──
    {
      pass: 6, name: 'gamma-correction', enabled: true,
      params: {
        gamma: 2.2,
      },
    },
  ],
}

export function isPassEnabled(name: string): boolean {
  return CLINICAL_POST_PROCESS.passes.some(p => p.name === name && p.enabled)
}
