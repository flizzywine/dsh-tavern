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

function estimateMemoryBytes(value, seen = new Set()) {
  if (typeof value === 'string') return 24 + value.length * 2
  if (value === null || typeof value !== 'object') return 8
  if (seen.has(value)) return 8
  seen.add(value)
  if (Array.isArray(value)) {
    let total = 64 + value.length * 8
    for (let i = 0; i < value.length; i++) total += estimateMemoryBytes(value[i], seen)
    return total
  }
  let total = 64
  for (const key in value) {
    if (!Object.hasOwn(value, key)) continue
    total += 24 + key.length * 2 + estimateMemoryBytes(value[key], seen)
  }
  return total
}

export function measureMemory(value) {
  try { return estimateMemoryBytes(value) } catch { return Number.POSITIVE_INFINITY }
}

export function createBoundedMap(maxEntries, maxBytes, { allowPinned = false, measure = measureMemory } = {}) {
  const entries = new Map()
  let bytes = 0
  function remove(key) {
    const existing = entries.get(key)
    if (!existing) return
    bytes -= existing.bytes || 0
    entries.delete(key)
  }
  function touch(key) {
    const existing = entries.get(key)
    if (!existing) return undefined
    entries.delete(key)
    entries.set(key, existing)
    return existing
  }
  function put(key, entry, size = measure(entry)) {
    remove(key)
    if (!(maxEntries > 0) || !(maxBytes > 0) || !Number.isFinite(size)) return false
    if (size > maxBytes) {
      if (!allowPinned) return false
      for (const existingKey of [...entries.keys()]) remove(existingKey)
      entries.set(key, { ...entry, bytes: size })
      bytes += size
      return true
    }
    while (entries.size && (entries.size >= maxEntries || bytes + size > maxBytes)) {
      remove(entries.keys().next().value)
    }
    entries.set(key, { ...entry, bytes: size })
    bytes += size
    return true
  }
  function pruneWhere(predicate) {
    for (const [key, entry] of [...entries]) {
      if (predicate(entry, key)) remove(key)
    }
  }
  function clear() {
    entries.clear()
    bytes = 0
  }
  return {
    get: key => entries.get(key),
    touch,
    put,
    delete: remove,
    pruneWhere,
    clear,
    get size() { return entries.size },
    get bytes() { return bytes }
  }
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
