import { AsyncLocalStorage } from 'node:async_hooks'

// Each model provider has its own parallel request cap, set on its row in
// API settings. Every model request Tavern sends (story, directors, background
// and game agents, compaction) passes one llm/stream gate, so the cap holds for
// all of them together.
export const DEFAULT_PROVIDER_PARALLELISM = 4
export const MAX_PROVIDER_PARALLELISM = 16
const DEFAULT_COOLDOWN_MS = 1000
const REDUCED_LIMIT_MS = 30_000
const MAX_TIMER_MS = 2 ** 31 - 1

// A refusal is the provider's explicit HTTP 429 before anything was generated.
// RATE_LIMIT alone can be inferred from text by an adapter, so require the status.
export function isProviderRefusal(failure) {
  return failure?.code === 'RATE_LIMIT' && failure.status === 429
}

export function generatedContent(chunk) {
  switch (chunk?.type) {
    case 'text-delta': case 'reasoning-delta': return Boolean(chunk.text)
    case 'tool-call-delta': return true
    case 'block-end': return !['text', 'reasoning'].includes(chunk.block.type) || Boolean(chunk.block.text)
    default: return false
  }
}

// Slots per provider. A refusal cools that provider down (the longest retry hint
// wins) and halves its cap for a while; other providers are unaffected.
export function createProviderSlots({ getLimit, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const providers = new Map()

  function stateOf(provider) {
    let state = providers.get(provider)
    if (!state) {
      state = { provider, active: 0, waiting: [], cooldownUntil: -Infinity, reducedLimit: Infinity, timer: undefined }
      providers.set(provider, state)
    }
    return state
  }

  function effectiveLimit(state, time) {
    return Math.min(getLimit(state.provider), time < state.cooldownUntil + REDUCED_LIMIT_MS ? state.reducedLimit : Infinity)
  }

  function pump(state) {
    if (state.timer !== undefined) {
      clearTimer(state.timer)
      state.timer = undefined
    }
    if (!state.waiting.length) return
    const time = now()
    const remaining = state.cooldownUntil - time
    if (remaining > 0) {
      state.timer = setTimer(() => {
        state.timer = undefined
        pump(state)
      }, Math.min(MAX_TIMER_MS, Math.ceil(remaining)))
      return
    }
    const limit = effectiveLimit(state, time)
    while (state.active < limit && state.waiting.length) state.waiting.shift().admit()
  }

  // Resolves to a lease once the provider has a free slot. release(failure) is
  // idempotent; pass the failure only when it is a refusal with no content.
  function acquire(provider, signal) {
    if (signal?.aborted) return Promise.reject(signal.reason)
    const state = stateOf(provider)
    return new Promise((resolve, reject) => {
      const waiter = {
        admit() {
          signal?.removeEventListener('abort', waiter.abort)
          state.active++
          let released = false
          resolve({ release(refusal) {
            if (released) return
            released = true
            state.active--
            if (refusal) cool(state, refusal)
            pump(state)
          } })
        },
        abort() {
          state.waiting.splice(state.waiting.indexOf(waiter), 1)
          reject(signal.reason)
        },
      }
      signal?.addEventListener('abort', waiter.abort, { once: true })
      state.waiting.push(waiter)
      pump(state)
    })
  }

  function cool(state, failure) {
    const time = now()
    if (time >= state.cooldownUntil) state.reducedLimit = Math.max(1, Math.floor(Math.min(effectiveLimit(state, time), state.active + 1) / 2))
    const hint = failure.providerRetryAfterMs
    state.cooldownUntil = Math.max(state.cooldownUntil, time + (Number.isFinite(hint) && hint > 0 ? hint : DEFAULT_COOLDOWN_MS))
  }

  return { acquire }
}

// The llm/stream hook. Hooks inside the gated call may re-dispatch the same
// request (ctx.llm.stream with a rewritten copy); that copy already holds this
// provider's slot, so it passes straight through instead of waiting on itself.
export function createProviderConcurrency(options) {
  const slots = createProviderSlots(options)
  const held = new AsyncLocalStorage()

  async function* gated(request, next) {
    const lease = await slots.acquire(request.provider, request.signal)
    const store = new Set(held.getStore()).add(request.provider)
    const onAbort = () => lease.release()
    request.signal?.addEventListener('abort', onAbort, { once: true })
    let content = false, iterator, done = false
    const refusal = failure => !content && isProviderRefusal(failure) ? failure : undefined
    try {
      iterator = held.run(store, () => next()[Symbol.asyncIterator]())
      while (true) {
        const item = await held.run(store, () => iterator.next())
        if (item.done) { done = true; break }
        const chunk = item.value
        if (generatedContent(chunk)) content = true
        // The provider is done once it finishes; the consumer's pace is not its load.
        if (chunk?.type === 'finish') lease.release(chunk.reason?.kind === 'error' ? refusal(chunk.reason.failure) : undefined)
        yield chunk
      }
    } catch (error) {
      done = true
      lease.release(refusal(error?.failure ?? error))
      throw error
    } finally {
      request.signal?.removeEventListener('abort', onAbort)
      lease.release()
      if (!done) await iterator?.return?.()
    }
  }

  return function providerConcurrencyHook(request, next) {
    if (!request?.provider || held.getStore()?.has(request.provider)) return next()
    return gated(request, next)
  }
}
