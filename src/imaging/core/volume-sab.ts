// ── Shared Volume Data — Step 7 Enablement ──
// Creates SharedArrayBuffer from vtkImageData scalar data.
// Prerequisites: Step 8 (COOP/COEP), Step 10 (getVolumeRawBuffer).
// Usage: After volume load, call window.shareVolumeData() to create SAB.

;(window as any).shareVolumeData = () => {
  if (typeof SharedArrayBuffer === 'undefined') {
    console.warn('[SAB] SharedArrayBuffer not available — COOP/COEP may not be set')
    return { ok: false, reason: 'SharedArrayBuffer not available' }
  }

  // Access the VTK.js volume's vtkImageData via the 3D viewer
  const vtkRef = (window as any).__vtkRef?.()
  const imageData = vtkRef?.imagingVolume?.renderData
  if (!imageData) return { ok: false, reason: 'no VTK.js volume loaded' }

  const scalars = imageData.getPointData?.()?.getScalars?.()
  const data = scalars?.getData?.()
  if (!data) return { ok: false, reason: 'no scalar data' }

  // Build SharedArrayBuffer from existing data
  const sab = new SharedArrayBuffer(data.byteLength)
  const view = new Uint8Array(sab)
  const src = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  view.set(src)  // one copy

  ;(window as any).__volumeSAB = sab
  return {
    ok: true,
    sizeMB: (sab.byteLength / (1024 * 1024)).toFixed(1),
    type: 'SharedArrayBuffer',
    dimensions: imageData.getDimensions?.(),
    spacing: imageData.getSpacing?.(),
    origin: imageData.getOrigin?.(),
  }
}

// Expose VTK ref accessor for debug
;(window as any).__vtkRef = null // set by VtkJsBoneWindowViewer
