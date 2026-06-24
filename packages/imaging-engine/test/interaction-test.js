// ── Interaction Sync Integration Test ──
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

function evt(volumeId, type, payload = {}, seq = 1, id = 'evt-1') {
  return { eventId: id, type, volumeId, payload, timestamp: Date.now(), sequence: seq }
}

async function run() {
  console.log('╔══ Interaction Sync Test ══╗')
  const ww = w()
  let id = 0, r

  // ── MPR scroll ──
  console.log('\n── MPR scroll ──')
  s(ww, ++id, 'interaction.process', [evt('vol-A', 'mpr.scroll', { plane: 'axial', sliceIndex: 150 }, 1)])
  r = (await col(ww, 1))[0]
  assert(r.result.type === 'mpr.scroll', 'type=mpr.scroll')
  assert(r.result.recomputed === false, 'scroll: no recompute')
  assert(r.result.updated.mpr.sliceIndex === 150, 'sliceIndex=150')
  assert(r.result.changes.includes('mpr.axial=150'), 'change logged')

  // ── MPR scroll (coronal) ──
  s(ww, ++id, 'interaction.process', [evt('vol-A', 'mpr.scroll', { plane: 'coronal', sliceIndex: 200 }, 2, 'evt-2')])
  r = (await col(ww, 1))[0]
  assert(r.result.updated.mpr.sliceIndex === 200, 'coronal=200')

  // ── ROI resize ──
  console.log('\n── ROI resize ──')
  s(ww, ++id, 'interaction.process', [evt('vol-A', 'roi.resize', { newSize: 45 }, 3, 'evt-3')])
  r = (await col(ww, 1))[0]
  assert(r.result.type === 'roi.resize', 'type=roi.resize')
  assert(r.result.recomputed === true, 'roi: triggers recompute')

  // ── Nerve point move ──
  console.log('\n── Nerve point move ──')
  s(ww, ++id, 'interaction.process', [evt('vol-B', 'nerve.point-move', { side: 'left', pointIndex: 3, newPosition: { x: 10, y: 20, z: 5 } }, 1, 'nerve-1')])
  r = (await col(ww, 1))[0]
  assert(r.result.recomputed === true, 'nerve move: triggers recompute')
  assert(r.result.changes.some(c => c.includes('nerve.left')), 'nerve.left logged')

  // ── Dedup test ──
  console.log('\n── Dedup ──')
  s(ww, ++id, 'interaction.process', [evt('vol-A', 'mpr.scroll', { plane: 'axial', sliceIndex: 99 }, 0, 'late')])
  r = (await col(ww, 1))[0]
  assert(r.result.changes[0] === 'dedup', 'late sequence → dedup')

  // ── Camera rotate ──
  console.log('\n── Camera ──')
  s(ww, ++id, 'interaction.process', [evt('vol-C', 'camera.rotate', { deltaAzimuth: 15, deltaElevation: -5 }, 1)])
  r = (await col(ww, 1))[0]
  assert(r.result.changes.some(c => c.includes('camera.rotate')), 'rotate logged')

  // ── Batch: only last event processed for continuous interactions ──
  console.log('\n── Batch ──')
  const batch = [
    evt('vol-A', 'mpr.scroll', { plane: 'axial', sliceIndex: 50 }, 10),
    evt('vol-A', 'mpr.scroll', { plane: 'axial', sliceIndex: 51 }, 11),
    evt('vol-A', 'mpr.scroll', { plane: 'axial', sliceIndex: 52 }, 12),
  ]
  s(ww, ++id, 'interaction.batch', [batch])
  r = (await col(ww, 1))[0]
  assert(r.result.updated.mpr.sliceIndex === 52, 'batch: last event wins (52)')

  // ── Release ──
  console.log('\n── Release ──')
  s(ww, ++id, 'interaction.release', ['vol-A'])
  r = (await col(ww, 1))[0]
  assert(r.result.ok, 'release ok')

  await ww.terminate()
  console.log('\n╔══════════╗\n║ ALL PASS ║\n╚══════════╝')
  process.exit(0)
}
run().catch(e => { console.error('❌', e.message); process.exit(1) })
