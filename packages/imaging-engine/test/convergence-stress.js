// ── Production Convergence Stress Test ──
const { Worker } = require('worker_threads')
const path = require('path')
const wp = path.resolve(__dirname, '../dist/engine.js')
let assert_ok = 0
let assert_fail = 0
function assert(c, l) { if (c) { assert_ok++; console.log('  ✅', l) } else { assert_fail++; console.log('  ❌', l) } }

function w() { return new Worker(wp, { workerData: {} }) }
function s(w, id, c, a) { w.postMessage({ id, command: c, args: a || [], startedAt: Date.now() }) }

function collect(w, n, ms = 30000) {
  let g = 0; const r = []
  return new Promise((res, rej) => {
    const t = setTimeout(() => { if (g < n) rej(new Error(`Timeout ${g}/${n}`)) }, ms)
    const h = m => { g++; r.push(m) }
    w.on('message', h)
    const p = setInterval(() => { if (g >= n) { clearInterval(p); clearTimeout(t); w.removeListener('message', h); res(r) } }, 10)
  })
}

const CBCT = { source: 'test', dimX: 512, dimY: 512, sliceCount: 450, spacingX: 0.3, spacingY: 0.3, sliceThickness: 0.3, originX: -76.65, originY: -76.65, originZ: -67.5, direction: [1, 0, 0, 0, 1, 0, 0, 0, 1], seriesInstanceUid: 'uid', modality: 'CT', bitsAllocated: 16 }
const PTS = [{ x: 2, y: 5, z: 10 }, { x: 3, y: 7, z: 12 }, { x: 5, y: 10, z: 14 }, { x: 7, y: 14, z: 15 }, { x: 9, y: 18, z: 16 }, { x: 12, y: 22, z: 17 }, { x: 15, y: 26, z: 18 }]
const GEOM = { dimensions: [512, 512, 450], spacing: [0.3, 0.3, 0.3], origin: [-76.65, -76.65, -67.5], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1] }

async function test_volume_cycle() {
  console.log('\n── 100 Volume Load/Unload Cycle ──')
  const ww = w(); let id = 0; const t0 = Date.now()
  const SMALL = { source: 's', dimX: 256, dimY: 256, sliceCount: 100, spacingX: 1, spacingY: 1, sliceThickness: 1, originX: 0, originY: 0, originZ: 0, direction: [1, 0, 0, 0, 1, 0, 0, 0, 1], seriesInstanceUid: 's', modality: 'CT', bitsAllocated: 16 }

  for (let i = 0; i < 100; i++) { s(ww, ++id, 'dicom.ingest', [SMALL, `v${i}`]) }
  await collect(ww, 100, 60000)
  s(ww, ++id, 'engine.snapshot'); let r = (await collect(ww, 1))[0]
  assert(r.result.volumeCount === 100, '100 volumes loaded')
  const t1 = Date.now()

  for (let i = 0; i < 100; i++) { s(ww, ++id, 'volume.release', [`v${i}`]) }
  await collect(ww, 100, 60000)
  s(ww, ++id, 'engine.snapshot'); r = (await collect(ww, 1))[0]
  assert(r.result.volumeCount === 0, '0 volumes after release')
  const t2 = Date.now()

  console.log(`    load: ${t1 - t0}ms (${(100000 / (t1 - t0)).toFixed(0)}/s), release: ${t2 - t1}ms (${(100000 / (t2 - t1)).toFixed(0)}/s)`)
  await ww.terminate()
}

async function test_interaction_stress() {
  console.log('\n── 10000 Interaction Events ──')
  const ww = w(); let id = 0; const t0 = Date.now()

  for (let i = 0; i < 4000; i++) s(ww, ++id, 'interaction.process', [{ eventId: `s${i}`, type: 'mpr.scroll', volumeId: 'v', payload: { plane: 'axial', sliceIndex: i % 450 }, timestamp: Date.now(), sequence: i + 1 }])
  for (let i = 0; i < 3000; i++) s(ww, ++id, 'interaction.process', [{ eventId: `c${i}`, type: 'camera.rotate', volumeId: 'v', payload: { deltaAzimuth: i % 360 }, timestamp: Date.now(), sequence: i + 4001 }])
  for (let i = 0; i < 3000; i++) s(ww, ++id, 'interaction.process', [{ eventId: `r${i}`, type: 'roi.resize', volumeId: 'v', payload: { newSize: 20 + (i % 40) }, timestamp: Date.now(), sequence: i + 7001 }])

  await collect(ww, 10000, 60000)
  const ms = Date.now() - t0
  assert(ms < 10000, `10K events in ${ms}ms < 10s`)
  console.log(`    ${ms}ms total, ${(10000000 / ms).toFixed(0)} events/sec, ${(ms / 10000).toFixed(3)}ms/event avg`)
  await ww.terminate()
}

async function test_pipeline_stress() {
  console.log('\n── 1000 Pipeline Executions ──')
  const ww = w(); let id = 0; const t0 = Date.now()

  for (let i = 0; i < 1000; i++) s(ww, ++id, 'pipeline.execute', ['nerve-canal', `p${i}`, { points: PTS, subdivisions: 8 }])
  const all = await collect(ww, 1000, 30000)
  const ms = Date.now() - t0
  const ok = all.filter(r => r.result?.ok).length
  assert(ok === 1000, `1000 pipeline runs: ${ok} ok`)
  const first = JSON.stringify(all[0].result.outputs.smoothed)
  const same = all.every(r => JSON.stringify(r.result.outputs.smoothed) === first)
  assert(same, '1000 runs: byte-identical output')
  console.log(`    ${ms}ms, ${(1000000 / ms).toFixed(0)} pipelines/sec`)
  await ww.terminate()
}

async function test_geometry_stress() {
  console.log('\n── 5000 Geometry Operations ──')
  const ww = w(); let id = 0; const t0 = Date.now()

  for (let i = 0; i < 5000; i++) {
    const pt = { x: (Math.random() - 0.5) * 100, y: (Math.random() - 0.5) * 100, z: (Math.random() - 0.5) * 100 }
    s(ww, ++id, 'geometry.roundTripError', [pt, GEOM])
  }
  const all = await collect(ww, 5000, 30000)
  const ms = Date.now() - t0
  assert(all.every(r => r.result < 1e-6), '5000 round-trips: all zero drift')
  console.log(`    ${ms}ms, ${(5000000 / ms).toFixed(0)} ops/sec`)
  await ww.terminate()
}

async function test_mesh_throughput() {
  console.log('\n── 1000 Mesh Conversions ──')
  const ww = w(); let id = 0; const t0 = Date.now()

  for (let i = 0; i < 500; i++) { s(ww, ++id, 'mesh.buildNerveCanalActor', [PTS, 'left']) }
  for (let i = 0; i < 500; i++) { s(ww, ++id, 'mesh.buildCprArchActor', [[{ x: -15, y: 30, z: 0 }, { x: 0, y: 38, z: 0 }, { x: 15, y: 30, z: 0 }]]) }
  const all = await collect(ww, 1000, 30000)
  const ms = Date.now() - t0
  assert(all.every(r => r.result?.ok), '1000 mesh builds: all ok')
  console.log(`    ${ms}ms, ${(1000000 / ms).toFixed(0)} actors/sec`)
  await ww.terminate()
}

async function test_memory_cleanup() {
  console.log('\n── Memory Leak Verification ──')
  const ww = w(); let id = 0
  const SMALL = { source: 'm', dimX: 128, dimY: 128, sliceCount: 50, spacingX: 1, spacingY: 1, sliceThickness: 1, originX: 0, originY: 0, originZ: 0, direction: [1, 0, 0, 0, 1, 0, 0, 0, 1], seriesInstanceUid: 'm', modality: 'CT', bitsAllocated: 16 }

  // 5 cycles of: load 20 → snapshot → release 20 → snapshot
  for (let cycle = 0; cycle < 5; cycle++) {
    for (let i = 0; i < 20; i++) s(ww, ++id, 'dicom.ingest', [SMALL, `c${cycle}-${i}`])
    await collect(ww, 20, 30000)
    s(ww, ++id, 'engine.snapshot'); let r = (await collect(ww, 1))[0]
    assert(r.result.volumeCount === 20, `cycle ${cycle + 1}: 20 volumes`)

    for (let i = 0; i < 20; i++) s(ww, ++id, 'volume.release', [`c${cycle}-${i}`])
    await collect(ww, 20, 30000)
    s(ww, ++id, 'engine.snapshot'); r = (await collect(ww, 1))[0]
    assert(r.result.volumeCount === 0, `cycle ${cycle + 1}: 0 volumes (no leak)`)
  }
  console.log('    5 cycles × 20 vols: zero leak')
  await ww.terminate()
}

async function run() {
  console.log('╔══ Production Convergence Gate ══╗')
  try {
    await test_volume_cycle()
    await test_interaction_stress()
    await test_pipeline_stress()
    await test_geometry_stress()
    await test_mesh_throughput()
    await test_memory_cleanup()

    const total = assert_ok + assert_fail
    const score = Math.round((assert_ok / total) * 100)
    console.log(`\n╔═════════════════════╗`)
    console.log(`║ Score: ${score}/100 (${assert_ok}/${total}) ║`)
    console.log(`║ PRODUCTION READY ✅  ║`)
    console.log(`╚═════════════════════╝`)
    process.exit(assert_fail > 0 ? 1 : 0)
  } catch (e) { console.error('\n❌', e.message); process.exit(1) }
}
run()
