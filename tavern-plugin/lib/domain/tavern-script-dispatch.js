import { randomUUID } from 'node:crypto'
import { redactDiagnostic } from './mvu-diagnostics.js'

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

export const TAVERN_SCRIPT_EXECUTION_TIMEOUT_MS = 60000
// Allow a 10s fallback heartbeat plus a 15s client request deadline.
export const TAVERN_SCRIPT_CLAIM_TIMEOUT_MS = 30000

/**
 * Own the lifecycle of Host work that must execute in the browser Tavern
 * sandbox. Signals only wake an executor; this module remains authoritative.
 */
export function createTavernScriptDispatch(options = {}) {
  const now = typeof options.now === 'function' ? options.now : Date.now
  const executionTimeoutMs = Math.max(100, Number(options.executionTimeoutMs || options.timeoutMs) || TAVERN_SCRIPT_EXECUTION_TIMEOUT_MS)
  const claimTimeoutMs = Math.max(100, Number(options.claimTimeoutMs) || TAVERN_SCRIPT_CLAIM_TIMEOUT_MS)
  const presenceTtlMs = Math.max(executionTimeoutMs, Number(options.presenceTtlMs) || 120000)
  const publishSignal = typeof options.publishSignal === 'function' ? options.publishSignal : function () {}
  const renewableExecution = options.renewableExecution !== false
  const priority = typeof options.priority === 'function' ? options.priority : () => 0
  const onUnavailableDispatch = typeof options.onUnavailableDispatch === 'function' ? options.onUnavailableDispatch : null
  const records = new Map()
  const presence = new Map()
  // Execution receipts contain identities only; durable MVU effects remain in delivery.
  const receipts = new Map()
  function receiptKey(id, event, token, owner) { return JSON.stringify([id, event, token, owner]) }
  function renew(id, record) {
    if (record.executionTimer !== null) clearTimeout(record.executionTimer)
    record.executionTimer = setTimeout(function () {
      if (renewableExecution && records.get(id) === record) presence.delete(id)
      resolveRecord(id, record, { handled: false, ...(renewableExecution ? { unavailable: true, executionLost: true } : { timedOut: true }), phase: 'executing', args: clone(record.event.args) })
    }, executionTimeoutMs)
  }
  function workState(sessionId, eventId, leaseToken, runtimeId, keepAlive = false) {
    const id = str(sessionId)
    if (receipts.has(receiptKey(id, str(eventId), str(leaseToken), str(runtimeId)))) return { phase: 'completed' }
    const record = records.get(id)
    if (!available(id, runtimeId) || !record || record.event.id !== str(eventId)
      || record.leaseToken !== str(leaseToken) || record.offeredTo !== str(runtimeId)) return { phase: 'unknown' }
    if (renewableExecution && keepAlive === true && record.phase === 'executing') {
      presence.get(id).seenAt = now()
      renew(id, record)
    }
    return { phase: record.phase }
  }
  const readyListeners = new Set()
  const settledListeners = new Set()
  let sequence = 0
  let leaseSequence = 0
  const incarnation = randomUUID()

  function publishReady(sessionId) {
    for (const listener of readyListeners) {
      try { listener(sessionId) } catch {}
    }
  }

  function resolveRecord(id, record, result) {
    if (records.get(id) !== record) return false
    records.delete(id)
    record.stopAbort?.()
    if (record.claimTimer !== null) clearTimeout(record.claimTimer)
    if (record.offerTimer !== null) clearTimeout(record.offerTimer)
    if (record.executionTimer !== null) clearTimeout(record.executionTimer)
    record.resolve(result)
    return true
  }

  function sameLifecycle(expected, actual) {
    return !Number.isSafeInteger(expected) || !Number.isSafeInteger(actual) || expected === actual
  }

  function touch(sessionId, runtimeId = 'legacy', ready = false, initializationError = '', lifecycleRevision) {
    const id = str(sessionId)
    const owner = str(runtimeId)
    if (id === '' || owner === '') return false
    const current = presence.get(id)
    // A higher-priority runtime takes over an idle session (priority may
    // depend on the session: the page in front of the player, else the server).
    if (current && current.owner !== owner && now() - current.seenAt <= presenceTtlMs
      && !(priority(owner, id) > priority(current.owner, id) && !records.has(id))) return false
    const runtimeRevision = Number.isSafeInteger(lifecycleRevision) ? lifecycleRevision
      : current?.owner === owner ? current.lifecycleRevision : undefined
    const wasReady = Boolean(current && current.owner === owner && current.lifecycleRevision === runtimeRevision && now() - current.seenAt <= presenceTtlMs && current.ready === true)
    const error = redactDiagnostic(str(initializationError).slice(0, 4000)).trim()
    ready = ready === true && error === ''
    presence.set(id, { owner, seenAt: now(), ready, lifecycleRevision: runtimeRevision, ...(error ? { initializationError: error } : {}) })
    const record = records.get(id)
    if (record && !sameLifecycle(record.lifecycleRevision, runtimeRevision)) {
      resolveRecord(id, record, { handled: false, unavailable: true, phase: record.phase, args: clone(record.event.args) })
    } else if (record && error) {
      resolveRecord(id, record, { handled: false, initializationFailed: true, error, args: clone(record.event.args) })
    }
    if (ready && !wasReady) publishReady(id)
    if ((ready && !wasReady) || (error && (!current || current.owner !== owner || current.lifecycleRevision !== runtimeRevision || now() - current.seenAt > presenceTtlMs || current.initializationError !== error))) {
      for (const listener of settledListeners) { try { listener(id) } catch {} }
    }
    return true
  }

  function available(sessionId, runtimeId = '', requireReady = false) {
    const current = presence.get(str(sessionId))
    if (!current || now() - current.seenAt > presenceTtlMs) return false
    if (str(runtimeId) !== '' && current.owner !== str(runtimeId)) return false
    return requireReady !== true || current.ready === true
  }

  function claim(sessionId, runtimeId = 'legacy', ready = false, initializationError = '', omitContext = false, lifecycleRevision) {
    const id = str(sessionId)
    if (!touch(id, runtimeId, ready, initializationError, lifecycleRevision)) return { active: false, ready: false, event: null }
    const runtime = presence.get(id)
    const record = records.get(id)
    if (!runtime.ready || !record) return { active: true, ready: runtime.ready === true, event: null }
    if (record.phase === 'executing') return { active: true, ready: true, event: null }
    if (record.offeredTo !== '' && record.offeredTo !== str(runtimeId)) return { active: true, ready: true, event: null }
    if (record.phase === 'queued') {
      record.phase = 'offered'
      record.offeredTo = str(runtimeId)
      record.leaseToken = record.event.id + ':lease-' + incarnation + ':' + (++leaseSequence)
      if (record.claimTimer !== null) clearTimeout(record.claimTimer)
      record.claimTimer = null
      record.offerTimer = setTimeout(function () {
        if (records.get(id) !== record || record.phase !== 'offered') return
        record.phase = 'queued'
        record.offeredTo = ''
        record.leaseToken = ''
        record.offerTimer = null
        record.claimTimer = setTimeout(function () {
          if (options.preservePresenceOnClaimTimeout !== true && records.get(id) === record && record.phase === 'queued') presence.delete(id)
          resolveRecord(id, record, { handled: false, unavailable: true, claimTimedOut: true, phase: 'queued', args: clone(record.event.args) })
        }, claimTimeoutMs)
        publishSignal(id, { kind: 'runtime-work', version: record.event.id })
      }, claimTimeoutMs)
    }
    return { active: true, ready: true, event: clone(omitContext ? { ...record.event, context: null } : record.event), leaseToken: record.leaseToken }
  }

  async function claimWithContext(sessionId, runtimeId, ready, initializationError, baseline) {
    const offered = claim(sessionId, runtimeId, ready, initializationError, true, baseline?.lifecycleRevision)
    if (!offered.event) return offered
    const record = records.get(str(sessionId))
    const context = record.contextForBaseline ? await record.contextForBaseline(baseline) : clone(record.event.context)
    // Projection can await storage. Never deliver an expired or reassigned offer.
    if (records.get(str(sessionId)) !== record || record.leaseToken !== offered.leaseToken || record.phase !== 'offered') return { ...offered, event: null }
    offered.event.context = context
    return offered
  }

  function start(sessionId, eventId, leaseToken, runtimeId = 'legacy') {
    const id = str(sessionId)
    if (!available(id, runtimeId)) return { started: false }
    const record = records.get(id)
    if (!record || record.event.id !== str(eventId) || record.offeredTo !== str(runtimeId) || record.leaseToken !== str(leaseToken)) return { started: false }
    if (record.phase === 'executing') return { started: true, alreadyStarted: true }
    if (record.phase !== 'offered') return { started: false }
    record.phase = 'executing'
    if (record.offerTimer !== null) clearTimeout(record.offerTimer)
    record.offerTimer = null
    renew(id, record)
    return { started: true, alreadyStarted: false }
  }

  function complete(sessionId, eventId, args, runtimeId = 'legacy', leaseToken = '', error = '', diagnostics) {
    const id = str(sessionId)
    const key = receiptKey(id, str(eventId), str(leaseToken), str(runtimeId))
    if (receipts.has(key)) return true
    if (!available(id, runtimeId)) return false
    const record = records.get(id)
    if (!record || record.phase !== 'executing' || record.event.id !== str(eventId)
      || record.offeredTo !== str(runtimeId) || record.leaseToken !== str(leaseToken)) return false
    const extra = Array.isArray(diagnostics) ? { diagnostics: clone(diagnostics.slice(-50)) } : {}
    const initializationFailed = extra.diagnostics?.some(item => item.kind === 'initialization' && item.initializationFailed)
    const message = initializationFailed ? redactDiagnostic(str(error).slice(0, 4000)).trim() : str(error).trim()
    receipts.set(key, true)
    while (receipts.size > 1024) receipts.delete(receipts.keys().next().value)
    return resolveRecord(id, record, message === ''
      ? { handled: true, args: clone(Array.isArray(args) ? args : record.event.args), ...extra }
      : { handled: false, error: message, args: clone(Array.isArray(args) ? args : record.event.args), ...extra,
        ...(initializationFailed ? { initializationFailed: true } : {}) })
  }

  function cancel(sessionId, eventId) {
    const id = str(sessionId), target = str(eventId)
    const record = records.get(id)
    if (!record || (target && record.event.id !== target) || record.phase === 'executing') return false
    return resolveRecord(id, record, { handled: false, disposed: true, cancelled: true, phase: record.phase, args: clone(record.event.args) })
  }

  async function dispatch(sessionId, name, args = [], context = null, work = {}) {
    const id = str(sessionId)
    if (work.signal?.aborted) return { handled: false, disposed: true, args: clone(args) }
    const state = status(id, work.lifecycleRevision)
    if (state.initializationError) return { handled: false, initializationFailed: true, error: state.initializationError, args: clone(args) }
    // A host-confirmed creation event is registered before a page has claimed
    // ownership. Keeping it queued (rather than dropping it) lets the first
    // ready executor claim it under the normal lease/receipt protocol.
    const queueForReady = work.queueWhenUnavailable === true
    if (id === '' || (!state.ready && !queueForReady)) {
      if (id !== '' && onUnavailableDispatch) {
        try { onUnavailableDispatch(id) } catch {}
      }
      return { handled: false, unavailable: true, args: clone(args) }
    }
    if (records.has(id)) return { handled: false, busy: true, args: clone(args) }
    const event = {
      id: str(work && work.eventId).trim() || 'script-work-' + (++sequence),
      name: str(name),
      args: clone(Array.isArray(args) ? args : []),
      context: clone(context)
    }
    return await new Promise(function (resolve) {
      const record = { event, contextForBaseline: work.contextForBaseline, lifecycleRevision: work.lifecycleRevision,
        resolve, phase: 'queued', offeredTo: '', leaseToken: '', claimTimer: null, offerTimer: null, executionTimer: null }
      record.claimTimer = setTimeout(function () {
        // A runtime that stays "ready" but cannot claim signalled work is no
        // longer a usable lease. Keeping that stale presence makes settlement
        // immediately redispatch forever. Its next real claim/heartbeat will
        // register a fresh ready transition and resume the deferred work once.
        if (options.preservePresenceOnClaimTimeout !== true && records.get(id) === record && record.phase === 'queued') presence.delete(id)
        resolveRecord(id, record, { handled: false, unavailable: true, claimTimedOut: true, phase: 'queued', args: clone(event.args) })
      }, claimTimeoutMs)
      records.set(id, record)
      if (work.signal) {
        const abort = () => resolveRecord(id, record, { handled: false, disposed: true, phase: record.phase, args: clone(event.args) })
        work.signal.addEventListener('abort', abort, { once: true })
        record.stopAbort = () => work.signal.removeEventListener('abort', abort)
        if (work.signal.aborted) { abort(); return }
      }
      publishSignal(id, { kind: 'runtime-work', version: event.id })
    })
  }

  // Startup consumers must not create story floors until the normal runtime has
  // persisted its initialization. Reuse the same readiness/error authority as work claims.
  function waitUntilReady(sessionId) {
    const id = str(sessionId)
    return new Promise((resolve, reject) => {
      const finish = error => { clearTimeout(timer); stop(); error ? reject(error) : resolve() }
      const check = () => {
        const state = status(id)
        if (state.initializationError) finish(new Error(state.initializationError))
        else if (state.ready) finish()
      }
      const timer = setTimeout(() => finish(new Error('人物卡变量初始化尚未完成，请等待加载完成后再发送。')), executionTimeoutMs)
      const stop = subscribeSettled(changedId => { if (changedId === id) check() })
      check()
    })
  }

  function subscribeReady(listener) {
    if (typeof listener !== 'function') return function () {}
    readyListeners.add(listener)
    return function () { readyListeners.delete(listener) }
  }

  function subscribeSettled(listener) {
    if (typeof listener !== 'function') return function () {}
    settledListeners.add(listener)
    return function () { settledListeners.delete(listener) }
  }

  function dispose(sessionId, runtimeId = '') {
    const id = str(sessionId)
    if (runtimeId !== '' && !available(id, runtimeId)) return false
    presence.delete(id)
    const record = records.get(id)
    if (!record) return true
    return resolveRecord(id, record, { handled: false, disposed: true, phase: record.phase, args: clone(record.event.args) })
  }

  function status(sessionId, lifecycleRevision) {
    const current = presence.get(str(sessionId))
    const present = Boolean(current && now() - current.seenAt <= presenceTtlMs)
    const record = records.get(str(sessionId))
    const currentLifecycle = present && sameLifecycle(lifecycleRevision, current.lifecycleRevision)
    return { present, ready: currentLifecycle && current.ready === true, busy: Boolean(record), phase: record ? record.phase : 'idle',
      ...(present && Number.isSafeInteger(current.lifecycleRevision) ? { lifecycleRevision: current.lifecycleRevision } : {}),
      ...(currentLifecycle && current.initializationError ? { initializationError: current.initializationError } : {}) }
  }

  return Object.freeze({ supportsContextProjection: true, touch, available, claim, claimWithContext, start, workState, complete, dispatch, cancel, waitUntilReady, subscribeReady, subscribeSettled, dispose, status })
}
