// Central cooperative memory trimmer for bounded Tavern caches.
// Caches register lightweight trim callbacks (evicting cold entries or clearing
// transient buffers) so post-boot recovery and idle periods can release RAM
// back to V8 and the OS without affecting correctness.

const trimmers = new Map()
let nextTrimmerId = 1

export function registerMemoryTrimmer(name, trim) {
  if (typeof trim !== 'function') return () => {}
  const id = nextTrimmerId++
  trimmers.set(id, { name: String(name || 'anonymous'), trim })
  return () => { trimmers.delete(id) }
}

// Weak registration for factories without an explicit dispose(): `trim` must
// read mutable state solely from its `owner` argument so the registry itself
// never prevents short-lived instances (such as in tests) from being collected.
export function registerWeakMemoryTrimmer(owner, trim) {
  if (!owner || (typeof owner !== 'object' && typeof owner !== 'function') || typeof trim !== 'function') return () => {}
  const id = nextTrimmerId++
  trimmers.set(id, { ref: new WeakRef(owner), trim })
  return () => { trimmers.delete(id) }
}

export function trimIdleCaches({ runGc = false, reason = 'idle' } = {}) {
  let trimmed = 0
  for (const [id, entry] of trimmers) {
    try {
      if (entry.ref) {
        const owner = entry.ref.deref()
        if (owner === undefined) {
          trimmers.delete(id)
          continue
        }
        entry.trim(owner, { reason })
      } else {
        entry.trim({ reason })
      }
      trimmed++
    } catch { /* Trimming a cache must never break runtime operations. */ }
  }
  if (runGc && typeof globalThis.gc === 'function') {
    try { globalThis.gc() } catch {}
  }
  return trimmed
}

export function createIdleMemoryMonitor({ idleMs = 45_000, minIntervalMs = 30_000, runGc = true } = {}) {
  let timer = null
  let disposed = false
  let lastTrimAt = 0

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  function runTrim(reason, forceGc) {
    if (disposed) return 0
    clearTimer()
    const now = Date.now()
    if (reason === 'idle' && now - lastTrimAt < minIntervalMs) return 0
    lastTrimAt = now
    return trimIdleCaches({ runGc: forceGc ?? runGc, reason })
  }

  function touch() {
    if (disposed || idleMs <= 0) return
    clearTimer()
    timer = setTimeout(() => {
      timer = null
      runTrim('idle', runGc)
    }, idleMs)
    timer.unref?.()
  }

  return {
    touch,
    trimNow(reason = 'manual', forceGc = runGc) {
      return runTrim(reason, forceGc)
    },
    dispose() {
      disposed = true
      clearTimer()
    },
  }
}
