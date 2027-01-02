import { sessionEvents } from '../domain/session-events.js'

export const SKIP_SESSION_LOG_REPAIR = Symbol('skip session log repair')

// An Agent owns the persistence writer before it appears in the live stores.
// Share that pending acquisition, and retain its handle until every borrower ends.
const leases = new WeakMap()

const turnAdmissionFences = new WeakMap()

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

export async function readHostSessionEvents({ sessions, agents, persistence }, sessionId) {
  const live = sessions.get(sessionId) || agents.get(sessionId)?.session
  if (live) return sessionEvents(live)
  const reader = await persistence.open(sessionId, 'read', { [SKIP_SESSION_LOG_REPAIR]: true })
  try { return (await reader.read(0)).events }
  finally { await reader.close() }
}

export async function acquireHostSession(host, sessionId, { requireAgent = false } = {}) {
  const { sessions, agents } = host
  let entries = leases.get(agents)
  if (!entries) { entries = new Map(); leases.set(agents, entries) }
  let entry = entries.get(sessionId)
  if (entry?.closing) {
    await entry.closing
    return acquireHostSession(host, sessionId, { requireAgent })
  }
  if (!entry) {
    const agent = agents.get(sessionId)
    const session = requireAgent ? agent?.session : sessions.get(sessionId) || agent?.session
    if (session) return { agent: agent?.session === session ? agent : { session }, async dispose() {} }
    let resolveDone
    const done = new Promise(resolve => { resolveDone = resolve })
    entry = { references: 0, done, resolveDone }
    entries.set(sessionId, entry)
    entry.ready = Promise.resolve().then(() => host.resume ? host.resume(sessionId) : agents.resume({ resumeSessionId: sessionId }))
  }
  entry.references++
  let handle
  try { handle = await entry.ready }
  catch (error) {
    if (entries.get(sessionId) === entry) {
      entries.delete(sessionId)
      entry.resolveDone()
    }
    throw error
  }
  let released = false
  return { agent: handle.agent, async dispose() {
    if (released) return
    released = true
    if (--entry.references > 0) return
    const disposal = Promise.resolve().then(() => handle.dispose()).finally(() => {
      if (entries.get(sessionId) === entry) entries.delete(sessionId)
      entry.resolveDone()
    })
    // Waiters can try to acquire once teardown settles. Its error belongs to the disposer.
    entry.closing = disposal.catch(() => {})
    await disposal
  } }
}

export async function waitForHostSessionRelease(host, sessionIds) {
  const agents = host?.agents
  if (!agents) return
  const entries = leases.get(agents)
  if (!entries) return
  const raw = Array.isArray(sessionIds) ? sessionIds : (sessionIds ? [sessionIds] : [])
  const ids = [...new Set(raw.map(id => typeof id === 'string' ? id : (id == null ? '' : String(id))).filter(Boolean))]
  if (!ids.length) return
  while (true) {
    const waits = []
    for (const id of ids) {
      const entry = entries.get(id)
      if (!entry) continue
      waits.push(entry.closing || entry.done || entry.ready?.catch(() => {}))
    }
    if (!waits.length) return
    await Promise.allSettled(waits)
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
