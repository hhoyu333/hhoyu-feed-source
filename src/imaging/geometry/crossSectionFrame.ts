import type { Matrix3x3, Point3D } from '../core/contracts'

export interface CrossSectionFrame {
  origin: Point3D
  u: Point3D
  v: Point3D
  normal: Point3D
}

const EPSILON = 1e-10

function add(a: Point3D, b: Point3D): Point3D {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }
}

function scale(value: Point3D, factor: number): Point3D {
  return { x: value.x * factor, y: value.y * factor, z: value.z * factor }
}

function dot(a: Point3D, b: Point3D): number {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function cross(a: Point3D, b: Point3D): Point3D {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  }
}

function normalize(value: Point3D): Point3D | null {
  const length = Math.hypot(value.x, value.y, value.z)
  return length > EPSILON ? scale(value, 1 / length) : null
}

/** Patient superior/slice axis is the third direction-matrix column. */
export function patientSuperiorAxis(direction: Matrix3x3): Point3D {
  return normalize({ x: direction[2], y: direction[5], z: direction[8] })
    ?? { x: 0, y: 0, z: 1 }
}

/**
 * Build the one authoritative patient-space frame for a dental cross-section.
 * `normal` follows the dental arch, `u` is horizontal across the section and
 * `v` points down in the section image. Tilt is a rotation around `u`.
 */
export function createCrossSectionFrame(
  curve: Point3D[],
  selectedIndex: number,
  origin: Point3D,
  direction: Matrix3x3,
  angleDeg = 0,
): CrossSectionFrame | null {
  if (curve.length < 2) return null
  const previous = curve[Math.max(0, selectedIndex - 1)]
  const next = curve[Math.min(curve.length - 1, selectedIndex + 1)]
  const tangent = normalize({
    x: next.x - previous.x,
    y: next.y - previous.y,
    z: next.z - previous.z,
  })
  if (!tangent) return null

  const superior = patientSuperiorAxis(direction)
  const projectedSuperior = normalize(add(superior, scale(tangent, -dot(superior, tangent))))
  if (!projectedSuperior) return null
  const u = normalize(cross(tangent, projectedSuperior))
  if (!u) return null
  const baseV = scale(projectedSuperior, -1)

  const angle = angleDeg * Math.PI / 180
  const cosine = Math.cos(angle)
  const sine = Math.sin(angle)
  const v = normalize(add(scale(baseV, cosine), scale(tangent, -sine)))
  const normal = normalize(add(scale(tangent, cosine), scale(baseV, sine)))
  if (!v || !normal) return null
  return { origin: { ...origin }, u, v, normal }
}

export function patientPointFromSection(
  frame: CrossSectionFrame,
  horizontalMm: number,
  verticalMm: number,
): Point3D {
  return add(frame.origin, add(scale(frame.u, horizontalMm), scale(frame.v, verticalMm)))
}

export function sectionCoordinatesFromPatient(frame: CrossSectionFrame, point: Point3D) {
  const delta = {
    x: point.x - frame.origin.x,
    y: point.y - frame.origin.y,
    z: point.z - frame.origin.z,
  }
  return { u: dot(delta, frame.u), v: dot(delta, frame.v), distance: dot(delta, frame.normal) }
}
