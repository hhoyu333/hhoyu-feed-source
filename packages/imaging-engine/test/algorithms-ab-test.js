// ── A/B Comparison: Engine Algorithms vs Legacy Renderer ──
const { Worker } = require('worker_threads')
const path = require('path')
const workerPath = path.resolve(__dirname, '../dist/engine.js')

function createWorker() { return new Worker(workerPath, { workerData: {} }) }
function send(w, id, cmd, args = []) { w.postMessage({ id, command: cmd, args, startedAt: Date.now() }) }
function assert(cond, label) { if (!cond) throw new Error('FAIL: ' + label); console.log('  ✅', label) }

async function collect(w, n, ms = 5000) {
  let got = 0; const r = []
  return new Promise((res, rej) => {
    const t = setTimeout(() => { if (got < n) rej(new Error(`Timeout ${got}/${n}`)) }, ms)
    w.on('message', m => { got++; r.push(m); if (got >= n) { clearTimeout(t); res(r) } })
    w.on('error', e => { clearTimeout(t); rej(e) })
  })
}

// ── Test data: simulated dental arch points + nerve canal points ──
const DENTAL_ARCH = [
  { x: -15, y: 30, z: 0 }, { x: -8, y: 35, z: 0 }, { x: 0, y: 38, z: 0 },
  { x: 8, y: 35, z: 0 }, { x: 15, y: 30, z: 0 }, { x: 20, y: 22, z: 0 },
]

const NERVE_POINTS = [
  { x: 2, y: 5, z: 10 }, { x: 3, y: 7, z: 12 }, { x: 5, y: 10, z: 14 },
  { x: 7, y: 14, z: 15 }, { x: 9, y: 18, z: 16 }, { x: 12, y: 22, z: 17 },
  { x: 15, y: 26, z: 18 },
]

async function testSpline(w) {
  console.log('\n── Spline (Catmull-Rom) ──')
  let id = 0

  // catmullRom with 7 points, 8 subdivisions
  send(w, ++id, 'spline.catmullRom', [NERVE_POINTS, 8])
  let r = (await collect(w, 1))[0]
  const smoothed = r.result
  assert(Array.isArray(smoothed), 'catmullRom returns array')
  // 7 points → 6 segments × 8 subdivisions + 1 = 49 points
  assert(smoothed.length === (NERVE_POINTS.length - 1) * 8 + 1,
    `catmullRom length: ${NERVE_POINTS.length - 1}*8+1 = 49 (got ${smoothed.length})`)

  // cleanPoints
  const noisy = [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0.01, z: 0 },  // too close, should be dropped
    { x: 0, y: 2, z: 0 },
    { x: NaN, y: 0, z: 0 },    // NaN, should be dropped
    { x: 0, y: 4, z: 0 },
  ]
  send(w, ++id, 'spline.cleanPoints', [noisy, 0.05])
  r = (await collect(w, 1))[0]
  const cleaned = r.result
  assert(cleaned.length === 3, `cleanPoints: 5 → 3 (got ${cleaned.length})`)

  // smoothNerveCanal pipeline
  send(w, ++id, 'spline.smoothNerveCanal', [NERVE_POINTS, 0.05, 4])
  r = (await collect(w, 1))[0]
  assert(Array.isArray(r.result) && r.result.length > NERVE_POINTS.length,
    `smooth: ${NERVE_POINTS.length} → ${r.result.length} points`)
}

async function testCurveMath(w) {
  console.log('\n── Curve Math ──')
  let id = 100

  // arc-length
  send(w, ++id, 'curve.length', [DENTAL_ARCH])
  let r = (await collect(w, 1))[0]
  const len = r.result
  assert(len > 30 && len < 50, `arch length ~${len.toFixed(1)}mm (expected 30-50mm)`)

  // cumulative lengths
  send(w, ++id, 'curve.cumulativeLengths', [DENTAL_ARCH])
  r = (await collect(w, 1))[0]
  const cum = r.result
  assert(cum.length === 6, `cumulativeLengths: 6 entries`)

  // nearest index
  const query = { x: 10, y: 35, z: 0 }
  send(w, ++id, 'curve.nearestIndex', [DENTAL_ARCH, query])
  r = (await collect(w, 1))[0]
  assert(r.result === 3, `nearestIndex: point(10,35,0) → index 3 (got ${r.result})`)

  // indexToCanvasX
  send(w, ++id, 'curve.indexToCanvasX', [DENTAL_ARCH, 2, 800])
  r = (await collect(w, 1))[0]
  const cx = r.result
  assert(cx > 0 && cx < 799, `indexToCanvasX: index 2 → canvas ~${cx.toFixed(0)}px`)

  // canvasXToIndex (round-trip)
  send(w, ++id, 'curve.canvasXToIndex', [DENTAL_ARCH, cx, 800])
  r = (await collect(w, 1))[0]
  assert(r.result === 2, `canvasXToIndex round-trip: canvas ${cx.toFixed(0)} → index 2 (got ${r.result})`)

  // point arc fraction
  const midPoint = { x: 0, y: 38, z: 0 }
  send(w, ++id, 'curve.pointArcFraction', [DENTAL_ARCH, midPoint])
  r = (await collect(w, 1))[0]
  assert(r.result > 0.3 && r.result < 0.5, `arc fraction near center: ~0.4 (got ${r.result.toFixed(3)})`)
}

async function run() {
  console.log('╔══ Algorithms A/B Test ══╗')
  try {
    const w = createWorker()
    await testSpline(w)
    await testCurveMath(w)
    await w.terminate()
    console.log('\n╔══════════╗\n║ ALL PASS ║\n╚══════════╝')
    process.exit(0)
  } catch (e) { console.error('\n❌', e.message); process.exit(1) }
}
run()
