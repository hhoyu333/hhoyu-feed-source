// ── Mesh Actor Descriptor Test ──
const { Worker } = require('worker_threads')
const path = require('path')
const wp = path.resolve(__dirname, '../dist/engine.js')
function w() { return new Worker(wp, { workerData: {} }) }
function s(w, id, c, a) { w.postMessage({ id, command: c, args: a || [], startedAt: Date.now() }) }
function assert(c, l) { if (!c) throw new Error('FAIL: ' + l); console.log('  ✅', l) }
const resolve = () => new Promise((res, rej) => {
  const ww = w(); let id = 0
  const g = n => new Promise((res2, rej2) => {
    let got = 0; const r = []; const t = setTimeout(() => rej2(new Error('Timeout ' + got + '/' + n)), 3000)
    ww.on('message', m => { got++; r.push(m); if (got >= n) { clearTimeout(t); res2(r) } })
  })
  res({ s: (c, a) => { s(ww, ++id, c, a); return id }, g, t: () => ww.terminate() })
})

const NERVE = [{ x: 2, y: 5, z: 10 }, { x: 3, y: 7, z: 12 }, { x: 5, y: 10, z: 14 }, { x: 7, y: 14, z: 15 }, { x: 9, y: 18, z: 16 }, { x: 12, y: 22, z: 17 }, { x: 15, y: 26, z: 18 }]
const ARCH = [{ x: -15, y: 30, z: 0 }, { x: -8, y: 35, z: 0 }, { x: 0, y: 38, z: 0 }, { x: 8, y: 35, z: 0 }, { x: 15, y: 30, z: 0 }, { x: 20, y: 22, z: 0 }]

async function run() {
  console.log('╔══ Mesh Actor Test ══╗')
  const { s, g, t } = await resolve()

  // Spline → polyline
  console.log('\n── Spline → Polyline ──')
  s('mesh.splineToPolyline', [{ points: NERVE, source: 'nerve-canal', radius: 1.5 }])
  let r = (await g(1))[0]
  assert(r.result.type === 'polyline', 'type=polyline')
  assert(r.result.vertexCount === 7, '7 vertices')
  assert(r.result.vertices.length === 21, '21 floats (7*3)')
  assert(r.result.bounds[0] === 2, 'bounds.xMin=2')
  assert(r.result.bounds[5] === 18, 'bounds.zMax=18')

  // Curve → polyline
  console.log('\n── Curve → Polyline ──')
  s('mesh.curveToPolyline', [ARCH, 'cpr-arch'])
  r = (await g(1))[0]
  assert(r.result.type === 'polyline', 'type=polyline')
  assert(r.result.vertexCount === 6, '6 vertices for dental arch')
  assert(r.result.source === 'cpr-arch', 'source=cpr-arch')

  // Nerve canal actor
  console.log('\n── Nerve Canal Actor ──')
  s('mesh.buildNerveCanalActor', [NERVE, 'left'])
  r = (await g(1))[0]
  assert(r.result.ok, 'nerve actor ok')
  assert(r.result.actor.actorId === 'nerve-left', 'actorId=nerve-left')
  assert(r.result.actor.color[1] === 0.035, 'color.g=0.035 (nerve red)')
  assert(r.result.actor.opacity === 0.94, 'opacity=0.94')
  assert(r.result.actor.renderMode === 'surface', 'renderMode=surface')

  // CPR arch actor
  console.log('\n── CPR Arch Actor ──')
  s('mesh.buildCprArchActor', [ARCH])
  r = (await g(1))[0]
  assert(r.result.ok, 'cpr actor ok')
  assert(r.result.actor.actorId === 'cpr-arch', 'actorId=cpr-arch')
  assert(r.result.actor.color[1] === 0.85, 'color.g=0.85 (green)')
  assert(r.result.actor.lineWidth === 2, 'lineWidth=2')

  // Edge: insufficient points
  console.log('\n── Edge cases ──')
  s('mesh.buildNerveCanalActor', [[{ x: 0, y: 0, z: 0 }], 'left'])
  r = (await g(1))[0]
  assert(!r.result.ok && r.result.error.code === 'INSUFFICIENT_POINTS', '1 point → error')

  // Edge: full pipeline (spline → polyline → actor)
  s('spline.catmullRom', [NERVE, 8])
  r = (await g(1))[0]
  const smoothed = r.result
  assert(smoothed.length === 49, 'catmullRom: 49 points')

  // Convert smoothed output to polyline
  s('mesh.splineToPolyline', [{ points: smoothed, source: 'nerve-canal', radius: 1.5 }])
  r = (await g(1))[0]
  assert(r.result.vertexCount === 49, '49 vertices from smoothed spline')

  // Build actor from smoothed
  s('mesh.buildNerveCanalActor', [smoothed, 'right'])
  r = (await g(1))[0]
  assert(r.result.ok && r.result.actor.actorId === 'nerve-right', 'full pipeline: nerve-right actor')
  assert(r.result.mesh.vertexCount === 49, '49 vertices in actor mesh')

  await t()
  console.log('\n╔══════════╗\n║ ALL PASS ║\n╚══════════╝')
  process.exit(0)
}
run().catch(e => { console.error('❌', e.message); process.exit(1) })
