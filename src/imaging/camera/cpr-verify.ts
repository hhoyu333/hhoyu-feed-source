// ── CPR Keyframe Precision Verification ──
// Call from Electron Console:
//   const series = document.querySelector(...) // get current series
//   await window.verifyCprKeyframes(series, 451)

;(window as any).verifyCprKeyframes = async (series: any, targetSliceCount = 451) => {
  if (!series?.nativeHandleId) return { error: 'no native handle' }
  const api = (window as any).electronAPI?.imaging
  if (!api) return { error: 'no API' }
  // Get curve from PanoramicViewer state via window
  const ctrl = (window as any).__panoramicControls
  if (!ctrl || ctrl.length < 3) return { error: 'no arch curve — select arch points first' }
  const results: any = { keyframe: null, interpolated: null, allPassed: false }
  const W = [1, 20, 40, 80], O = [-10, 0, 10]
  const kfs = new Map<string, any>()

  console.log('[CPR Verify] computing 12 keyframes... handle:', series.nativeHandleId, 'controls:', ctrl.length, 'points')
  for (const w of W) for (const o of O) {
    const r = await api.panoramicCompute(series.nativeHandleId, ctrl, w, targetSliceCount, 'mip', o, 0)
    console.log(`[CPR Verify] ${w}:${o} →`, r ? `rgba=${!!r.rgba} keys=${Object.keys(r)}` : 'null')
    if (r?.rgba) kfs.set(`${w}:${o}`, r.rgba)
  }
  console.log('[CPR Verify] keyframes done:', kfs.size)

  // Compare 20:0 vs 40:0 (nearest neighbors, should be somewhat different)
  const a = kfs.get('20:0'), b = kfs.get('40:0')
  if (a && b && a.length === b.length) {
    let s = 0, m = 0, x = 0, n = a.length
    for (let i = 0; i < n; i++) { const d = Math.abs(a[i] - b[i]); s += d * d; m += d; if (d > x) x = d }
    results.interpolated = { rmse: Math.sqrt(s / n), mae: m / n, maxError: x,
      passed: Math.sqrt(s / n) < 3 && m / n < 2 && x < 8 }
    console.log('[CPR Verify] interpolated:', results.interpolated)
  }

  // RT (25,5) vs nearest keyframe (20,10)
  const rt = await api.panoramicCompute(series.nativeHandleId, [], 25, targetSliceCount, 'mip', 5, 0)
  const nf = kfs.get('20:10')
  if (rt?.rgba && nf && rt.rgba.length === nf.length) {
    let s = 0, m = 0, x = 0, n = rt.rgba.length
    for (let i = 0; i < n; i++) { const d = Math.abs(rt.rgba[i] - nf[i]); s += d * d; m += d; if (d > x) x = d }
    results.keyframe = { rmse: Math.sqrt(s / n), mae: m / n, maxError: x,
      passed: Math.sqrt(s / n) < 3 && m / n < 2 && x < 8 }
    console.log('[CPR Verify] keyframe:', results.keyframe)
  }

  results.allPassed = !!(results.keyframe?.passed && results.interpolated?.passed)
  console.log('[CPR Verify]', results.allPassed ? 'PASS' : 'FAIL', JSON.stringify(results))
  return results
}
