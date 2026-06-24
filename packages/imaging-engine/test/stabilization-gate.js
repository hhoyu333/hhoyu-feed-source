// ── Compute Kernel Stabilization Gate ──
const { Worker } = require('worker_threads')
const path = require('path')
const workerPath = path.resolve(__dirname, '../dist/engine.js')

function createWorker() { return new Worker(workerPath, { workerData: {} }) }
function send(w, id, cmd, args = []) { w.postMessage({ id, command: cmd, args, startedAt: Date.now() }) }
function assert(cond, label) { if (!cond) throw new Error('FAIL: ' + label); else { ok++; console.log('  ✅', label) } }

let ok = 0
let fail = 0

async function collect(w, n, ms = 5000) {
  let got = 0; const r = []
  return new Promise((res, rej) => {
    const t = setTimeout(() => { if (got < n) rej(new Error(`Timeout ${got}/${n}`)) }, ms)
    w.on('message', m => { got++; r.push(m); if (got >= n) { clearTimeout(t); res(r) } })
    w.on('error', e => { clearTimeout(t); rej(e) })
  })
}

const PTS_7 = [
  { x: 2, y: 5, z: 10 }, { x: 3, y: 7, z: 12 }, { x: 5, y: 10, z: 14 },
  { x: 7, y: 14, z: 15 }, { x: 9, y: 18, z: 16 }, { x: 12, y: 22, z: 17 }, { x: 15, y: 26, z: 18 },
]

const ARCH = [
  { x: -15, y: 30, z: 0 }, { x: -8, y: 35, z: 0 }, { x: 0, y: 38, z: 0 },
  { x: 8, y: 35, z: 0 }, { x: 15, y: 30, z: 0 }, { x: 20, y: 22, z: 0 },
]

const GEOM = {
  dimensions: [512, 512, 450], spacing: [0.3, 0.3, 0.3],
  origin: [-76.65, -76.65, -67.5], direction: [1, 0, 0, 0, 1, 0, 0, 0, 1],
}

// ═══════════════ Determinism Test ═══════════════
async function testDeterminism(w) {
  console.log('\n── Determinism (1000 runs) ──')
  let id = 0

  const pts = JSON.parse(JSON.stringify(PTS_7))

  // Run same pipeline 1000 times
  const outputs = []
  for (let i = 0; i < 1000; i++) {
    send(w, ++id, 'pipeline.execute', ['nerve-canal', `det-${i}`, { points: pts, subdivisions: 8 }])
    if ((i + 1) % 200 === 0) {
      const batch = await collect(w, 200)
      batch.forEach(r => outputs.push(JSON.stringify(r.result.outputs.smoothed)))
    }
  }

  // All 1000 outputs must be identical
  const first = outputs[0]
  let identical = true
  for (let i = 1; i < outputs.length; i++) {
    if (outputs[i] !== first) { identical = false; console.log(`  MISMATCH at run ${i}`); break }
  }
  assert(identical, `1000 pipeline runs identical (sample: ${first.slice(0, 80)}...)`)
}

// ═══════════════ Geometry Consistency ═══════════════
async function testGeometryConsistency(w) {
  console.log('\n── Geometry consistency ──')
  let id = 1000

  // Round-trip: world → voxel → world must be identity
  const pt = { x: 10, y: -20, z: 5.5 }
  send(w, ++id, 'geometry.worldToVoxel', [pt, GEOM])
  let r = (await collect(w, 1))[0]
  const vox = r.result
  send(w, ++id, 'geometry.voxelToWorld', [vox, GEOM])
  r = (await collect(w, 1))[0]
  const restored = r.result
  const diff = Math.hypot(restored.x - pt.x, restored.y - pt.y, restored.z - pt.z)
  assert(diff < 1e-6, `geometry round-trip diff: ${diff.toFixed(12)}mm`)

  // Repeat 100 times for different points
  for (let i = 0; i < 100; i++) {
    const testPt = { x: Math.random() * 100 - 50, y: Math.random() * 100 - 50, z: Math.random() * 100 - 50 }
    send(w, ++id, 'geometry.worldToVoxel', [testPt, GEOM])
    r = (await collect(w, 1))[0]
    const voxPt = r.result
    send(w, ++id, 'geometry.voxelToWorld', [voxPt, GEOM])
    r = (await collect(w, 1))[0]
    const restoredPt = r.result
    const d = Math.hypot(restoredPt.x - testPt.x, restoredPt.y - testPt.y, restoredPt.z - testPt.z)
    if (d >= 1e-6) { fail++; console.log(`  MISMATCH at iter ${i}: diff=${d}`); return }
  }
  assert(true, '100 random point round-trips: all diff < 1e-6mm')
}

// ═══════════════ Pipeline Stability ═══════════════
async function testPipelineStability(w) {
  console.log('\n── Pipeline stability ──')
  let id = 2000

  // nerve-canal: verify step timings are present + consistent
  send(w, ++id, 'pipeline.execute', ['nerve-canal', 'stab-1', { points: PTS_7, subdivisions: 8 }])
  let r = (await collect(w, 1))[0]
  assert(r.result.ok && r.result.stepTimings.length === 2, 'nerve-canal: 2 steps')
  assert(r.result.stepTimings[0].step.includes('cleanPoints'), 'step 0: cleanPoints')
  assert(r.result.stepTimings[1].step.includes('catmullRom'), 'step 1: catmullRom')

  // curve-info
  send(w, ++id, 'pipeline.execute', ['curve-info', 'stab-2', { points: ARCH }])
  r = (await collect(w, 1))[0]
  assert(r.result.ok, 'curve-info: ok')
  assert(r.result.outputs.count === 6, 'curve-info: 6 points')

  // curve-query
  send(w, ++id, 'pipeline.execute', ['curve-query', 'stab-3', { points: ARCH, queryPoint: { x: 0, y: 38, z: 0 }, width: 800 }])
  r = (await collect(w, 1))[0]
  assert(r.result.ok, 'curve-query: ok')
  assert(r.result.outputs.nearestIndex === 2, 'curve-query: nearestIndex=2')
}

// ═══════════════ Cross-module Consistency ═══════════════
async function testCrossModule(w) {
  console.log('\n── Cross-module consistency ──')
  let id = 3000

  // Raw spline.catmullRom vs pipeline nerve-canal: same output
  send(w, ++id, 'spline.catmullRom', [PTS_7, 8])
  let r = (await collect(w, 1))[0]
  const raw = JSON.stringify(r.result)

  send(w, ++id, 'pipeline.execute', ['nerve-canal', 'cross', { points: PTS_7, subdivisions: 8 }])
  r = (await collect(w, 1))[0]
  const viaPipeline = JSON.stringify(r.result.outputs.smoothed)

  assert(raw === viaPipeline, 'raw catmullRom == pipeline output')

  // Raw curve functions vs pipeline curve-info
  send(w, ++id, 'curve.length', [ARCH])
  r = (await collect(w, 1))[0]
  const rawLen = r.result

  send(w, ++id, 'pipeline.execute', ['curve-info', 'cross2', { points: ARCH }])
  r = (await collect(w, 1))[0]
  const pipeLen = r.result.outputs.length

  assert(Math.abs(rawLen - pipeLen) < 1e-6, `curve.length: raw=${rawLen.toFixed(6)} == pipeline=${pipeLen.toFixed(6)}`)
}

// ═══════════════ Memory Safety ═══════════════
async function testMemorySafety(w) {
  console.log('\n── Memory safety ──')
  let id = 4000

  // Create/release 100 volumes, verify snapshot clean
  for (let i = 0; i < 100; i++) send(w, ++id, 'volume.create', [`mem-${i}`])
  await collect(w, 100)

  send(w, ++id, 'engine.snapshot')
  let r = (await collect(w, 1))[0]
  assert(r.result.volumeCount === 100, 'after 100 creates: 100 volumes')

  for (let i = 0; i < 100; i++) send(w, ++id, 'volume.release', [`mem-${i}`])
  await collect(w, 100)

  send(w, ++id, 'engine.snapshot')
  r = (await collect(w, 1))[0]
  assert(r.result.volumeCount === 0, 'after 100 releases: 0 volumes (no leak)')

  // Run pipelines after volume stress — should be unaffected
  send(w, ++id, 'pipeline.execute', ['nerve-canal', 'mem-test', { points: PTS_7, subdivisions: 8 }])
  r = (await collect(w, 1))[0]
  assert(r.result.ok && r.result.outputs.count === 49, 'pipeline still works after volume stress')
}

// ═══════════════ Run ═══════════════
async function run() {
  console.log('╔══ Compute Kernel Stabilization Gate ══╗')
  try {
    const w = createWorker()
    await testDeterminism(w)
    await testGeometryConsistency(w)
    await testPipelineStability(w)
    await testCrossModule(w)
    await testMemorySafety(w)
    await w.terminate()

    console.log(`\n╔══════════════════╗`)
    console.log(`║ ALL ${ok} PASSES     ║`)
    console.log(`╚══════════════════╝`)
    process.exit(fail > 0 ? 1 : 0)
  } catch (e) { console.error('\n❌', e.message); process.exit(1) }
}
run()
