function readBoolean(value: unknown, fallback: boolean) {
  if (typeof value !== 'string') return fallback
  const normalized = value.trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false
  return fallback
}

const env = import.meta.env || {}

export const imagingFeatureFlags = Object.freeze({
  enableCornerstone3D: readBoolean(env.VITE_ENABLE_CORNERSTONE_3D, true),
  enableInteractive3D: readBoolean(env.VITE_ENABLE_INTERACTIVE_3D, true),
})

export type ImagingFeatureFlags = typeof imagingFeatureFlags
