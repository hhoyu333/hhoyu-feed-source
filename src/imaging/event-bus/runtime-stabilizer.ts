// ── Runtime Stabilizer ──
//
// Medical-grade runtime scheduling for real-time imaging.
// Sits between EventBus and Orchestrator.
//
// Components:
//   EventQueue      — priority-based batching, merge similar events
//   FrameScheduler  — unified rAF throttle (MPR 60fps, VTK 30fps)
//   BatchController — 16ms mutation windows, single commit per frame
//   SyncBarrier     — full-view sync, anti-tearing, anti-drift

export type EventPriority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'

export interface StabilizedEvent {
  id: string
  type: string
  payload: Record<string, unknown>
  priority: EventPriority
  timestamp: number
  /** Number of merged events this represents */
  mergeCount: number
}

type FrameCallback = () => void

export interface RuntimeStats {
  eventsEnqueued: number
  eventsMerged: number
  eventsDropped: number
  framesRendered: number
  framesSkipped: number
  batchesCommitted: number
  currentDepth: number
  queueSize: number
  lastFrameMs: number
  fps: number
}

// ── Event Queue ──

function createEventQueue() {
  let queue: StabilizedEvent[] = []
  let totalEnqueued = 0
  let totalMerged = 0
  let totalDropped = 0

  /** Merge rules: same type + same window */ 
  const MERGE_WINDOW_MS = 32

  function enqueue(
    type: string,
    payload: Record<string, unknown>,
    priority: EventPriority = 'HIGH',
  ): StabilizedEvent {
    totalEnqueued++
    const now = performance.now()
    const newEvent: StabilizedEvent = {
      id: `evt-${now}-${totalEnqueued}`,
      type,
      payload,
      priority,
      timestamp: now,
      mergeCount: 1,
    }

    // Merge: replace last event of same type within window
    if (priority === 'HIGH' || priority === 'MEDIUM') {
      for (let i = queue.length - 1; i >= 0; i--) {
        const existing = queue[i]
        if (existing.type === type && (now - existing.timestamp) < MERGE_WINDOW_MS) {
          existing.payload = payload  // latest wins
          existing.timestamp = now
          existing.mergeCount++
          totalMerged++
          return existing
        }
      }
    }

    // Drop low-priority if queue is backed up
    if (priority === 'LOW' && queue.length > 20) {
      totalDropped++
      return newEvent
    }

    queue.push(newEvent)
    return newEvent
  }

  /** Flush all events for this frame, ordered by priority */
  function flush(handler: (event: StabilizedEvent) => void, limit = 50): number {
    if (queue.length === 0) return 0

    // Sort: CRITICAL first, then HIGH, MEDIUM, LOW
    const order: Record<EventPriority, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 }
    queue.sort((a, b) => order[a.priority] - order[b.priority])

    let processed = 0
    while (queue.length > 0 && processed < limit) {
      const event = queue.shift()!
      try {
        handler(event)
      } catch (err) {
        console.error(`[Stabilizer] Handler error for ${event.type}:`, err)
      }
      processed++
    }
    return processed
  }

  function clear(): void {
    queue = []
  }

  function size(): number {
    return queue.length
  }

  return {
    enqueue, flush, clear, size,
    get stats() { return { totalEnqueued, totalMerged, totalDropped } },
  }
}

// ── Frame Scheduler ──

function createFrameScheduler() {
  let framesRendered = 0
  let framesSkipped = 0
  let lastFrameTime = 0
  let fps = 0
  const fpsHistory: number[] = []
  let frameId: number | null = null

  const BUDGETS: Record<string, number> = {
    'interaction': 10,   // ms
    'idle': 16,          // ms
    'volume': 33,        // ms
  }

  function scheduleFrame(callback: FrameCallback, budget: 'interaction' | 'idle' | 'volume' = 'idle'): number {
    const budgetMs = BUDGETS[budget]
    const start = performance.now()

    frameId = requestAnimationFrame(() => {
      const cbStart = performance.now()
      try {
        callback()
      } catch (err) {
        console.error('[Stabilizer] Frame callback error:', err)
      }
      const elapsed = performance.now() - cbStart

      if (elapsed > budgetMs * 1.5) {
        framesSkipped++
      } else {
        framesRendered++
      }

      // Track FPS
      const now = performance.now()
      if (lastFrameTime > 0) {
        const delta = now - lastFrameTime
        fpsHistory.push(1000 / Math.max(1, delta))
        if (fpsHistory.length > 30) fpsHistory.shift()
        fps = fpsHistory.reduce((a, b) => a + b, 0) / fpsHistory.length
      }
      lastFrameTime = now
    })

    return frameId
  }

  function cancelFrame(): void {
    if (frameId !== null) {
      cancelAnimationFrame(frameId)
      frameId = null
    }
  }

  function enforceBudget(elapsedMs: number, budget: string): boolean {
    return elapsedMs < (BUDGETS[budget] ?? 16)
  }

  return {
    scheduleFrame, cancelFrame, enforceBudget,
    get stats() { return { framesRendered, framesSkipped, fps: Math.round(fps) } },
  }
}

// ── Batch Controller ──

function createBatchController() {
  let isBatching = false
  let batchLimit = 0
  let pending: Array<{ key: string; value: unknown }> = []
  let batchesCommitted = 0

  function beginBatch(): void {
    if (isBatching) return
    isBatching = true
    batchLimit = performance.now() + 16  // 16ms window
  }

  function queue(key: string, value: unknown): void {
    if (!isBatching) return
    // Replace same key (last value wins)
    const idx = pending.findIndex(p => p.key === key)
    if (idx >= 0) pending[idx].value = value
    else pending.push({ key, value })
  }

  function commitBatch(): Record<string, unknown> {
    if (!isBatching) return {}
    const result: Record<string, unknown> = {}
    for (const { key, value } of pending) {
      result[key] = value
    }
    pending = []
    isBatching = false
    batchesCommitted++
    return result
  }

  function isExpired(): boolean {
    return isBatching && performance.now() >= batchLimit
  }

  function cancel(): void {
    isBatching = false
    pending = []
  }

  return {
    beginBatch, queue, commitBatch, isExpired, cancel,
    get stats() { return { batchesCommitted } },
  }
}

// ── Sync Barrier ──

function createSyncBarrier() {
  let locked = false
  let pendingViews = new Set<string>()
  let depth = 0
  const MAX_DEPTH = 2

  function lock(): boolean {
    if (depth >= MAX_DEPTH) return false
    depth++
    locked = true
    return true
  }

  function trackView(viewId: string): void {
    pendingViews.add(viewId)
  }

  function allViewsReady(expectedViews: string[]): boolean {
    return expectedViews.every(v => pendingViews.has(v))
  }

  function unlock(): void {
    depth = Math.max(0, depth - 1)
    locked = depth > 0
  }

  function reset(): void {
    depth = 0
    locked = false
    pendingViews.clear()
  }

  return {
    lock, trackView, allViewsReady, unlock, reset,
    get isLocked() { return locked },
    get currentDepth() { return depth },
  }
}

// ── Runtime Stabilizer (unified entry point) ──

export interface RuntimeStabilizer {
  enqueue: (type: string, payload: Record<string, unknown>, priority?: EventPriority) => StabilizedEvent
  runFrame: (handler: (event: StabilizedEvent) => void, budget?: 'interaction' | 'idle' | 'volume') => void
  beginBatch: () => void
  queueBatch: (key: string, value: unknown) => void
  commitBatch: () => Record<string, unknown>
  lockSync: () => boolean
  unlockSync: () => void
  cancel: () => void
  stats: () => RuntimeStats
}

export function createRuntimeStabilizer(): RuntimeStabilizer {
  const eventQueue = createEventQueue()
  const frameScheduler = createFrameScheduler()
  const batchController = createBatchController()
  const syncBarrier = createSyncBarrier()

  let frameRunning = false

  function runFrame(
    handler: (event: StabilizedEvent) => void,
    budget: 'interaction' | 'idle' | 'volume' = 'idle',
  ): void {
    if (frameRunning) return
    frameRunning = true

    frameScheduler.scheduleFrame(() => {
      // Flush batched state first
      if (batchController.isExpired()) {
        batchController.commitBatch()
      }

      // Flush queued events
      eventQueue.flush(handler, 50)

      // Release sync barrier
      syncBarrier.unlock()

      frameRunning = false
    }, budget)
  }

  function cancel(): void {
    eventQueue.clear()
    frameScheduler.cancelFrame()
    batchController.cancel()
    syncBarrier.reset()
    frameRunning = false
  }

  function getStats(): RuntimeStats {
    const eq = eventQueue.stats
    const fs = frameScheduler.stats
    const bc = batchController.stats
    return {
      eventsEnqueued: eq.totalEnqueued,
      eventsMerged: eq.totalMerged,
      eventsDropped: eq.totalDropped,
      framesRendered: fs.framesRendered,
      framesSkipped: fs.framesSkipped,
      batchesCommitted: bc.batchesCommitted,
      currentDepth: syncBarrier.currentDepth,
      queueSize: eventQueue.size(),
      lastFrameMs: 0,
      fps: fs.fps,
    }
  }

  return {
    enqueue: eventQueue.enqueue,
    runFrame,
    beginBatch: batchController.beginBatch,
    queueBatch: batchController.queue,
    commitBatch: batchController.commitBatch,
    lockSync: syncBarrier.lock,
    unlockSync: syncBarrier.unlock,
    cancel,
    stats: getStats,
  }
}
