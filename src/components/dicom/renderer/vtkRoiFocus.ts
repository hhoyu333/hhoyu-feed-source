export type FocusMode = 'none' | 'nerve' | 'custom'
export type WorldPoint = { x: number; y: number; z: number }
export type WorldBounds = [number, number, number, number, number, number]

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

export function collectNervePoints(canals: any): WorldPoint[] {
  return (['left', 'right'] as const).flatMap(side => {
    const points = canals?.[side]?.visible === false ? [] : canals?.[side]?.points
    if (!Array.isArray(points)) return []
    return points
      .map((point: any) => point?.position)
      .filter((point: any) =>
        Number.isFinite(Number(point?.x))
        && Number.isFinite(Number(point?.y))
        && Number.isFinite(Number(point?.z)))
      .map((point: any) => ({
        x: Number(point.x),
        y: Number(point.y),
        z: Number(point.z),
      }))
  })
}

export function boundsFromPoints(
  points: WorldPoint[],
  volumeBounds: number[],
  marginMm = 12,
): WorldBounds | null {
  if (!points.length || volumeBounds.length < 6) return null
  const xs = points.map(point => point.x)
  const ys = points.map(point => point.y)
  const zs = points.map(point => point.z)
  const bounds: WorldBounds = [
    clamp(Math.min(...xs) - marginMm, volumeBounds[0], volumeBounds[1]),
    clamp(Math.max(...xs) + marginMm, volumeBounds[0], volumeBounds[1]),
    clamp(Math.min(...ys) - marginMm, volumeBounds[2], volumeBounds[3]),
    clamp(Math.max(...ys) + marginMm, volumeBounds[2], volumeBounds[3]),
    clamp(Math.min(...zs) - marginMm, volumeBounds[4], volumeBounds[5]),
    clamp(Math.max(...zs) + marginMm, volumeBounds[4], volumeBounds[5]),
  ]
  return bounds
}

export function boundsAroundPoint(
  point: number[],
  volumeBounds: number[],
  radiusMm = 32,
): WorldBounds | null {
  if (point.length < 3 || volumeBounds.length < 6) return null
  return [
    clamp(point[0] - radiusMm, volumeBounds[0], volumeBounds[1]),
    clamp(point[0] + radiusMm, volumeBounds[0], volumeBounds[1]),
    clamp(point[1] - radiusMm, volumeBounds[2], volumeBounds[3]),
    clamp(point[1] + radiusMm, volumeBounds[2], volumeBounds[3]),
    clamp(point[2] - radiusMm, volumeBounds[4], volumeBounds[5]),
    clamp(point[2] + radiusMm, volumeBounds[4], volumeBounds[5]),
  ]
}

export function boundsCenter(bounds: WorldBounds) {
  return [
    (bounds[0] + bounds[1]) / 2,
    (bounds[2] + bounds[3]) / 2,
    (bounds[4] + bounds[5]) / 2,
  ]
}

export function boundsDiagonal(bounds: WorldBounds) {
  return Math.hypot(
    bounds[1] - bounds[0],
    bounds[3] - bounds[2],
    bounds[5] - bounds[4],
  )
}
