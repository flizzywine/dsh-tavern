function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function signalId(kind, version) {
  return kind + ':' + version
}

function emit(listener, signal) {
  try { listener(signal) } catch {}
}

/**
 * Fan out typed, non-authoritative wake signals for one Tavern session.
 * tavern-state may carry the matching read-only projection so consumers can
 * render without opening a second connection; version-only signals still work.
 */
export function createSessionSignalTransport({ isDeleted = () => false } = {}) {
  const records = new Map()
  const followers = new Set()

  function recordFor(sessionId) {
    const id = str(sessionId)
    if (!records.has(id)) records.set(id, { latest: new Map(), listeners: new Set() })
    return records.get(id)
  }

  function publish(sessionId, input = {}) {
    const id = str(sessionId)
    const kind = str(input.kind).trim()
    const version = str(input.version).trim()
    if (id === '' || kind === '' || version === '' || isDeleted(id)) return false
    const record = recordFor(id)
    const current = record.latest.get(kind)
    if (current && current.version === version) return false
    const base = { id: signalId(kind, version), sessionId: id, kind, version }
    const snapshot = (kind === 'tavern-state' || kind === 'narrative-damper') && input.snapshot && typeof input.snapshot === 'object' ? input.snapshot : undefined
    const signal = Object.freeze(snapshot === undefined ? base : Object.assign(base, { snapshot }))
    record.latest.set(kind, signal)
    for (const subscription of record.listeners) {
      if (subscription.kinds.size === 0 || subscription.kinds.has(kind)) emit(subscription.listener, signal)
    }
    for (const listener of followers) emit(listener, signal)
    return true
  }

  function subscribe(sessionId, kinds, listener) {
    const id = str(sessionId)
    if (isDeleted(id)) return () => {}
    const record = recordFor(id)
    const accepted = new Set((Array.isArray(kinds) ? kinds : [kinds]).map(str).filter(Boolean))
    const subscription = { kinds: accepted, listener }
    record.listeners.add(subscription)
    for (const signal of record.latest.values()) {
      if (accepted.size === 0 || accepted.has(signal.kind)) emit(listener, signal)
    }
    let stopped = false
    return function () {
      if (stopped) return
      stopped = true
      record.listeners.delete(subscription)
      if (record.listeners.size === 0 && record.latest.size === 0 && records.get(id) === record) records.delete(id)
    }
  }

  function releaseSnapshot(sessionId, kind) {
    const record = records.get(sessionId)
    if (record?.latest.get(kind)?.snapshot === undefined) return
    // The producer reloads on the next watch. Let an unchanged durable
    // revision supply its projection again on the new stream.
    record.latest.delete(kind)
    if (record.listeners.size === 0 && record.latest.size === 0) records.delete(sessionId)
  }

  function forgetSession(sessionId) {
    const record = records.get(sessionId)
    records.delete(sessionId)
    record?.latest.clear()
    record?.listeners.clear()
    for (const listener of followers) listener.forgetSession(sessionId)
  }

  function snapshot(sessionIds = null) {
    const signals = []
    const selected = sessionIds === null ? records.values() : Array.from(sessionIds, id => records.get(id))
    for (const record of selected) {
      if (record) signals.push(...record.latest.values())
    }
    return signals.sort(function (left, right) {
      return left.sessionId.localeCompare(right.sessionId) || left.kind.localeCompare(right.kind)
    })
  }

  async function* follow(signal, sessionIds) {
    const filter = Array.isArray(sessionIds) ? new Set(sessionIds.map(str).filter(Boolean)) : null
    const pending = new Map()
    let wake
    if (signal?.aborted) return
    let stopped = false
    const notify = function (value) {
      if (filter !== null && !filter.has(value.sessionId)) return
      pending.set(value.sessionId + '\0' + value.kind, value)
      if (wake) { const resolve = wake; wake = undefined; resolve() }
    }
    const stop = function () {
      stopped = true
      followers.delete(notify)
      pending.clear()
      if (wake) { const resolve = wake; wake = undefined; resolve() }
    }
    notify.sessionIds=filter
    notify.forgetSession = function (sessionId) {
      for (const [key, value] of pending) {
        if (value.sessionId === sessionId) pending.delete(key)
      }
    }
    followers.add(notify)
    signal?.addEventListener('abort', stop, { once: true })
    try {
      yield Object.freeze({ type: 'snapshot', signals: snapshot(filter) })
      while (!stopped) {
        if (pending.size === 0) await new Promise(function (resolve) { wake = resolve })
        if (stopped) break
        const entry = pending.entries().next().value
        if (!entry) continue
        pending.delete(entry[0])
        yield Object.freeze({ type: 'delta', signal: entry[1] })
      }
    } finally {
      stop()
      signal?.removeEventListener('abort', stop)
    }
  }

  const connected=sessionId=>[...followers].some(listener=>listener.sessionIds===null || listener.sessionIds.has(str(sessionId)))
  return Object.freeze({ publish, subscribe, snapshot, follow, connected, releaseSnapshot, forgetSession })
}
