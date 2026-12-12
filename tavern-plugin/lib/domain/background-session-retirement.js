import { TIMELINE_MEMBERS, participantOf } from './background-members.js'
const path = 'background-session-retirement.json'

/** Native Session logs remain readable; only retired Tavern workers lose discovery/reuse. */
export function createBackgroundSessionRetirement(store, { readState, isRunning, retainPerParent = 2, purgeSessions = null } = {}) {
  async function records() { return (await store.readJson(path)) || {} }
  // Recorded retirements, kept in memory for synchronous readers (the catalog view).
  const known = new Set()
  const keepCount = Number.isSafeInteger(retainPerParent) && retainPerParent >= 0 ? retainPerParent : 2
  async function prune(parentId = '') {
    if (typeof purgeSessions !== 'function') return { removed: [], deferred: [], missing: [] }
    const all = await records()
    const byParent = new Map()
    for (const [id, entry] of Object.entries(all)) {
      if (!entry || typeof entry !== 'object' || entry.purgedAt) continue
      const owner = String(entry.parentId || '')
      if (!owner || (parentId && owner !== parentId)) continue
      if (isRunning?.(id) === true) continue
      let list = byParent.get(owner)
      if (!list) { list = []; byParent.set(owner, list) }
      list.push({ id, retiredAt: Number(entry.retiredAt) || 0 })
    }
    const excess = []
    for (const list of byParent.values()) {
      if (list.length <= keepCount) continue
      list.sort((a, b) => b.retiredAt - a.retiredAt)
      for (let i = keepCount; i < list.length; i++) excess.push(list[i].id)
    }
    if (!excess.length) return { removed: [], deferred: [], missing: [] }
    const result = await purgeSessions(excess)
    const handled = new Set([...(result?.removed || []), ...(result?.deferred || []), ...(result?.missing || [])])
    if (handled.size) {
      const now = Date.now()
      await store.updateJson(path, old => {
        if (!old || typeof old !== 'object') return undefined
        let changed = false
        const next = { ...old }
        for (const id of handled) {
          if (next[id] && !next[id].purgedAt) {
            next[id] = { ...next[id], purgedAt: now }
            changed = true
          }
        }
        return changed ? next : undefined
      })
    }
    return result || { removed: [], deferred: [], missing: [] }
  }
  return {
    async load() { for (const id of Object.keys(await records())) known.add(id) },
    ids() { return known },
    async isRetired(id) { return Object.hasOwn(await records(), id) },
    async retire(id, parentId) {
      if (!id || !parentId) throw new Error('后台会话退休缺少会话编号')
      await store.updateJson(path, old => ({ ...old, [id]: { parentId, retiredAt: Date.now() } }))
      known.add(id)
    },
    prune,
    async filter(rows, parentId) {
      const retired = await records()
      // Older releases did not record retirement. Fold only explicitly terminal,
      // superseded identities from Tavern's authority; never infer from the label alone.
      if (readState) {
        const parents = new Set(rows.filter(row => row.kind === 'child').map(row => row.parentId || parentId).filter(Boolean))
        for (const owner of parents) {
          const chat = await readState(owner)
          const participants = chat?.timeline?.participants
          // Each member's current Session; an operation is judged against its own member's
          // (书记's when its role has no timeline member).
          const current = role => participants?.[TIMELINE_MEMBERS.includes(participantOf(role)) ? participantOf(role) : 'background']?.sessionId
          if (!TIMELINE_MEMBERS.some(id => participants?.[id]?.sessionId)) continue
          const operations = Object.values(chat.timeline.operations || {})
          const running = new Set(operations.filter(op => op.status === 'running').map(op => op.startedSessionId))
          for (const op of operations) {
            if (op.kind === 'agent' && ['failed', 'interrupted'].includes(op.status) && current(op.role)
              && op.startedSessionId && op.startedSessionId !== current(op.role) && !running.has(op.startedSessionId)) {
              Object.defineProperty(retired, op.startedSessionId, { value: {parentId: owner}, enumerable: true, configurable: true })
            }
          }
        }
      }
      return rows.filter(row => {
        const record = retired[row.id]
        // Never hide unrelated children, still-running consumers or a subtree.
        return row.kind !== 'child' || !record || record.parentId !== (row.parentId || parentId)
          || row.activity === 'running' || isRunning?.(row.id) === true || row.hasChildren === true
      })
    }
  }
}

/** Adapt the pinned DSH discovery boundary; do not rewrite native descriptors or logs. */
export function installRetiredBackgroundFilter(subagents, retirement, sessionQuery) {
  const restore = []
  const subagentsTarget = subagents?.[Symbol.for('cordis.original')] || subagents
  const queryTarget = sessionQuery?.[Symbol.for('cordis.original')] || sessionQuery
  for (const method of ['listChildren', 'listDescendants']) {
    const original = subagentsTarget?.[method]
    if (typeof original !== 'function') continue
    const hadOwn = Object.hasOwn(subagentsTarget, method)
    const wrapped = async function (parentId, signal) {
      const rows = await original.call(this, parentId, signal)
      // DSH 0.2 catalog rows ({ id, createdAt, mode, label }) carry no kind: every row listed here is a child.
      const visible = new Set((await retirement.filter(rows.map(row => row.kind ? row : { ...row, kind: 'child' }), parentId)).map(row => row.id))
      signal?.throwIfAborted()
      return rows.filter(row => visible.has(row.id))
    }
    subagentsTarget[method] = wrapped
    restore.push(() => {
      if (subagentsTarget[method] !== wrapped) return
      if (hadOwn) subagentsTarget[method] = original
      else delete subagentsTarget[method]
    })
  }
  // The native header counts global Session summaries independently of the
  // child catalog. Apply the same visibility rule at its public read boundary.
  const original = queryTarget?.listSessions
  if (typeof original === 'function') {
    const hadOwn = Object.hasOwn(queryTarget, 'listSessions')
    const wrapped = async function (signal) {
      const records = await original.call(this, signal)
      const parents = new Set(records.map(row => row.header.parentSession).filter(Boolean))
      const rows = records.map(record => ({
        id: record.header.id,
        kind: record.header.origin === 'subagent' ? 'child' : 'session',
        parentId: record.header.parentSession,
        hasChildren: parents.has(record.header.id),
      }))
      const visible = new Set((await retirement.filter(rows)).map(row => row.id))
      signal?.throwIfAborted()
      return records.filter(record => visible.has(record.header.id))
    }
    queryTarget.listSessions = wrapped
    restore.push(() => {
      if (queryTarget.listSessions !== wrapped) return
      if (hadOwn) queryTarget.listSessions = original
      else delete queryTarget.listSessions
    })
  }
  return () => { for (const undo of restore) undo() }
}

/**
 * DSH 0.2 shows a game's subagents (header count and popup) from the `subagentCatalog`
 * session projection, folded from append-only `subagent/catalog` facts in the game's
 * own log: a retired background worker stays listed forever. Filter that projection's
 * wire view, the one place every snapshot, push and cached checkpoint read passes
 * through. The log and the folded state stay untouched; running workers are never hidden.
 */
export function installRetiredCatalogView(projections, retirement, { isRunning } = {}) {
  const KEY = 'subagentCatalog'
  const hide = view => function (state) {
    const rows = view(state)
    const retired = retirement.ids()
    if (!Array.isArray(rows) || retired.size === 0) return rows
    return rows.filter(row => !retired.has(row?.id) || isRunning?.(row.id) === true)
  }
  const restore = []
  const target = projections?.[Symbol.for('cordis.original')] || projections
  // DSH <0.3.0 stores projection entries in `registrations`; DSH 0.3.0+ moved them to `viewCells`.
  const registration = target?.registrations?.get?.(KEY) ?? target?.viewCells?.get?.(KEY)
  const wire = registration?.def?.wire
  if (wire && typeof wire.view === 'function') {
    const original = wire.view
    wire.view = hide(original)
    restore.push(() => { wire.view = original })
  }
  // Registered after Tavern (load order is the host's): wrap the definition on its way in.
  const register = target?.register
  if (typeof register === 'function') {
    const hadOwn = Object.hasOwn(target, 'register')
    const wrapped = function (definition) {
      if (definition?.key === KEY && typeof definition.wire?.view === 'function') {
        definition = { ...definition, wire: { ...definition.wire, view: hide(definition.wire.view) } }
      }
      return register.call(this, definition)
    }
    target.register = wrapped
    restore.push(() => {
      if (target.register !== wrapped) return
      if (hadOwn) target.register = register
      else delete target.register
    })
  }
  return () => { for (const undo of restore) undo() }
}
