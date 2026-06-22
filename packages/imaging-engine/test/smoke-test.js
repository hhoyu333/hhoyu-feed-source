// ── Engine smoke test (Batch B Step 2) ──
// Tests: ping/health/echo + stateful volume lifecycle
// Usage: node packages/imaging-engine/test/smoke-test.js
// Requires: npm install && npx tsc (from packages/imaging-engine/)

const { Worker } = require('worker_threads')
const path = require('path')

const workerPath = path.resolve(__dirname, '../dist/engine.js')

async function runTest() {
  console.log('[SmokeTest] Worker path:', workerPath)

  return new Promise((resolve, reject) => {
    const worker = new Worker(workerPath, { workerData: {} })
    let responses = 0
    const expected = 12
    let volumeId = 'vol-test-001'

    worker.on('message', (msg) => {
      responses++
      const short = JSON.stringify(msg.result || msg.error).slice(0, 120)
      console.log(`[SmokeTest] #${responses}:`, short)

      if (responses >= expected) {
        console.log('[SmokeTest] ✅ All ' + expected + ' responses received')
        worker.terminate().catch(() => {})
        resolve(true)
      }
    })

    worker.on('error', (err) => {
      console.error('[SmokeTest] Worker error:', err.message)
      reject(err)
    })

    worker.on('exit', (code) => {
      if (code !== 0 && responses < expected) {
        reject(new Error('Worker exited prematurely (code ' + code + ')'))
      }
    })

    // ── Batch 1: Stateless commands (regression) ──
    let id = 0
    function send(cmd, ...args) {
      id++
      worker.postMessage({ id, command: cmd, args, startedAt: Date.now() })
    }

    console.log('[1] engine.ping ...')
    send('engine.ping')
    console.log('[2] engine.health ...')
    send('engine.health')
    console.log('[3] engine.echo ...')
    send('engine.echo', { hello: 'world' })

    // ── Batch 2: Stateful — volume lifecycle ──
    console.log('[4] volume.create ...')
    send('volume.create', volumeId)

    console.log('[5] volume.getInfo ...')
    send('volume.getInfo', volumeId)

    console.log('[6] volume.load (mock) ...')
    send('volume.load', volumeId, {
      seriesInstanceUid: '1.2.840.test.001',
      sliceCount: 512,
      rows: 512,
      columns: 512,
      estimatedMemoryBytes: 256 * 1024 * 1024,
    })

    console.log('[7] volume.getInfo (after load) ...')
    send('volume.getInfo', volumeId)

    console.log('[8] volume.setActive ...')
    send('volume.setActive', volumeId)

    console.log('[9] volume.list ...')
    send('volume.list')

    console.log('[10] engine.snapshot ...')
    send('engine.snapshot')

    console.log('[11] volume.release ...')
    send('volume.release', volumeId)

    console.log('[12] unknown command (error-safe) ...')
    send('engine.unknown')
  })
}

runTest()
  .then(() => {
    console.log('[SmokeTest] ✅ PASS')
    process.exit(0)
  })
  .catch((err) => {
    console.error('[SmokeTest] ❌ FAIL:', err.message)
    process.exit(1)
  })
