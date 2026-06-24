// ── Rendering Binder Integration Test ──
const { Worker } = require('worker_threads')
const path = require('path')
const wp = path.resolve(__dirname, '../dist/engine.js')
function w() { return new Worker(wp, { workerData: {} }) }
function s(w, id, c, a = []) { w.postMessage({ id, command: c, args: a, startedAt: Date.now() }) }
function assert(c, l) { if (!c) throw new Error('FAIL: ' + l); console.log('  ✅', l) }
async function col(w, n, ms = 3000) {
  let g = 0; const r = []
  return new Promise((res, rej) => {
    const t = setTimeout(() => { if (g < n) rej(new Error(`Timeout ${g}/${n}`)) }, ms)
    w.on('message', m => { g++; r.push(m); if (g >= n) { clearTimeout(t); res(r) } })
    w.on('error', e => { clearTimeout(t); rej(e) })
  })
}

const CBCT = { source: 'test', dimX: 512, dimY: 512, sliceCount: 450, spacingX: 0.3, spacingY: 0.3, sliceThickness: 0.3, originX: -76.65, originY: -76.65, originZ: -67.5, direction: [1,0,0,0,1,0,0,0,1], seriesInstanceUid: '1.2.840.test', modality: 'CT', bitsAllocated: 16 }

async function run() {
  console.log('╔══ Rendering Binder Test ══╗')
  const ww = w()
  let id = 0, r

  // Ingest a volume first
  s(ww, ++id, 'dicom.ingest', [CBCT, 'render-test-001'])
  r = (await col(ww, 1))[0]
  assert(r.result.ok, 'ingest ok')

  // ── Volume descriptor ──
  console.log('\n── Volume descriptor ──')
  s(ww, ++id, 'render.buildVolumeDescriptor', ['render-test-001'])
  r = (await col(ww, 1))[0]
  const desc = r.result.data
  assert(desc.volumeId === 'render-test-001', 'volumeId')
  assert(desc.dimensions[2] === 450, 'dimensions.z=450')
  assert(desc.spacing[0] === 0.3, 'spacing=0.3mm')
  assert(desc.scalarType === 'Int16', 'Int16 scalar')
  assert(desc.recommendedPreset.id === 'bone', 'bone preset')
  assert(desc.recommendedQuality.id === 'standard', 'auto-standard (236MB)')
  assert(desc.estimatedMemoryBytes > 200 * 1024 * 1024, '>200MB memory')

  // ── MPR descriptor ──
  console.log('\n── MPR descriptor ──')
  s(ww, ++id, 'render.buildMprDescriptor', ['render-test-001'])
  r = (await col(ww, 1))[0]
  const mpr = r.result.data
  assert(mpr.axial.plane === 'axial', 'axial plane')
  assert(mpr.coronal.plane === 'coronal', 'coronal plane')
  assert(mpr.sagittal.plane === 'sagittal', 'sagittal plane')
  assert(mpr.axial.sliceIndex === 225, 'axial center slice=225')
  assert(mpr.initialCamera.parallelProjection === true, 'parallel projection')
  assert(mpr.initialCamera.focalPoint.length === 3, 'camera focalPoint')

  // ── Render config ──
  console.log('\n── Render config ──')
  const model = { estimatedMemoryBytes: 50 * 1024 * 1024 } // 50MB small volume
  s(ww, ++id, 'render.selectQuality', [model, {}])
  r = (await col(ww, 1))[0]
  assert(r.result.quality.id === 'high', 'small vol → high')

  s(ww, ++id, 'render.selectQuality', [model, { interacting: true }])
  r = (await col(ww, 1))[0]
  assert(r.result.quality.id === 'fast', 'interacting → fast')
  assert(r.result.interacting === true, 'interacting flag')

  s(ww, ++id, 'render.selectQuality', [model, { requested: 'screenshot' }])
  r = (await col(ww, 1))[0]
  assert(r.result.quality.id === 'screenshot', 'screenshot override')
  assert(r.result.quality.sampleDistanceMm === 0.12, 'screenshot sd=0.12')

  // ── Medium volume (256MB) → auto-standard ──
  const bigModel = { estimatedMemoryBytes: 300 * 1024 * 1024 }
  s(ww, ++id, 'render.selectQuality', [bigModel, {}])
  r = (await col(ww, 1))[0]
  assert(r.result.quality.id === 'high', '300MB vol → high')
  assert(r.result.canUseHighQuality === true, 'canUseHigh=true (under 512MB)')

  await ww.terminate()
  console.log('\n╔══════════╗\n║ ALL PASS ║\n╚══════════╝')
  process.exit(0)
}
run().catch(e => { console.error('❌', e.message); process.exit(1) })
