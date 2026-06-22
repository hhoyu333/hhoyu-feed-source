// ── Engine E2E test (Batch B Finalization Gate) ──
const { Worker } = require('worker_threads')
const path = require('path')
const workerPath = path.resolve(__dirname, '../dist/engine.js')

function createWorker() { return new Worker(workerPath, { workerData: {} }) }
function send(w, id, cmd, args = []) { w.postMessage({ id, command: cmd, args, startedAt: Date.now() }) }

async function collect(w, n, ms = 5000) {
  let got = 0; const r = []
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`Timeout: ${got}/${n}`)), ms)
    w.on('message', m => { got++; r.push(m); if (got >= n) { clearTimeout(t); res(r) } })
    w.on('error', e => { clearTimeout(t); rej(e) })
    w.on('exit', c => { if (c !== 0) { clearTimeout(t); rej(new Error('Exit ' + c)) } })
  })
}

function ok(r) { return r.result?.ok === true || (r.result && !r.error) }
function err(r) { return r.error || (r.result && !r.result.ok) }
function code(r) { return r.error?.code || r.result?.error?.code || '' }

function assert(cond, label) { if (!cond) throw new Error('FAIL: ' + label); console.log('  ✅', label) }

async function testLifecycle() {
  console.log('\n── Lifecycle ──')
  const w = createWorker(); let i = 0, r

  send(w, ++i, 'volume.create', ['vol-A']); r = (await collect(w, 1))[0]
  assert(ok(r) && r.result.data.status === 'loading', 'create status=loading')

  send(w, ++i, 'volume.load', ['vol-A', { sliceCount: 512 }]); r = (await collect(w, 1))[0]
  assert(ok(r) && r.result.data.status === 'ready', 'load status=ready')

  send(w, ++i, 'volume.getInfo', ['vol-A']); r = (await collect(w, 1))[0]
  assert(r.result.data.status === 'ready' && r.result.data.metadata.sliceCount === 512, 'getInfo persisted')

  send(w, ++i, 'volume.setActive', ['vol-A']); r = (await collect(w, 1))[0]
  assert(r.result.activeVolumeId === 'vol-A', 'setActive')

  send(w, ++i, 'engine.snapshot'); r = (await collect(w, 1))[0]
  assert(r.result.volumeCount === 1 && r.result.activeVolumeId === 'vol-A', 'snapshot')

  send(w, ++i, 'volume.release', ['vol-A']); r = (await collect(w, 1))[0]
  assert(r.result.data.released === true, 'release')

  send(w, ++i, 'volume.getInfo', ['vol-A']); r = (await collect(w, 1))[0]
  assert(code(r) === 'VOLUME_NOT_FOUND', 'getInfo released=VOLUME_NOT_FOUND')

  send(w, ++i, 'engine.snapshot'); r = (await collect(w, 1))[0]
  assert(r.result.volumeCount === 0, 'snapshot clean')

  await w.terminate()
  console.log('  ✅ Lifecycle PASS')
}

async function testValidation() {
  console.log('\n── Validation ──')
  const w = createWorker(); let i = 0, r

  send(w, ++i, 'volume.load', []); r = (await collect(w, 1))[0]
  assert(code(r) === 'INVALID_ARGS', 'load no args=INVALID_ARGS')

  send(w, ++i, 'volume.load', ['ghost']); r = (await collect(w, 1))[0]
  assert(code(r) === 'VOLUME_NOT_FOUND', 'load ghost=VOLUME_NOT_FOUND')

  send(w, ++i, 'volume.create', ['dup']); r = (await collect(w, 1))[0]
  assert(ok(r), 'create ok')

  send(w, ++i, 'volume.create', ['dup']); r = (await collect(w, 1))[0]
  assert(code(r) === 'VOLUME_ALREADY_LOADED', 'dup=VOLUME_ALREADY_LOADED')

  send(w, ++i, 'volume.setActive', ['nope']); r = (await collect(w, 1))[0]
  assert(code(r) === 'VOLUME_NOT_FOUND', 'setActive ghost=VOLUME_NOT_FOUND')

  await w.terminate()
  console.log('  ✅ Validation PASS')
}

async function testMemory() {
  console.log('\n── Memory ──')
  const w = createWorker(); let i = 0, r

  for (let j = 0; j < 50; j++) send(w, ++i, 'volume.create', [`m${j}`])
  r = (await collect(w, 50))[49]; assert(ok(r), 'create 50th')

  send(w, ++i, 'engine.snapshot'); r = (await collect(w, 1))[0]
  assert(r.result.volumeCount === 50, 'snapshot 50 volumes')

  for (let j = 0; j < 50; j++) send(w, ++i, 'volume.release', [`m${j}`])
  r = (await collect(w, 50))[49]; assert(ok(r), 'release 50th')

  send(w, ++i, 'engine.snapshot'); r = (await collect(w, 1))[0]
  assert(r.result.volumeCount === 0, 'snapshot 0 after 50 releases')

  await w.terminate()
  console.log('  ✅ Memory PASS')
}

async function run() {
  console.log('╔══ Imaging Engine Finalization Gate ══╗')
  try {
    await testLifecycle(); await testValidation(); await testMemory()
    console.log('\n╔═══════════╗\n║ ALL PASS  ║\n╚═══════════╝')
    process.exit(0)
  } catch (e) { console.error('\n❌', e.message); process.exit(1) }
}
run()
