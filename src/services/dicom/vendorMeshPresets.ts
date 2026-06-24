// ── Vendor-Specific Mesh Extraction Presets ──
//
// CBCT scanners from different manufacturers have different HU calibrations.
// These presets provide per-manufacturer threshold hints for mesh extraction,
// derived from CDX VIEW3DViewer .lpfx VR preset analysis and CBCT literature.
//
// Reference: CDX VRPreset decoding — pixel_value ≈ HU + 1024 (approximate)
//   Default Bone:   pixel 1646  → HU ≈ 622
//   Default Teeth1: pixel 1458  → HU ≈ 434, pixel 6102 → HU ≈ 5078
//   Hitachi Skull:  pixel 2037  → HU ≈ 1013–1044
//   Asahi Skull:    pixel 2695  → HU ≈ 1671–2130
//
// Usage:
//   import { resolveVendorMeshPreset } from './vendorMeshPresets'
//   const preset = resolveVendorMeshPreset(series?.manufacturer)
//   // Use preset.metalThresholdHint as initial metalThreshold in meshCleanup

export interface VendorMeshPreset {
  /** Vendor display name */
  label: string
  /** Bone threshold hint (HU). Adaptive algorithm uses this as a cross-check. */
  boneThresholdHint: number
  /** Metal/implant threshold hint (HU). Higher values for scanners with higher HU calibration. */
  metalThresholdHint: number
  /** Airway segmentation threshold (HU, negative). Everything below this HU is labeled as airway. */
  airwayThresholdHint: number
  /** Expected scalar max for this vendor (for adaptive metal threshold calibration). */
  expectedScalarMax: number
}

const VENDOR_MESH_PRESETS: Record<string, VendorMeshPreset> = {
  // ── Default fallback ──
  default: {
    label: 'Default',
    boneThresholdHint: 200,
    metalThresholdHint: 2800,
    airwayThresholdHint: -500,
    expectedScalarMax: 3071,
  },

  // ── Hitachi — lower HU calibration ──
  // CDX VRPreset: bone starts appearing at HU ≈ 1013–1044
  hitachi: {
    label: 'Hitachi',
    boneThresholdHint: 200,
    metalThresholdHint: 2600,
    airwayThresholdHint: -450,
    expectedScalarMax: 2800,
  },

  // ── Asahi — higher HU calibration ──
  // CDX VRPreset: bone starts appearing at HU ≈ 1671–2130
  asahi: {
    label: 'Asahi',
    boneThresholdHint: 220,
    metalThresholdHint: 3200,
    airwayThresholdHint: -550,
    expectedScalarMax: 3500,
  },

  // ── Imtec — similar to Hitachi range ──
  imtec: {
    label: 'Imtec',
    boneThresholdHint: 200,
    metalThresholdHint: 2800,
    airwayThresholdHint: -500,
    expectedScalarMax: 3000,
  },

  // ── Kavo ──
  kavo: {
    label: 'KaVo',
    boneThresholdHint: 180,
    metalThresholdHint: 2700,
    airwayThresholdHint: -480,
    expectedScalarMax: 2900,
  },

  // ── Newtom ──
  newtom: {
    label: 'Newtom',
    boneThresholdHint: 190,
    metalThresholdHint: 2800,
    airwayThresholdHint: -500,
    expectedScalarMax: 3000,
  },

  // ── Sirona / Dentsply Sirona ──
  sirona: {
    label: 'Sirona',
    boneThresholdHint: 200,
    metalThresholdHint: 2800,
    airwayThresholdHint: -500,
    expectedScalarMax: 3071,
  },

  // ── Xoran ──
  xoran: {
    label: 'Xoran',
    boneThresholdHint: 210,
    metalThresholdHint: 2900,
    airwayThresholdHint: -520,
    expectedScalarMax: 3100,
  },

  // ── Rayscan (Alpha) ──
  rayscan: {
    label: 'Rayscan Alpha',
    boneThresholdHint: 200,
    metalThresholdHint: 2800,
    airwayThresholdHint: -500,
    expectedScalarMax: 3071,
  },

  // ── Instrumentarium ──
  instrumentarium: {
    label: 'Instrumentarium',
    boneThresholdHint: 190,
    metalThresholdHint: 2700,
    airwayThresholdHint: -480,
    expectedScalarMax: 2900,
  },

  // ── Soredex (Scanora / Cranex) — present in CDX VRPreset/CT ──
  soredex: {
    label: 'Soredex',
    boneThresholdHint: 190,
    metalThresholdHint: 2700,
    airwayThresholdHint: -480,
    expectedScalarMax: 2900,
  },
}

/** Normalize manufacturer string to a known key. */
function normalizeManufacturer(raw: string): string {
  const m = (raw || '').trim().toLowerCase()
  if (!m) return 'default'
  // Map common aliases
  if (m.includes('hitachi')) return 'hitachi'
  if (m.includes('asahi')) return 'asahi'
  if (m.includes('imtec') || m.includes('3m')) return 'imtec'
  if (m.includes('kavo')) return 'kavo'
  if (m.includes('soredex') || m.includes('scanora') || m.includes('cranex')) return 'soredex'
  if (m.includes('newtom')) return 'newtom'
  if (m.includes('sirona') || m.includes('dentsply')) return 'sirona'
  if (m.includes('xoran')) return 'xoran'
  if (m.includes('rayscan') || m.includes('alpha')) return 'rayscan'
  if (m.includes('instrumentarium')) return 'instrumentarium'
  return 'default'
}

/**
 * Resolve the vendor mesh preset for a given DICOM manufacturer string.
 * Falls back to 'default' if the manufacturer is unknown.
 */
export function resolveVendorMeshPreset(manufacturer?: string): VendorMeshPreset {
  const key = normalizeManufacturer(manufacturer || '')
  return VENDOR_MESH_PRESETS[key] || VENDOR_MESH_PRESETS.default
}

/**
 * Get all known vendor presets (for debugging / UI display).
 */
export function getAllVendorPresets(): Record<string, VendorMeshPreset> {
  return { ...VENDOR_MESH_PRESETS }
}
