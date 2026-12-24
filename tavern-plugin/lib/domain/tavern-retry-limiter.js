import { sessionEvents } from './session-events.js'
import { randomUUID } from 'node:crypto'
import { CONTEXT_WINDOW_EXCEEDED, isContextOverflow, requestFailureOf } from './provider-overflow.js'

const POLICY_KEY = 'dsh-tavern:max-attempts:2'
const MAX_RETRIES = 1

function retryable(payload, failure) {
  const policy = payload && payload.retryPolicy
  if (!policy || !failure) return false
  // Overflow is recovered by compacting, not by resending the same request.
  if (failure.code === CONTEXT_WINDOW_EXCEEDED || isContextOverflow(failure)) return false
  if (policy.mode === 'always') return true
  return Array.isArray(policy.retryableCodes) && policy.retryableCodes.includes(failure.code)
}

function priorRetry(session, payload, provider) {
  const events = sessionEvents(session)
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]
    const data = event && event.data
    if (event?.type === 'llm/retry' && data &&
      data.turn === payload.turn && data.step === payload.step &&
      data.provider === provider && data.policyKey === POLICY_KEY) return event
    if (event?.type === 'turn/start' && data?.turn === payload.turn) break
  }
  return undefined
}

function cancellableDelay(delayMs, signal) {
  if (signal && signal.aborted) return Promise.resolve(false)
  return new Promise(function (resolve) {
    const timer = setTimeout(function () {
      if (signal) signal.removeEventListener('abort', abort)
      resolve(true)
    }, delayMs)
    function abort() {
      clearTimeout(timer)
      resolve(false)
    }
    if (signal) signal.addEventListener('abort', abort, { once: true })
  })
}

export function createTavernRetryLimiter(options = {}) {
  const owns = typeof options.owns === 'function' ? options.owns : function () { return false }
  const wait = typeof options.wait === 'function' ? options.wait : cancellableDelay
  const id = typeof options.id === 'function' ? options.id : function () { return randomUUID() }
  // 设置 › 高级 › 请求失败自动重试. Off ends the failed request here: neither this
  // limiter nor DSH's own retry policy (dsh-llm-retry, up to five requests) runs.
  const enabled = typeof options.enabled === 'function' ? options.enabled : function () { return true }

  // An unreadable settings file keeps the shipped behaviour instead of failing the turn.
  async function retryAllowed() {
    try { return await enabled() !== false } catch { return true }
  }

  async function handle(payload, next) {
    if (payload?.reason !== undefined && payload?.reason !== null &&
      payload.reason.kind !== 'error' && payload.reason.kind !== 'aborted') return next()
    if (!await owns(payload?.agent)) return next()
    if (payload?.signal?.aborted) return undefined
    const failure = requestFailureOf(payload)
    if (!failure) return next()
    if (failure.code === CONTEXT_WINDOW_EXCEEDED || isContextOverflow(failure)) return next()
    if (!await retryAllowed()) return undefined
    if (payload?.signal?.aborted) return undefined
    if (!retryable(payload, failure)) return next()
    const session = payload.agent && payload.agent.session
    if (!session || typeof session.append !== 'function') return next()
    const provider = payload?.config?.provider ?? payload?.provider
    const previous = priorRetry(session, payload, provider)
    const previousRetry = Number(previous && previous.data && previous.data.retry) || 0
    if (previousRetry >= MAX_RETRIES) return undefined

    const retry = previousRetry + 1
    const retryId = previous && previous.data && previous.data.retryId || id()
    const configuredDelay = Number(payload.retryPolicy && payload.retryPolicy.initialDelayMs)
    const delayMs = Number.isFinite(configuredDelay) && configuredDelay > 0 ? configuredDelay : 500
    session.append('llm/retry', {
      retryId,
      turn: payload.turn,
      step: payload.step,
      provider,
      mode: 'normal',
      policyKey: POLICY_KEY,
      retry,
      maxRetries: MAX_RETRIES,
      delayMs,
      failure
    })
    if (!await wait(delayMs, payload.signal)) return undefined
    if (payload?.signal?.aborted) return undefined
    session.append('llm/retry-started', { retryId, turn: payload.turn, step: payload.step, retry })
    return { kind: 'retry' }
  }

  return Object.freeze({ handle })
}
