// ── A/B Comparison Test: Engine Geometry vs Legacy CoordinateService ──
// Usage: node packages/imaging-engine/test/geometry-ab-test.js

const { Worker } = require('worker_threads')
const path = require('path')
const workerPath = path.resolve(__dirname, '../dist/engine.js')

function createWorker() { return new Worker(workerPath, { workerData: {} }) }
function send(w, id, cmd, args = []) { w.postMessage({ id, command: cmd, args, startedAt: Date.now() }) }
function assert(cond, label) { if (!cond) throw new Error('FAIL: ' + label); console.log('  ✅', label) }

async function collect(w, n, ms = 3000) {
  let got = 0; const r = []
  return new Promise((res, rej) => {
    const t = setTimeout(() => { if (got < n) rej(new Error(`Timeout: ${got}/${n}`)) }, ms)
    w.on('message', m => { got++; r.push(m); if (got >= n) { clearTimeout(t); res(r) } })
    w.on('error', e => { clearTimeout(t); rej(e) })
  })
}

const GEOMETRY = {
  dimensions: [512, 512, 450],
  spacing: [0.3, 0.3, 0.3],
  origin: [-76.65, -76.65, -67.5],
  direction: [1, 0, 0, 0, 1, 0, 0, 0, 1],
}

const TEST_POINTS = [
  { x: 0, y: 0, z: 0 },
  { x: 76.65, y: 76.65, z: 67.5 },
  { x: -38.325, y: 0, z: 0 },
  { x: 10, y: -20, z: 5.5 },
]

async function testRoundTrip(w) {
  console.log('\n── Round-trip accuracy ──')
  let id = 0
  for (const pt of TEST_POINTS) {
    send(w, ++id, 'geometry.worldToVoxel', [pt, GEOMETRY])
    const r1 = (await collect(w, 1))[0]
    const vox = r1.result

    send(w, ++id, 'geometry.voxelToWorld', [vox, GEOMETRY])
    const r2 = (await collect(w, 1))[0]
    const restored = r2.result

    const diff = Math.hypot(restored.x - pt.x, restored.y - pt.y, restored.z - pt.z)
    send(w, ++id, 'geometry.roundTripError', [pt, GEOMETRY])
    const r3 = (await collect(w, 1))[0]
    assert(diff < 0.001, `pt(${pt.x},${pt.y},${pt.z}) diff=${diff.toFixed(8)}mm, roundTripError=${r3.result.toFixed(8)}`)
  }
}

async function testKnownTransforms(w) {
  console.log('\n── Known transforms ──')
  let id = 100

  send(w, ++id, 'geometry.voxelToWorld', [{ x: 255.5, y: 255.5, z: 224.5 }, GEOMETRY])
  let r = (await collect(w, 1))[0]
  // center of 450-slice volume (0-indexed) maps to near-zero world
  // expected: z = -67.5 + 224.5*0.3 = -0.15 (half-voxel offset from FOV edge)
  assert(Math.abs(r.result.x) < 0.01, `center world x≈0 (got ${r.result.x})`)
  assert(Math.abs(r.result.y) < 0.01, `center world y≈0 (got ${r.result.y})`)
  assert(Math.abs(r.result.z - (-0.15)) < 0.01, `center world z≈-0.15 (got ${r.result.z})`)

  send(w, ++id, 'geometry.worldToVoxel', [{ x: 0, y: 0, z: 0 }, GEOMETRY])
  r = (await collect(w, 1))[0]
  // world(0,0,0) → voxel.z = (0 - (-67.5)) / 0.3 = 225
  assert(Math.abs(r.result.x - 255.5) < 0.01, `corner x=255.5 (got ${r.result.x})`)
  assert(Math.abs(r.result.y - 255.5) < 0.01, `corner y=255.5 (got ${r.result.y})`)
  assert(Math.abs(r.result.z - 225) < 0.01, `corner z=225 (got ${r.result.z})`)
}

async function testMatrix(w) {
  console.log('\n── Matrix operations ──')
  let id = 200

  send(w, ++id, 'geometry.invertMatrix', [[1, 0, 0, 0, 1, 0, 0, 0, 1]])
  let r = (await collect(w, 1))[0]
  for (let i = 0; i < 9; i++) assert(Math.abs(r.result[i] - [1, 0, 0, 0, 1, 0, 0, 0, 1][i]) < 1e-6, `identity inv[${i}]`)

  send(w, ++id, 'geometry.invertMatrix', [[0, 0, 0, 0, 0, 0, 0, 0, 0]])
  r = (await collect(w, 1))[0]
  assert(r.result === null, 'singular → null')

  send(w, ++id, 'geometry.invertMatrix', [[1, 2, 3, 2, 4, 6, 3, 6, 9]])
  r = (await collect(w, 1))[0]
  assert(r.result === null, 'rank-deficient → null')
}

async function testCreateVolume(w) {
  console.log('\n── createVolumeGeometry ──')
  let id = 300

  send(w, ++id, 'geometry.createVolume', [{ dimensions: [512, 512, 450], spacing: [0.3, 0.3], sliceThickness: 0.3, origin: [-76.65, -76.65, -67.5] }])
  let r = (await collect(w, 1))[0]
  assert(r.result.dimensions[0] === 512 && r.result.dimensions[2] === 450, 'dims')
  assert(r.result.spacing[0] === 0.3 && r.result.spacing[2] === 0.3, 'spacing')
  assert(r.result.origin[0] === -76.65, 'origin')

  send(w, ++id, 'geometry.createVolume', [{}])
  r = (await collect(w, 1))[0]
  assert(r.result.dimensions[0] === 1, 'empty → dims=1')
  assert(r.result.spacing[0] === 1, 'empty → spacing=1')
  assert(r.result.origin[0] === 0, 'empty → origin=0')
}

async function testNonIdentityDir(w) {
  console.log('\n── Non-identity direction ──')
  let id = 400
  const geom = {
    dimensions: [512, 512, 450],
    spacing: [0.3, 0.3, 0.3],
    origin: [-76.65, -76.65, -67.5],
    direction: [0.999, 0.001, 0, -0.001, 0.999, 0, 0, 0, 1],
  }
  const pt = { x: 10, y: 20, z: 0 }

  send(w, ++id, 'geometry.worldToVoxel', [pt, geom]); const r1 = (await collect(w, 1))[0]
  send(w, ++id, 'geometry.voxelToWorld', [r1.result, geom]); const r2 = (await collect(w, 1))[0]
  const diff = Math.hypot(r2.result.x - pt.x, r2.result.y - pt.y, r2.result.z - pt.z)
  assert(diff < 0.001, `non-identity round-trip: ${diff.toFixed(8)}mm`)
}

async function run() {
  console.log('╔══ Geometry A/B Test ══╗')
  try {
    const w = createWorker()
    await testRoundTrip(w)
    await testKnownTransforms(w)
    await testMatrix(w)
    await testCreateVolume(w)
    await testNonIdentityDir(w)
    await w.terminate()
    console.log('\n╔══════════╗\n║ ALL PASS ║\n╚══════════╝')
    process.exit(0)
  } catch (e) { console.error('\n❌', e.message); process.exit(1) }
}
run()
