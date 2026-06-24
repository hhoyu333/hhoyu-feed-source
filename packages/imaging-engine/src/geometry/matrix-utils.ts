// ── HHOYU Imaging Engine — Matrix Utilities ──
//
// Pure math — no state, no IO, no UI dependency.
// All functions are deterministic and self-contained.
//
// Migrated from: src/imaging/core/imagingCoordinateService.ts (Batch C Step 1)

export type Mat3x3 = [
  number, number, number,
  number, number, number,
  number, number, number,
]

export type Vec3 = [number, number, number]

export const IDENTITY_3X3: Mat3x3 = [
  1, 0, 0,
  0, 1, 0,
  0, 0, 1,
]

/**
 * Compute the determinant of a 3×3 matrix.
 */
export function mat3Determinant(m: Mat3x3): number {
  return m[0] * (m[4] * m[8] - m[5] * m[7])
       - m[1] * (m[3] * m[8] - m[5] * m[6])
       + m[2] * (m[3] * m[7] - m[4] * m[6])
}

/**
 * Invert a 3×3 matrix.
 * Returns null if the matrix is singular (|det| < 1e-12).
 */
export function invertMat3x3(m: Mat3x3): Mat3x3 | null {
  const det = mat3Determinant(m)
  if (Math.abs(det) < 1e-12) return null

  const invDet = 1 / det
  return [
    (m[4] * m[8] - m[5] * m[7]) * invDet,
    (m[2] * m[7] - m[1] * m[8]) * invDet,
    (m[1] * m[5] - m[2] * m[4]) * invDet,
    (m[5] * m[6] - m[3] * m[8]) * invDet,
    (m[0] * m[8] - m[2] * m[6]) * invDet,
    (m[2] * m[3] - m[0] * m[5]) * invDet,
    (m[3] * m[7] - m[4] * m[6]) * invDet,
    (m[1] * m[6] - m[0] * m[7]) * invDet,
    (m[0] * m[4] - m[1] * m[3]) * invDet,
  ]
}

/**
 * Multiply a 3×3 matrix by a 3-element vector: result = M · v
 */
export function mat3MultVec3(m: Mat3x3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ]
}

/**
 * Subtract two 3-element vectors: a − b
 */
export function vec3Sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

/**
 * Component-wise division: a / s
 */
export function vec3DivScalar(v: Vec3, s: Vec3 | number): Vec3 {
  if (typeof s === 'number') return [v[0] / s, v[1] / s, v[2] / s]
  return [v[0] / s[0], v[1] / s[1], v[2] / s[2]]
}

/**
 * Component-wise multiplication: a * s
 */
export function vec3MultScalar(v: Vec3, s: Vec3 | number): Vec3 {
  if (typeof s === 'number') return [v[0] * s, v[1] * s, v[2] * s]
  return [v[0] * s[0], v[1] * s[1], v[2] * s[2]]
}

/**
 * Vector addition: a + b
 */
export function vec3Add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

/**
 * Euclidean length
 */
export function vec3Length(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2])
}
