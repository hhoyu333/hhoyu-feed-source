export type CanvasPoint = { x: number; y: number }
export type CurvePoint = { x: number; y: number; z: number }

/**
 * @deprecated Pure curve math migrated to packages/imaging-engine/src/algorithms/curve-math.ts
 *   - nearestCurveIndex, curveCumulativeLengths, curveIndexToCanvasX,
 *     canvasXToCurveIndex, curvePointArcFraction, curveCanvasX, curveLengthMm
 *
 * Canvas/DOM functions (imageToScreenPoint, screenToImagePoint, canvasHitTolerance)
 * remain here — they depend on getBoundingClientRect().
 */

type CanvasMetrics = {
  width: number
  height: number
  getBoundingClientRect: () => {
    left: number
    top: number
    width: number
    height: number
  }
}

export function imageToScreenPoint(point: CanvasPoint, canvas: CanvasMetrics): CanvasPoint {
  const rect = canvas.getBoundingClientRect()
  return {
    x: rect.left + point.x * rect.width / Math.max(1, canvas.width),
    y: rect.top + point.y * rect.height / Math.max(1, canvas.height),
  }
}

export function screenToImagePoint(
  canvas: CanvasMetrics,
  clientX: number,
  clientY: number,
): CanvasPoint {
  const rect = canvas.getBoundingClientRect()
  return {
    x: (clientX - rect.left) * canvas.width / Math.max(1, rect.width),
    y: (clientY - rect.top) * canvas.height / Math.max(1, rect.height),
  }
}

export function canvasHitTolerance(canvas: CanvasMetrics, cssPixels: number): CanvasPoint {
  const rect = canvas.getBoundingClientRect()
  return {
    x: cssPixels * canvas.width / Math.max(1, rect.width),
    y: cssPixels * canvas.height / Math.max(1, rect.height),
  }
}

export function nearestCurveIndex(curve: CurvePoint[], point: CurvePoint) {
  let nearest = 0
  let nearestDistance = Number.POSITIVE_INFINITY
  curve.forEach((candidate, index) => {
    const distance = Math.hypot(
      candidate.x - point.x,
      candidate.y - point.y,
      candidate.z - point.z,
    )
    if (distance < nearestDistance) {
      nearest = index
      nearestDistance = distance
    }
  })
  return nearest
}

export function curveCumulativeLengths(curve: CurvePoint[]) {
  if (!curve.length) return []
  const lengths = [0]
  for (let index = 1; index < curve.length; index += 1) {
    lengths.push(lengths[index - 1] + Math.hypot(
      curve[index].x - curve[index - 1].x,
      curve[index].y - curve[index - 1].y,
      curve[index].z - curve[index - 1].z,
    ))
  }
  return lengths
}

export function curveIndexToCanvasX(curve: CurvePoint[], index: number, width: number) {
  const lengths = curveCumulativeLengths(curve)
  const total = lengths[lengths.length - 1] || 0
  if (!total || width <= 1) return 0
  const safeIndex = Math.max(0, Math.min(curve.length - 1, Math.round(index)))
  return lengths[safeIndex] * (width - 1) / total
}

export function canvasXToCurveIndex(curve: CurvePoint[], canvasX: number, width: number) {
  const lengths = curveCumulativeLengths(curve)
  const total = lengths[lengths.length - 1] || 0
  if (!total || width <= 1) return 0
  const target = Math.max(0, Math.min(total, canvasX * total / (width - 1)))
  let low = 0
  let high = lengths.length - 1
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (lengths[middle] < target) low = middle + 1
    else high = middle
  }
  if (low <= 0) return 0
  const previous = low - 1
  return target - lengths[previous] <= lengths[low] - target ? previous : low
}

export function curvePointArcFraction(curve: CurvePoint[], point: CurvePoint) {
  if (curve.length < 2) return 0
  const lengths = curveCumulativeLengths(curve)
  const total = lengths[lengths.length - 1] || 0
  if (!total) return 0

  let nearestDistance = Number.POSITIVE_INFINITY
  let nearestLength = 0
  for (let index = 0; index < curve.length - 1; index += 1) {
    const start = curve[index]
    const end = curve[index + 1]
    const delta = {
      x: end.x - start.x,
      y: end.y - start.y,
      z: end.z - start.z,
    }
    const lengthSquared = delta.x ** 2 + delta.y ** 2 + delta.z ** 2
    const ratio = lengthSquared > 0
      ? Math.max(0, Math.min(1, (
        (point.x - start.x) * delta.x
        + (point.y - start.y) * delta.y
        + (point.z - start.z) * delta.z
      ) / lengthSquared))
      : 0
    const projected = {
      x: start.x + delta.x * ratio,
      y: start.y + delta.y * ratio,
      z: start.z + delta.z * ratio,
    }
    const distance = Math.hypot(
      point.x - projected.x,
      point.y - projected.y,
      point.z - projected.z,
    )
    if (distance < nearestDistance) {
      nearestDistance = distance
      nearestLength = lengths[index] + Math.sqrt(lengthSquared) * ratio
    }
  }
  return nearestLength / total
}

export function curveCanvasX(curve: CurvePoint[], point: CurvePoint, width: number) {
  return curvePointArcFraction(curve, point) * Math.max(0, width - 1)
}

export function curveLengthMm(curve: CurvePoint[]) {
  const lengths = curveCumulativeLengths(curve)
  return lengths[lengths.length - 1] || 0
}
