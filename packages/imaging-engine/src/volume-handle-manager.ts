// ── Volume Handle Manager ──
// Reference-counted native volume handle lifecycle.
// Prevents premature release and handles React StrictMode remount safely.
//
// Usage:
//   acquire(handleId, consumer) → boolean (false if already registered)
//   release(handleId, consumer)  → silent no-op if not registered
//   When refCount reaches 0 → 300s grace period → releaseVolume(handleId)

export interface VolumeHandleManager {
  acquire(handleId: string, consumer: string): boolean
  release(handleId: string, consumer: string): void
  getRefCount(handleId: string): number
}

export function createVolumeHandleManager(releaseVolumeFn: (handleId: string) => Promise<void>): VolumeHandleManager {
  const refs = new Map<string, Set<string>>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()

  return {
    acquire(handleId: string, consumer: string): boolean {
      if (refs.get(handleId)?.has(consumer)) return false // already registered
      if (!refs.has(handleId)) refs.set(handleId, new Set())
      refs.get(handleId)!.add(consumer)
      // Cancel pending release timer for this handleId
      const timer = timers.get(handleId)
      if (timer) { clearTimeout(timer); timers.delete(handleId) }
      return true
    },

    release(handleId: string, consumer: string) {
      const consumers = refs.get(handleId)
      if (!consumers?.has(consumer)) return // silent no-op
      consumers.delete(consumer)
      if (consumers.size === 0) {
        refs.delete(handleId)
        // 300s grace period before real release
        const timer = setTimeout(async () => {
          timers.delete(handleId)
          try { await releaseVolumeFn(handleId) } catch {}
        }, 300_000)
        timers.set(handleId, timer)
      }
    },

    getRefCount(handleId: string): number {
      return refs.get(handleId)?.size ?? 0
    },
  }
}
