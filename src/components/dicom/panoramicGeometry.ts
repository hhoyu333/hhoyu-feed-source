export type CanvasPoint = { x: number; y: number }
export type CurvePoint = { x: number; y: number; z: number }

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

export function curveCanvasX(curve: CurvePoint[], point: CurvePoint, width: number) {
  if (curve.length < 2) return 0
  return nearestCurveIndex(curve, point) * (width - 1) / (curve.length - 1)
}

export function curveLengthMm(curve: CurvePoint[]) {
  return curve.slice(1).reduce((total, point, index) => total + Math.hypot(
    point.x - curve[index].x,
    point.y - curve[index].y,
    point.z - curve[index].z,
  ), 0)
}
