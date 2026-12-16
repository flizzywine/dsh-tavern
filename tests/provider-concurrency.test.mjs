import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { createProviderConcurrency, createProviderSlots } from '../tavern-plugin/lib/domain/provider-concurrency.js'
import { createGameModeModelText } from '../tavern-plugin/lib/domain/game-mode-model-text.js'

function clock() {
  let now = 0
  const timers = new Map()
  return {
    now: () => now,
    setTimer(fn, ms) { const key = Symbol(); timers.set(key, { fn, at: now + ms }); return key },
    clearTimer: key => timers.delete(key),
    async advance(ms) {
      await setImmediate()
      const end = now + ms
      for (;;) {
        const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0]
        if (!next || next[1].at > end) break
        const [key, { fn, at }] = next
        now = at
        timers.delete(key)
        fn()
        await setImmediate()
      }
      now = end
      await setImmediate()
    },
  }
}

function refusal(providerRetryAfterMs) {
  return { code: 'RATE_LIMIT', status: 429, providerRetryAfterMs, message: 'Too many requests' }
}

function slotsFixture(limits) {
  const time = clock()
  const slots = createProviderSlots({ getLimit: provider => limits[provider] ?? 4, ...time })
  const admitted = []
  function take(provider, name, signal) {
    const lease = slots.acquire(provider, signal).then(lease => { admitted.push(name); return lease })
    return lease
  }
  return { take, admitted, advance: time.advance }
}

test('each provider has its own cap, shared by every caller of that provider', async () => {
  const { take, admitted } = slotsFixture({ local: 1, official: 2 })
  const a = take('local', 'local 1')
  take('local', 'local 2')
  const b = take('official', 'official 1')
  take('official', 'official 2')
  take('official', 'official 3')
  take('other', 'other 1')
  await setImmediate()
  assert.deepEqual(admitted, ['local 1', 'official 1', 'official 2', 'other 1'])
  ;(await a).release()
  ;(await b).release()
  await setImmediate()
  assert.deepEqual(admitted.slice(4), ['local 2', 'official 3'])
})

test('a refusal cools only that provider, honors the longest hint and lowers its cap for a while', async () => {
  const { take, admitted, advance } = slotsFixture({ shared: 4 })
  const leases = await Promise.all(['A', 'B', 'C', 'D'].map(name => take('shared', name)))
  take('shared', 'E'); take('shared', 'F')
  leases[0].release(refusal(200))
  await advance(10)
  leases[1].release(refusal(300))
  leases[2].release()
  const other = await take('other', 'other')
  other.release()
  await advance(299)
  assert.deepEqual(admitted, ['A', 'B', 'C', 'D', 'other'])
  await advance(1)
  // D is still running, so the reduced cap of two leaves one slot.
  assert.deepEqual(admitted.slice(5), ['E'])
  leases[3].release()
  await setImmediate()
  assert.deepEqual(admitted.slice(5), ['E', 'F'])
})

test('canceling while waiting never takes a slot; release is idempotent', async () => {
  const { take, admitted } = slotsFixture({ shared: 1 })
  const active = await take('shared', 'active')
  const canceled = new AbortController()
  const pending = take('shared', 'queued', canceled.signal)
  canceled.abort(new Error('left the game'))
  await assert.rejects(pending, error => error === canceled.signal.reason)
  await assert.rejects(take('shared', 'pre-aborted', canceled.signal), error => error === canceled.signal.reason)
  const next = take('shared', 'next')
  active.release(); active.release()
  await next
  take('shared', 'last')
  await setImmediate()
  assert.deepEqual(admitted, ['active', 'next'])
})

// A waterfall like the host's: hooks in order, then the provider transport.
function host(hooks, transport) {
  const llm = {
    stream(request) {
      const cbs = [...hooks]
      const next = () => (cbs.shift() ?? (() => transport(request)))(request, next)
      return next()
    },
  }
  return llm
}

test('the stream gate holds the cap across all requests and lets a re-dispatched copy through', async () => {
  const time = clock()
  const gate = createProviderConcurrency({ getLimit: () => 1, ...time })
  const releases = [], started = []
  const llm = host([
    gate,
    // A hook after the gate that rewrites the request and re-dispatches it, like model-sampling.
    (request, next) => request.rewrite ? llm.stream({ ...request, rewrite: false }) : next(),
  ], async function* (request) {
    started.push(request.name)
    const release = Promise.withResolvers()
    releases.push(release)
    yield { type: 'text-delta', index: 0, text: request.name }
    await release.promise
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const read = async request => { const chunks = []; for await (const chunk of llm.stream(request)) chunks.push(chunk.type); return chunks }
  const first = read({ provider: 'p', name: 'first', rewrite: true })
  const second = read({ provider: 'p', name: 'second' })
  const other = read({ provider: 'q', name: 'other' })
  await setImmediate(); await setImmediate()
  assert.deepEqual(started, ['first', 'other'])
  releases[0].resolve(); releases[1].resolve()
  assert.deepEqual(await first, ['text-delta', 'finish'])
  await setImmediate(); await setImmediate()
  assert.deepEqual(started, ['first', 'other', 'second'])
  releases[2].resolve()
  assert.deepEqual(await second, ['text-delta', 'finish'])
  await other
})

test('only a pre-content HTTP 429 cools the provider; the failure still reaches the caller', async () => {
  const time = clock()
  const gate = createProviderConcurrency({ getLimit: () => 1, ...time })
  const started = []
  const llm = host([gate], async function* (request) {
    started.push(request.name)
    if (request.partial) yield { type: 'reasoning-delta', index: 0, text: 'thinking' }
    if (request.fail) { yield { type: 'finish', reason: { kind: 'error', failure: request.fail } }; return }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const finish = async request => { let last; for await (const chunk of llm.stream(request)) last = chunk; return last.reason.kind }
  assert.equal(await finish({ provider: 'p', name: 'partial', partial: true, fail: refusal(500) }), 'error')
  assert.equal(await finish({ provider: 'p', name: 'inferred', fail: { code: 'RATE_LIMIT', message: '429 in text' } }), 'error')
  assert.equal(await finish({ provider: 'p', name: 'refused', fail: refusal(100) }), 'error')
  const after = finish({ provider: 'p', name: 'after' })
  await time.advance(99)
  assert.deepEqual(started, ['partial', 'inferred', 'refused'])
  await time.advance(1)
  assert.equal(await after, 'stop')
  assert.deepEqual(started, ['partial', 'inferred', 'refused', 'after'])
})

test('game text resubmits only an explicit 429 with no generated content', async () => {
  const calls = [], visible = []
  const modelText = createGameModeModelText({ llm: {
    async *stream(request) {
      calls.push(request)
      const first = calls.filter(call => call.model === request.model).length === 1
      if (request.model !== 'ok' || first) {
        if (request.model === 'partial') yield { type: 'reasoning-delta', index: 0, text: 'private' }
        const failure = refusal(20)
        if (request.model === 'unverified') delete failure.status
        yield { type: 'finish', reason: { kind: 'error', failure } }
        return
      }
      yield { type: 'text-delta', index: 0, text: '发言' }
      yield { type: 'usage', usage: { inputTokens: 12 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  } })
  const request = model => modelText({ id: 'seat-1', gameId: 'game-a', key: 'card:vote',
    selection: { provider: 'official', model }, signal: new AbortController().signal, system: 'roles', prompt: 'vote',
    onText: text => visible.push(text), maxTokens: 200 })
  assert.deepEqual(await request('ok'), { text: '发言', usage: { inputTokens: 12 } })
  assert.equal(calls[0].sessionId, calls[1].sessionId)
  assert.notEqual(calls[0].messages[0].id, calls[1].messages[0].id)
  await assert.rejects(request('partial'), { failure: { ...refusal(20) } })
  await assert.rejects(request('unverified'), error => error.failure.code === 'RATE_LIMIT' && error.failure.status === undefined)
  assert.deepEqual(calls.map(call => call.model), ['ok', 'ok', 'partial', 'unverified'])
  assert.deepEqual(visible, ['发言'])
})
