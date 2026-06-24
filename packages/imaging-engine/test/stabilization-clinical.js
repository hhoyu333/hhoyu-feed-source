// ── Clinical System Stabilization Gate ──
const { Worker } = require('worker_threads')
const path = require('path')
const wp = path.resolve(__dirname, '../dist/engine.js')

function w() { return new Worker(wp, { workerData: {} }) }
function s(w, id, c, a) { w.postMessage({ id, command: c, args: a || [], startedAt: Date.now() }) }
function assert(c, l) { if (!c) throw new Error('FAIL: ' + l); console.log('  ✅', l) }

function collect(w, n, ms = 10000) {
  let g = 0; const r = []
  const handler = m => { g++; r.push(m); if (g >= n) { w.removeListener('message', handler); w.removeListener('error', errH); clearTimeout(t); } }
  const errH = e => { clearTimeout(t); throw e }
  const t = setTimeout(() => { w.removeListener('message', handler); throw new Error(`Timeout ${g}/${n}`) }, ms)
  w.on('message', handler)
  return new Promise((res, rej) => {
    const poll = setInterval(() => { if (g >= n) { clearInterval(poll); res(r) } }, 10)
    setTimeout(() => { clearInterval(poll); if (g < n) rej(new Error(`Timeout ${g}/${n}`)) }, ms)
  })
}

const CBCT = { source: 'test', dimX: 512, dimY: 512, sliceCount: 450, spacingX: 0.3, spacingY: 0.3, sliceThickness: 0.3, originX: -76.65, originY: -76.65, originZ: -67.5, direction: [1, 0, 0, 0, 1, 0, 0, 0, 1], seriesInstanceUid: 'uid', modality: 'CT', bitsAllocated: 16 }
const PTS = [{ x: 2, y: 5, z: 10 }, { x: 3, y: 7, z: 12 }, { x: 5, y: 10, z: 14 }, { x: 7, y: 14, z: 15 }, { x: 9, y: 18, z: 16 }, { x: 12, y: 22, z: 17 }, { x: 15, y: 26, z: 18 }]
const GEOM = { dimensions: [512, 512, 450], spacing: [0.3, 0.3, 0.3], origin: [-76.65, -76.65, -67.5], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1] }

async function e2e() {
  console.log('\n── E2E Consistency (100 runs) ──')
  const ww = w(); let id = 0
  for (let i = 0; i < 100; i++) {
    s(ww, ++id, 'dicom.ingest', [CBCT, `e2e-${i}`])
    s(ww, ++id, 'pipeline.execute', ['nerve-canal', `p-${i}`, { points: PTS, subdivisions: 8 }])
    s(ww, ++id, 'geometry.roundTripError', [{ x: 10, y: 20, z: 30 }, GEOM])
    s(ww, ++id, 'render.buildVolumeDescriptor', [`e2e-${i}`])
  }
  const all = await collect(ww, 400, 30000)
  const ingest_ok = all.filter((_, i) => i % 4 === 0).every(r => r.result?.ok)
  const nerve_out = all.filter((_, i) => i % 4 === 1).map(r => JSON.stringify(r.result?.outputs?.smoothed))
  const geo = all.filter((_, i) => i % 4 === 2).map(r => r.result)
  const render = all.filter((_, i) => i % 4 === 3).map(r => r.result?.data?.dimensions?.[2])
  assert(ingest_ok, '100/100 ingest ok')
  assert(geo.every(e => e < 1e-6), '100/100 geometry zero')
  assert(nerve_out.every(o => o === nerve_out[0]), '100/100 nerve identical')
  assert(render.every(d => d === 450), '100/100 render dims.z=450')
  await ww.terminate()
}

async function stress() {
  console.log('\n── Interaction Stress (1000 events) ──')
  const ww = w(); let id = 0
  for (let i = 0; i < 500; i++) s(ww, ++id, 'interaction.process', [{ eventId: `s${i}`, type: 'mpr.scroll', volumeId: 'v', payload: { plane: 'axial', sliceIndex: i % 450 }, timestamp: Date.now(), sequence: i + 1 }])
  for (let i = 0; i < 250; i++) s(ww, ++id, 'interaction.process', [{ eventId: `c${i}`, type: 'camera.rotate', volumeId: 'v', payload: { deltaAzimuth: i % 360, deltaElevation: 0 }, timestamp: Date.now(), sequence: i + 501 }])
  for (let i = 0; i < 250; i++) s(ww, ++id, 'interaction.process', [{ eventId: `r${i}`, type: 'roi.resize', volumeId: 'v', payload: { newSize: 20 + (i % 40) }, timestamp: Date.now(), sequence: i + 751 }])
  const start = Date.now()
  const all = await collect(ww, 1000, 30000)
  const ms = Date.now() - start
  assert(all.length === 1000, `1000 events in ${ms}ms (${(1000000/ms).toFixed(0)}/s)`)
  assert(ms < 5000, `total time ${ms}ms < 5s`)
  await ww.terminate()
}

async function memory() {
  console.log('\n── Memory Stability ──')
  const ww = w(); let id = 0
  for (let i = 0; i < 30; i++) s(ww, ++id, 'dicom.ingest', [{ source: 'm', dimX: 256, dimY: 256, sliceCount: 100, spacingX: 1, spacingY: 1, sliceThickness: 1, originX: 0, originY: 0, originZ: 0, direction: [1, 0, 0, 0, 1, 0, 0, 0, 1], seriesInstanceUid: `m${i}`, modality: 'CT', bitsAllocated: 16 }, `mem-${i}`])
  await collect(ww, 30, 20000)
  s(ww, ++id, 'engine.snapshot'); let r = (await collect(ww, 1))[0]
  assert(r.result.volumeCount === 30, '30 volumes loaded')
  for (let i = 0; i < 30; i++) s(ww, ++id, 'volume.release', [`mem-${i}`])
  await collect(ww, 30, 20000)
  s(ww, ++id, 'engine.snapshot'); r = (await collect(ww, 1))[0]
  assert(r.result.volumeCount === 0, '0 volumes after release')
  s(ww, ++id, 'pipeline.execute', ['nerve-canal', 'post', { points: PTS, subdivisions: 8 }])
  r = (await collect(ww, 1))[0]
  assert(r.result.ok && r.result.outputs.count === 49, 'pipeline ok post-stress')
  await ww.terminate()
}

async function drift() {
  console.log('\n── Cross-Module Drift ──')
  const ww = w(); let id = 0
  for (let i = 0; i < 10; i++) { s(ww, ++id, 'spline.catmullRom', [PTS, 8]); s(ww, ++id, 'pipeline.execute', ['nerve-canal', `d${i}`, { points: PTS, subdivisions: 8 }]) }
  const all = await collect(ww, 20)
  for (let i = 0; i < 10; i++) {
    assert(JSON.stringify(all[i * 2].result) === JSON.stringify(all[i * 2 + 1].result.outputs.smoothed), `drift ${i + 1}`)
  }
  s(ww, ++id, 'render.buildVolumeDescriptor', [])
  let r = (await collect(ww, 1))[0]
  assert(r.error || !r.result?.ok, 'missing volumeId → error')
  await ww.terminate()
}

async function run() {
  console.log('╔══ Clinical Stabilization Gate ══╗')
  try {
    await e2e()
    await stress()
    await memory()
    await drift()
    console.log('\n╔══════════╗\n║ ALL PASS ║\n╚══════════╝')
    process.exit(0)
  } catch (e) { console.error('\n❌', e.message); process.exit(1) }
}
run()
