import { sessionEvents } from '../domain/session-events.js'

export const SKIP_SESSION_LOG_REPAIR = Symbol('skip session log repair')

// An Agent owns the persistence writer before it appears in the live stores.
// Share that pending acquisition, and retain its handle until every borrower ends.
const leases = new WeakMap()
const stoppingCounts = new WeakMap()
const failedDisposals = new WeakMap()

const turnAdmissionFences = new WeakMap()

function normalizeSessionId(id) {
  return typeof id === 'string' ? id : (id == null ? '' : String(id))
}

function normalizeSessionIds(sessionIds) {
  const raw = Array.isArray(sessionIds) ? sessionIds : (sessionIds ? [sessionIds] : [])
  return [...new Set(raw.map(normalizeSessionId).filter(Boolean))]
}

function getMap(store, agents, create = false) {
  if (!agents) return undefined
  let map = store.get(agents)
  if (!map && create) {
    map = new Map()
    store.set(agents, map)
  }
  return map
}

function stopAbortError() {
  const error = new Error('会话正在停止，无法借用句柄')
  error.name = 'AbortError'
  return error
}

function subagentParentFromHeader(header) {
  if (header?.origin !== 'subagent') return ''
  return typeof header.parentSession === 'string' ? header.parentSession.trim() : ''
}

function liveHeaderFor(host, id, entries, failed, explicitHeader) {
  return explicitHeader
    || entries?.get(id)?.handle?.agent?.session?.header
    || failed?.get(id)?.handle?.agent?.session?.header
    || host?.sessions?.get?.(id)?.header
    || host?.agents?.get?.(id)?.session?.header
    || null
}

function checkLineageSync(host, targetSet, sessionId, { header, parentSessionId } = {}) {
  const id = normalizeSessionId(sessionId)
  if (!id || !targetSet || targetSet.size === 0) return { matched: false, unknown: [] }
  if (targetSet.has(id)) return { matched: true, unknown: [] }
  const agents = host?.agents
  const entries = getMap(leases, agents)
  const failed = getMap(failedDisposals, agents)
  const visited = new Set([id])
  const queue = [{ id, header, hintParent: parentSessionId }]
  const unknown = []
  while (queue.length) {
    const current = queue.shift()
    const parents = []
    const hint = normalizeSessionId(current.hintParent).trim()
    if (hint) parents.push(hint)
    const entryParent = normalizeSessionId(entries?.get(current.id)?.parentSessionId).trim()
    if (entryParent) parents.push(entryParent)
    const failedParent = normalizeSessionId(failed?.get(current.id)?.parentSessionId).trim()
    if (failedParent) parents.push(failedParent)
    const resolvedHeader = liveHeaderFor(host, current.id, entries, failed, current.header)
    const headerParent = subagentParentFromHeader(resolvedHeader)
    if (headerParent) parents.push(headerParent)
    if (!resolvedHeader || resolvedHeader.origin === undefined) {
      unknown.push(current.id)
    }
    for (const parent of parents) {
      if (targetSet.has(parent)) return { matched: true, unknown: [] }
      if (visited.has(parent)) continue
      visited.add(parent)
      queue.push({ id: parent })
    }
  }
  return { matched: false, unknown }
}

async function matchesLineageAsync(host, targetSet, sessionId, options = {}) {
  const sync = checkLineageSync(host, targetSet, sessionId, options)
  if (sync.matched) return true
  if (!sync.unknown.length || typeof host?.persistence?.stat !== 'function') return false
  const visited = new Set()
  const queue = [...sync.unknown]
  const seen = new Set(queue)
  while (queue.length) {
    const currentId = queue.shift()
    if (visited.has(currentId)) continue
    visited.add(currentId)
    let snapshot
    try { snapshot = await host.persistence.stat(currentId) }
    catch { continue }
    const parent = subagentParentFromHeader(snapshot?.header)
    if (!parent) continue
    if (targetSet.has(parent)) return true
    const nextSync = checkLineageSync(host, targetSet, parent)
    if (nextSync.matched) return true
    for (const nextId of nextSync.unknown) {
      if (!visited.has(nextId) && !seen.has(nextId)) {
        seen.add(nextId)
        queue.push(nextId)
      }
    }
  }
  return false
}

function disposeEntry(host, entry, { cancel = false, retainOnFailure = false } = {}) {
  const agents = host?.agents
  const entries = getMap(leases, agents)
  if (cancel && entry.handle && !entry.cancelRequested) {
    entry.cancelRequested = true
    if (typeof entry.handle.agent?.cancel === 'function') {
      try { entry.handle.agent.cancel({ kind: 'user' }) } catch {}
    }
  }
  if (entry.disposed) return Promise.resolve()
  if (entry.disposePromise) return entry.disposePromise
  const handle = entry.handle
  const disposal = Promise.resolve().then(() => handle.dispose()).then(
    () => {
      entry.disposed = true
      const failed = getMap(failedDisposals, agents)
      if (failed?.get(entry.sessionId)?.handle === handle) failed.delete(entry.sessionId)
    },
    error => {
      if (retainOnFailure || entry.stopping) {
        const failed = getMap(failedDisposals, agents, true)
        failed.set(entry.sessionId, {
          sessionId: entry.sessionId,
          parentSessionId: entry.parentSessionId,
          handle,
          closing: null,
          disposePromise: null,
        })
      }
      throw error
    }
  ).finally(() => {
    if (entries?.get(entry.sessionId) === entry) entries.delete(entry.sessionId)
  })
  entry.disposePromise = disposal
  // Waiters can try to acquire once teardown settles. Its error belongs to the disposer or stop.
  entry.closing = disposal.catch(() => {})
  return disposal
}

function retryFailedDisposal(host, record) {
  const failed = getMap(failedDisposals, host?.agents)
  if (record.disposePromise) return record.disposePromise
  const disposal = Promise.resolve().then(async () => {
    try {
      await record.handle.dispose()
    } catch (error) {
      // Native disposal can cache a rejection after detaching the Agent and closing
      // its writer. Require an actual exclusive open before forgetting that failure.
      if (host.sessions.get(record.sessionId) || host.agents.get(record.sessionId)
        || typeof host.persistence?.open !== 'function') throw error
      try {
        const writer = await host.persistence.open(record.sessionId, 'write')
        await writer.close()
      } catch {
        throw error
      }
    }
    if (failed?.get(record.sessionId) === record) failed.delete(record.sessionId)
  }).finally(() => {
    record.closing = null
    record.disposePromise = null
  })
  record.disposePromise = disposal
  record.closing = disposal.catch(() => {})
  return disposal
}

/** Hold native turn and input admission while an idle Session is being rebound. */
export function holdHostSessionTurns(session, sessionId) {
  // Use the native method's owner so a resumed instance of this same Session
  // also observes the fence. Other games keep using the original method.
  let owner = session
  while (owner && !Object.hasOwn(owner, 'append')) owner = Object.getPrototypeOf(owner)
  let fence = owner && turnAdmissionFences.get(owner)
  if (!fence) {
    const descriptor = owner && Object.getOwnPropertyDescriptor(owner, 'append')
    if (typeof descriptor?.value !== 'function') throw new Error('当前 DSH 会话无法锁定前台轮号')
    const ids = new Set()
    const append = function (type, data, ...args) {
      // The native inbox insert is durable and precedes the driver's turn/start.
      // Reject it as well so a prompt cannot be acknowledged on the retiring log.
      if (ids.has(this.id) && (type === 'turn/start' || (type === 'agent/inbox/spliced' && data?.inserted?.length))) {
        throw new Error('前台会话正在换轨，请刷新后重试')
      }
      return descriptor.value.call(this, type, data, ...args)
    }
    Object.defineProperty(owner, 'append', { ...descriptor, value: append })
    fence = { ids, append, descriptor }
    turnAdmissionFences.set(owner, fence)
  }
  if (fence.ids.has(sessionId)) throw new Error('前台会话正在换轨，请稍候')
  fence.ids.add(sessionId)
  return () => {
    fence.ids.delete(sessionId)
    if (fence.ids.size) return
    if (owner.append === fence.append) Object.defineProperty(owner, 'append', fence.descriptor)
    turnAdmissionFences.delete(owner)
  }
}

/** Hold a ref-counted active stop barrier for the given sessions and their subagent descendants. */
export function holdHostSessionStop(host, sessionIds) {
  const agents = host?.agents
  const ids = normalizeSessionIds(sessionIds)
  if (!agents || !ids.length) return () => {}
  const stopping = getMap(stoppingCounts, agents, true)
  for (const id of ids) stopping.set(id, (stopping.get(id) || 0) + 1)
  let released = false
  return () => {
    if (released) return
    released = true
    for (const id of ids) {
      const next = (stopping.get(id) || 0) - 1
      if (next > 0) stopping.set(id, next)
      else stopping.delete(id)
    }
  }
}

export async function readHostSessionEvents({ sessions, agents, persistence }, sessionId) {
  const live = sessions.get(sessionId) || agents.get(sessionId)?.session
  if (live) return sessionEvents(live)
  const reader = await persistence.open(sessionId, 'read', { [SKIP_SESSION_LOG_REPAIR]: true })
  try { return (await reader.read(0)).events }
  finally { await reader.close() }
}

export async function acquireHostSession(host, sessionId, { requireAgent = false, parentSessionId = '' } = {}) {
  const { sessions, agents } = host
  const normalizedParent = normalizeSessionId(parentSessionId).trim()
  let entries = getMap(leases, agents, true)
  let entry
  while (true) {
    const stopping = getMap(stoppingCounts, agents)
    let liveAgent = agents.get(sessionId)
    let liveSession = requireAgent ? liveAgent?.session : sessions.get(sessionId) || liveAgent?.session
    if (stopping?.size) {
      const sync = checkLineageSync(host, stopping, sessionId, {
        header: liveSession?.header,
        parentSessionId: normalizedParent,
      })
      if (sync.matched) throw stopAbortError()
      if (sync.unknown.length && typeof host?.persistence?.stat === 'function') {
        if (await matchesLineageAsync(host, stopping, sessionId, {
          header: liveSession?.header,
          parentSessionId: normalizedParent,
        })) throw stopAbortError()
        // Re-read state after awaiting stat in case a stop or live session changed meanwhile.
        const freshStopping = getMap(stoppingCounts, agents)
        liveAgent = agents.get(sessionId)
        liveSession = requireAgent ? liveAgent?.session : sessions.get(sessionId) || liveAgent?.session
        if (freshStopping?.size && checkLineageSync(host, freshStopping, sessionId, {
          header: liveSession?.header,
          parentSessionId: normalizedParent,
        }).matched) throw stopAbortError()
      }
    }
    entry = entries.get(sessionId)
    // A failed close can leave the old Agent published. Its lease belongs to
    // the stop until recovery releases the native writer.
    if (entry?.stopping || getMap(failedDisposals, agents)?.has(sessionId)) throw stopAbortError()
    if (entry?.closing) {
      await entry.closing
      continue
    }
    if (!entry) {
      if (liveSession) {
        return { agent: liveAgent?.session === liveSession ? liveAgent : { session: liveSession }, async dispose() {} }
      }
      entry = {
        sessionId,
        parentSessionId: normalizedParent,
        references: 0,
        ready: null,
        handle: null,
        closing: null,
        disposePromise: null,
        stopping: false,
        disposed: false,
        cancelRequested: false,
        stopCleanup: null,
      }
      entries.set(sessionId, entry)
      entry.ready = Promise.resolve().then(() => host.resume ? host.resume(sessionId) : agents.resume({ resumeSessionId: sessionId }))
    } else if (normalizedParent && !entry.parentSessionId) {
      entry.parentSessionId = normalizedParent
    }
    entry.references++
    break
  }
  let handle
  try { handle = await entry.ready }
  catch (error) {
    entry.references--
    if (entries.get(sessionId) === entry) entries.delete(sessionId)
    throw error
  }
  entry.handle = handle
  const headerParent = subagentParentFromHeader(handle?.agent?.session?.header)
  if (headerParent && !entry.parentSessionId) entry.parentSessionId = headerParent

  let matchedStop = entry.stopping
  const stopping = getMap(stoppingCounts, agents)
  if (!matchedStop && stopping?.size) {
    const sync = checkLineageSync(host, stopping, sessionId, {
      header: handle?.agent?.session?.header,
      parentSessionId: entry.parentSessionId,
    })
    if (sync.matched) {
      matchedStop = true
    } else if (sync.unknown.length && typeof host?.persistence?.stat === 'function') {
      matchedStop = await matchesLineageAsync(host, stopping, sessionId, {
        header: handle?.agent?.session?.header,
        parentSessionId: entry.parentSessionId,
      }) || entry.stopping
    }
  }
  if (matchedStop) {
    entry.stopping = true
    entry.references--
    const disposal = disposeEntry(host, entry, { cancel: true, retainOnFailure: true })
    await (entry.closing || disposal.catch(() => {}))
    throw stopAbortError()
  }

  let released = false
  return { agent: handle.agent, async dispose() {
    if (released) return
    released = true
    entry.references--
    if (entry.disposed) return
    if (entry.closing) {
      if (entry.stopping) await entry.closing
      else await entry.disposePromise
      return
    }
    if (entry.references > 0 && !entry.stopping) return
    await disposeEntry(host, entry, { cancel: entry.stopping, retainOnFailure: entry.stopping })
  } }
}

async function drainOnce(host, targetSet, pendingOnly) {
  const agents = host?.agents
  const entries = getMap(leases, agents)
  const failed = getMap(failedDisposals, agents)
  const waits = []

  function startStoppingEntry(entry) {
    if (entries.get(entry.sessionId) !== entry) return
    entry.stopping = true
    if (entry.handle) {
      waits.push(disposeEntry(host, entry, { cancel: true, retainOnFailure: true }))
    } else if (entry.ready) {
      if (!entry.stopCleanup) {
        entry.stopCleanup = entry.ready.then(
          handle => {
            entry.handle = handle
            const headerParent = subagentParentFromHeader(handle?.agent?.session?.header)
            if (headerParent && !entry.parentSessionId) entry.parentSessionId = headerParent
            return disposeEntry(host, entry, { cancel: true, retainOnFailure: true })
          },
          () => {
            if (entries.get(entry.sessionId) === entry) entries.delete(entry.sessionId)
          }
        )
        entry.stopCleanup.catch(() => {})
      }
      waits.push(entry.stopCleanup)
    }
  }

  const entryList = entries ? [...entries.values()] : []
  const failedList = failed ? [...failed.values()] : []
  const unknownEntries = []
  for (const entry of entryList) {
    if (entries.get(entry.sessionId) !== entry || (pendingOnly && !entry.stopping)) continue
    const sync = checkLineageSync(host, targetSet, entry.sessionId, {
      header: entry.handle?.agent?.session?.header,
      parentSessionId: entry.parentSessionId,
    })
    if (sync.matched) startStoppingEntry(entry)
    else if (sync.unknown.length && typeof host?.persistence?.stat === 'function') unknownEntries.push(entry)
  }

  const unknownFailed = []
  for (const record of failedList) {
    if (failed.get(record.sessionId) !== record) continue
    const sync = checkLineageSync(host, targetSet, record.sessionId, {
      header: record.handle?.agent?.session?.header,
      parentSessionId: record.parentSessionId,
    })
    if (sync.matched) waits.push(retryFailedDisposal(host, record))
    else if (sync.unknown.length && typeof host?.persistence?.stat === 'function') unknownFailed.push(record)
  }

  if (unknownEntries.length || unknownFailed.length) {
    const [entryMatches, failedMatches] = await Promise.all([
      Promise.all(unknownEntries.map(entry => matchesLineageAsync(host, targetSet, entry.sessionId, {
        header: entry.handle?.agent?.session?.header,
        parentSessionId: entry.parentSessionId,
      }))),
      Promise.all(unknownFailed.map(record => matchesLineageAsync(host, targetSet, record.sessionId, {
        header: record.handle?.agent?.session?.header,
        parentSessionId: record.parentSessionId,
      }))),
    ])
    for (let i = 0; i < unknownEntries.length; i++) {
      if (entryMatches[i]) startStoppingEntry(unknownEntries[i])
    }
    for (let i = 0; i < unknownFailed.length; i++) {
      const record = unknownFailed[i]
      if (failedMatches[i] && failed.get(record.sessionId) === record) {
        waits.push(retryFailedDisposal(host, record))
      }
    }
  }

  const settled = await Promise.allSettled(waits)
  return settled.filter(item => item.status === 'rejected').map(item => item.reason)
}

export async function releaseHostSessions(host, sessionIds, { holdUntil, timeoutMs = 3000, pendingOnly = false } = {}) {
  const agents = host?.agents
  const ids = normalizeSessionIds(sessionIds)
  if (!agents || !ids.length) return
  if (pendingOnly && !getMap(failedDisposals, agents)?.size
    && ![...(getMap(leases, agents)?.values() || [])].some(entry => entry.stopping)) return
  const targetSet = new Set(ids)
  const releaseStop = holdHostSessionStop(host, ids)
  const hasTimeout = timeoutMs > 0 && Number.isFinite(timeoutMs)
  let timer
  let timedOut = false
  let timeoutPromise
  if (hasTimeout) {
    timeoutPromise = new Promise((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true
        const error = new Error(`释放已停止会话的宿主句柄超时（${ids.join(', ')}）`)
        error.code = 'ETIMEDOUT'
        reject(error)
      }, timeoutMs)
      timer.unref?.()
    })
  }
  const work = (async () => {
    await Promise.all([
      drainOnce(host, targetSet, pendingOnly),
      holdUntil ? Promise.resolve(holdUntil).catch(() => {}) : Promise.resolve(),
    ])
    if (timedOut) return
    const failures = await drainOnce(host, targetSet, pendingOnly)
    if (failures.length === 1) throw failures[0]
    if (failures.length > 1) throw new AggregateError(failures, '释放已停止会话的宿主句柄失败')
  })()
  // Detached disposal/resume cleanup keeps running even if timeoutMs rejects the caller.
  work.catch(() => {})
  try {
    await (timeoutPromise ? Promise.race([work, timeoutPromise]) : work)
  } finally {
    if (timer) clearTimeout(timer)
    releaseStop()
  }
}

async function withLease(host, sessionId, options, work, onDisposeError) {
  const handle = await acquireHostSession(host, sessionId, options)
  try { return await work(handle.agent) }
  finally {
    try { await handle.dispose() }
    catch (error) {
      if (!onDisposeError) throw error
      onDisposeError(error)
    }
  }
}

export function withHostSession(host, sessionId, work) {
  return withLease(host, sessionId, undefined, agent => work(agent.session))
}

export function withHostAgent(host, sessionId, work, { onDisposeError } = {}) {
  return withLease(host, sessionId, { requireAgent: true }, work, onDisposeError)
}
