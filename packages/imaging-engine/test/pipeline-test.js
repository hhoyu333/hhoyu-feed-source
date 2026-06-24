// ── Pipeline E2E Test ──
const { Worker } = require('worker_threads')
const path = require('path')
const workerPath = path.resolve(__dirname, '../dist/engine.js')

function createWorker() { return new Worker(workerPath, { workerData: {} }) }
function send(w, id, cmd, args = []) { w.postMessage({ id, command: cmd, args, startedAt: Date.now() }) }
function assert(cond, label) { if (!cond) throw new Error('FAIL: ' + label); console.log('  ✅', label) }

async function collect(w, n, ms = 3000) {
  let got = 0; const r = []
  return new Promise((res, rej) => {
    const t = setTimeout(() => { if (got < n) rej(new Error(`Timeout ${got}/${n}`)) }, ms)
    w.on('message', m => { got++; r.push(m); if (got >= n) { clearTimeout(t); res(r) } })
    w.on('error', e => { clearTimeout(t); rej(e) })
  })
}

const NERVE_PTS = [
  { x: 2, y: 5, z: 10 }, { x: 3, y: 7, z: 12 }, { x: 5, y: 10, z: 14 },
  { x: 7, y: 14, z: 15 }, { x: 9, y: 18, z: 16 }, { x: 12, y: 22, z: 17 }, { x: 15, y: 26, z: 18 },
]

const ARCH = [
  { x: -15, y: 30, z: 0 }, { x: -8, y: 35, z: 0 }, { x: 0, y: 38, z: 0 },
  { x: 8, y: 35, z: 0 }, { x: 15, y: 30, z: 0 }, { x: 20, y: 22, z: 0 },
]

async function testNerveCanalPipeline(w) {
  console.log('\n── nerve-canal pipeline ──')
  let id = 0

  send(w, ++id, 'pipeline.execute', ['nerve-canal', 'req-001', { points: NERVE_PTS, subdivisions: 8 }])
  const r = (await collect(w, 1))[0]
  const res = r.result

  assert(res.ok, 'pipeline OK')
  assert(res.pipelineName === 'nerve-canal', 'name=nerve-canal')
  assert(res.outputs.count > NERVE_PTS.length, `output points: ${res.outputs.count} > ${NERVE_PTS.length}`)
  assert(res.stepTimings.length >= 2, `steps executed: ${res.stepTimings.length}`)
  assert(res.stepTimings.every(s => s.elapsedMs >= 0), 'timings positive')
  assert(res.elapsedMs >= 0, 'total elapsed')
  console.log(`    → ${NERVE_PTS.length} input → ${res.outputs.count} output, ${res.elapsedMs}ms`)
}

async function testCurveInfoPipeline(w) {
  console.log('\n── curve-info pipeline ──')
  let id = 100

  send(w, ++id, 'pipeline.execute', ['curve-info', 'req-002', { points: ARCH }])
  const r = (await collect(w, 1))[0]
  const res = r.result

  assert(res.ok, 'pipeline OK')
  assert(Math.abs(res.outputs.count - 6) < 1, 'count=6')
  assert(res.outputs.length > 30, `length ~43mm (got ${res.outputs.length})`)
  assert(res.outputs.cumulativeLengths.length === 6, 'cumLengths: 6 entries')
}

async function testCurveQueryPipeline(w) {
  console.log('\n── curve-query pipeline ──')
  let id = 200

  send(w, ++id, 'pipeline.execute', ['curve-query', 'req-003', { points: ARCH, queryPoint: { x: 10, y: 35, z: 0 }, width: 800 }])
  const r = (await collect(w, 1))[0]
  const res = r.result

  assert(res.ok, 'pipeline OK')
  assert(res.outputs.nearestIndex === 3, `nearestIndex=3 (got ${res.outputs.nearestIndex})`)
  assert(res.outputs.canvasX > 0 && res.outputs.canvasX < 799, `canvasX in range (got ${res.outputs.canvasX})`)
}

async function testPipelineList(w) {
  console.log('\n── pipeline.list ──')
  let id = 300

  send(w, ++id, 'pipeline.list')
  const r = (await collect(w, 1))[0]
  const names = r.result
  assert(Array.isArray(names) && names.length >= 3, `list: ${names.length} pipelines (${names.join(', ')})`)
  assert(names.includes('nerve-canal'), 'includes nerve-canal')
  assert(names.includes('curve-info'), 'includes curve-info')
  assert(names.includes('curve-query'), 'includes curve-query')
}

async function testErrorStep(w) {
  console.log('\n── error handling ──')
  let id = 400

  // Non-existent pipeline
  send(w, ++id, 'pipeline.execute', ['nonexistent', 'req-err'])
  const r = (await collect(w, 1))[0]
  assert(r.error !== undefined, `unknown pipeline → error: ${r.error?.message?.slice(0, 50)}`)
}

async function run() {
  console.log('╔══ Pipeline Execution Test ══╗')
  try {
    const w = createWorker()
    await testNerveCanalPipeline(w)
    await testCurveInfoPipeline(w)
    await testCurveQueryPipeline(w)
    await testPipelineList(w)
    await testErrorStep(w)
    await w.terminate()
    console.log('\n╔══════════╗\n║ ALL PASS ║\n╚══════════╝')
    process.exit(0)
  } catch (e) { console.error('\n❌', e.message); process.exit(1) }
}
run()
