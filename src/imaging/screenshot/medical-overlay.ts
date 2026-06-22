// ── Medical Screenshot Overlay ──
// Draw scale bar, directional markers, and watermark onto exported images.
// Does NOT modify the original DICOM/rendered image.

export interface ScreenshotOverlay {
  scaleBarMm: number       // mm represented by the scale bar
  scaleBarPx: number       // pixel length of scale bar (computed from DPI)
  directionLabels: boolean // show L/R/A/P/S/I
  patientId: string
  date: string
  watermark: string        // e.g. "HHOYU Dental Imaging"
}

/**
 * Compute appropriate scale bar length in mm.
 * Chooses 5mm, 10mm, or 20mm based on FOV size.
 */
export function computeScaleBar(pixelSizeMm: number, canvasWidthPx: number): { mm: number; px: number } {
  const fovMm = pixelSizeMm * canvasWidthPx
  let mm: number
  if (fovMm < 30) mm = 5
  else if (fovMm < 80) mm = 10
  else mm = 20
  const px = Math.round(mm / pixelSizeMm)
  return { mm, px }
}

/**
 * Draw medical overlay onto a canvas 2D context.
 * Call AFTER the image has been rendered to the canvas.
 */
export function drawMedicalOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  overlay: ScreenshotOverlay,
) {
  const margin = 12
  const font = '11px -apple-system, system-ui, sans-serif'

  ctx.save()
  ctx.font = font
  ctx.textBaseline = 'bottom'
  ctx.fillStyle = 'rgba(255,255,255,0.85)'
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'
  ctx.lineWidth = 1.5

  // ── Scale bar (bottom-left) ──
  const barY = height - margin - 16
  const barStart = margin
  ctx.beginPath()
  ctx.moveTo(barStart, barY)
  ctx.lineTo(barStart + overlay.scaleBarPx, barY)
  ctx.stroke()
  // Tick marks
  ctx.beginPath()
  ctx.moveTo(barStart, barY - 6)
  ctx.lineTo(barStart, barY + 6)
  ctx.moveTo(barStart + overlay.scaleBarPx, barY - 6)
  ctx.lineTo(barStart + overlay.scaleBarPx, barY + 6)
  ctx.stroke()
  // Label
  ctx.fillText(`${overlay.scaleBarMm}mm`, barStart, barY - 8)

  // ── Direction labels (four corners) ──
  if (overlay.directionLabels) {
    ctx.font = 'bold 12px -apple-system, system-ui, sans-serif'
    dirLabel(ctx, 'L', margin, height / 2, width, height)        // Left
    dirLabel(ctx, 'R', width - margin - 14, height / 2, width, height) // Right
    dirLabel(ctx, 'A', width / 2 - 7, margin + 14, width, height)     // Anterior
    dirLabel(ctx, 'P', width / 2 - 7, height - margin - 4, width, height) // Posterior
  }

  // ── Patient info (top-left) ──
  ctx.font = font
  ctx.textBaseline = 'top'
  if (overlay.patientId) ctx.fillText(`ID: ${overlay.patientId}`, margin, margin)
  if (overlay.date) ctx.fillText(overlay.date, margin, margin + 16)

  // ── Watermark (bottom-right) ──
  ctx.font = font
  ctx.textBaseline = 'bottom'
  ctx.textAlign = 'right'
  ctx.fillStyle = 'rgba(255,255,255,0.45)'
  ctx.fillText(overlay.watermark || 'HHOYU', width - margin, height - margin)

  ctx.restore()
}

function dirLabel(ctx: CanvasRenderingContext2D, label: string, x: number, y: number, _w: number, _h: number) {
  ctx.fillStyle = 'rgba(255,255,255,0.55)'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, x, y)
}

/**
 * Create a default overlay config from case metadata.
 */
export function defaultOverlay(patientId?: string, date?: string): ScreenshotOverlay {
  return {
    scaleBarMm: 10,
    scaleBarPx: 100,
    directionLabels: true,
    patientId: patientId || '',
    date: date || new Date().toISOString().slice(0, 10),
    watermark: 'HHOYU Dental Imaging',
  }
}
