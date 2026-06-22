// ── DICOM Volume Adapter — Integration Test ──
const { Worker } = require('worker_threads')
const path = require('path')
const wp = path.resolve(__dirname, '../dist/engine.js')

function w() { return new Worker(wp, { workerData: {} }) }
function s(w, id, c, a = []) { w.postMessage({ id, command: c, args: a, startedAt: Date.now() }) }
function assert(c, l) { if (!c) throw new Error('FAIL: ' + l); console.log('  ✅', l) }

async function collect(w, n, ms = 3000) {
  let g = 0; const r = []
  return new Promise((res, rej) => {
    const t = setTimeout(() => { if (g < n) rej(new Error(`Timeout ${g}/${n}`)) }, ms)
    w.on('message', m => { g++; r.push(m); if (g >= n) { clearTimeout(t); res(r) } })
    w.on('error', e => { clearTimeout(t); rej(e) })
  })
}

const REAL_CBCT = {
  source: 'folder:patient-001',
  dimX: 512, dimY: 512, sliceCount: 450,
  spacingX: 0.3, spacingY: 0.3, sliceThickness: 0.3,
  originX: -76.65, originY: -76.65, originZ: -67.5,
  direction: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  seriesInstanceUid: '1.2.840.test.001',
  modality: 'CT',
  bitsAllocated: 16,
  manufacturer: 'TestScanner',
}

async function testValidate(w) {
  console.log('\n── dicom.validate ──')
  let id = 0, r

  // Valid CBCT
  s(w, ++id, 'dicom.validate', [REAL_CBCT]); r = (await collect(w, 1))[0]
  assert(r.result.ok, 'valid CBCT: ok')
  assert(r.result.input.dimensions.x === 512, `dims.x=512`)
  assert(r.result.input.spacing.z === 0.3, `spacing.z=0.3`)

  // Invalid: zero dimensions
  s(w, ++id, 'dicom.validate', [{ dimX: 0, dimY: 0, sliceCount: 1 }]); r = (await collect(w, 1))[0]
  assert(!r.result.ok, 'zero dims: not ok')
  assert(r.result.issues.some(i => i.severity === 'error'), 'has errors')

  // Invalid: negative spacing
  s(w, ++id, 'dicom.validate', [{ dimX: 512, dimY: 512, sliceCount: 10, spacingX: -1 }]); r = (await collect(w, 1))[0]
  assert(!r.result.ok, 'negative spacing: not ok')
}

async function testNormalize(w) {
  console.log('\n── dicom.normalize ──')
  let id = 100, r

  s(w, ++id, 'dicom.normalize', [REAL_CBCT, 'vol-001']); r = (await collect(w, 1))[0]
  assert(r.result.ok, 'normalize: ok')
  assert(r.result.model.normalized, 'normalized=true')
  assert(r.result.model.geometry.dimensions[2] === 450, 'geometry.dims.z=450')
  assert(r.result.model.estimatedMemoryBytes === 512 * 512 * 450 * 2, 'memory=236MB')

  // Missing direction → defaults to identity
  s(w, ++id, 'dicom.normalize', [{ source: 'test', dimX: 256, dimY: 256, sliceCount: 100, spacingX: 1, spacingY: 1, sliceThickness: 1, originX: 0, originY: 0, originZ: 0 }, 'vol-002'])
  r = (await collect(w, 1))[0]
  assert(r.result.ok, 'no direction: ok')
  assert(r.result.model.geometry.direction[0] === 1, 'direction defaults to identity')
}

async function testIngest(w) {
  console.log('\n── dicom.ingest ──')
  let id = 200, r

  // Full pipeline
  s(w, ++id, 'dicom.ingest', [REAL_CBCT, 'ingest-001']); r = (await collect(w, 1))[0]
  assert(r.result.ok, 'ingest: ok')
  assert(r.result.volumeId === 'ingest-001', 'volumeId returned')
  assert(r.result.details.metadata.sliceCount === 450, 'metadata persisted')

  // Verify in engine state
  s(w, ++id, 'volume.getInfo', ['ingest-001']); r = (await collect(w, 1))[0]
  assert(r.result.ok, 'getInfo: ok')
  assert(r.result.data.status === 'ready', 'status=ready')
  assert(r.result.data.metadata.sliceCount === 450, 'metadata.sliceCount=450')
  assert(r.result.data.metadata.estimatedMemoryBytes === 512 * 512 * 450 * 2, 'memory persisted')

  // Snapshot
  s(w, ++id, 'engine.snapshot'); r = (await collect(w, 1))[0]
  assert(r.result.volumeCount === 1, 'snapshot: 1 volume')
  assert(r.result.totalEstimatedMemoryBytes === 512 * 512 * 450 * 2, 'snapshot: 236MB')

  // Release
  s(w, ++id, 'volume.release', ['ingest-001']); r = (await collect(w, 1))[0]
  assert(r.result.ok, 'release: ok')
}

async function testKernelIsolation(w) {
  console.log('\n── Kernel isolation ──')
  let id = 300, r

  // Existing pipelines still work
  s(w, ++id, 'pipeline.execute', ['nerve-canal', 'iso', {
    points: [{ x: 2, y: 5, z: 10 }, { x: 3, y: 7, z: 12 }, { x: 5, y: 10, z: 14 }, { x: 7, y: 14, z: 15 }, { x: 9, y: 18, z: 16 }, { x: 12, y: 22, z: 17 }, { x: 15, y: 26, z: 18 }],
    subdivisions: 8,
  }])
  r = (await collect(w, 1))[0]
  assert(r.result.ok && r.result.outputs.count === 49, 'nerve-canal pipeline still works')

  // Geometry still works
  s(w, ++id, 'geometry.roundTripError', [{ x: 10, y: 20, z: 30 }, { dimensions: [512, 512, 450], spacing: [0.3, 0.3, 0.3], origin: [-76.65, -76.65, -67.5], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1] }])
  r = (await collect(w, 1))[0]
  assert(r.result < 1e-6, 'geometry round-trip still zero')
}

async function run() {
  console.log('╔══ DICOM Volume Adapter Test ══╗')
  try {
    const ww = w()
    await testValidate(ww)
    await testNormalize(ww)
    await testIngest(ww)
    await testKernelIsolation(ww)
    await ww.terminate()
    console.log('\n╔══════════╗\n║ ALL PASS ║\n╚══════════╝')
    process.exit(0)
  } catch (e) { console.error('\n❌', e.message); process.exit(1) }
}
run()
