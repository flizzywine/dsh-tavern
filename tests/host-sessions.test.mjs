import test from 'node:test'
import assert from 'node:assert/strict'
import { acquireHostSession, holdHostSessionStop, readHostSessionEvents, releaseHostSessions, SKIP_SESSION_LOG_REPAIR, withHostAgent, withHostSession } from '../tavern-plugin/lib/host/sessions.js'

test('event reads prefer the live snapshot and close the cold reader even if reading fails', async () => {
  const live = [{ type: 'live' }], stored = [{ type: 'stored' }]
  const failure = new Error('read failed')
  let current = { snapshotEvents: () => live }, opens = 0, closes = 0, fail = false
  const host = { sessions: { get: () => current }, agents: { get() {}, resume: () => assert.fail('event reads must not resume') },
    persistence: { async open(id, mode, options) {
      assert.equal(id, 'session')
      assert.equal(mode, 'read')
      assert.equal(options[SKIP_SESSION_LOG_REPAIR], true)
      opens++
      return { async read(from) {
        assert.equal(from, 0)
        if (fail) throw failure
        return { events: stored }
      }, async close() { closes++ } }
    } }
  }
  assert.deepEqual(await readHostSessionEvents(host, 'session'), live)
  assert.equal(opens, 0)
  current = undefined
  assert.deepEqual(await readHostSessionEvents(host, 'session'), stored)
  fail = true
  await assert.rejects(readHostSessionEvents(host, 'session'), error => error === failure)
  assert.equal(opens, 2)
  assert.equal(closes, 2)
})

test('loaded sessions are borrowed without acquiring or disposing an Agent', async () => {
  const session = { id: 'session' }
  for (const stored of [true, false]) {
    const host = { sessions: { get: () => stored ? session : undefined }, agents: {
      get: () => stored ? undefined : { session }, resume: () => assert.fail('must not resume a loaded session')
    } }
    assert.equal(await withHostSession(host, session.id, async value => { assert.equal(value, session); return 'result' }), 'result')
  }
})

test('resumed handles stay alive until work settles and are disposed exactly once on success or failure', async () => {
  for (const fail of [false, true]) {
    const session = { id: 'session' }, events = [], failure = new Error('flush failed')
    const host = { sessions: { get() {} }, agents: { get() {}, async resume(input) {
      assert.deepEqual(input, { resumeSessionId: session.id })
      events.push('resume')
      return { agent: { session }, async dispose() { events.push('dispose') } }
    } } }
    const pending = withHostSession(host, session.id, async value => {
      assert.equal(value, session)
      events.push('start')
      await Promise.resolve()
      events.push('finish')
      if (fail) throw failure
      return 42
    })
    if (fail) await assert.rejects(pending, error => error === failure)
    else assert.equal(await pending, 42)
    assert.deepEqual(events, ['resume', 'start', 'finish', 'dispose'])
  }
})

test('failed acquisition never runs work; synchronous work failures still release owned handles', async () => {
  const failure = new Error('not found')
  const host = { sessions: { get() {} }, agents: { get() {}, async resume() { throw failure } } }
  await assert.rejects(withHostSession(host, 'missing', () => assert.fail()), error => error === failure)
  let disposed = 0
  host.agents.resume = async () => ({ agent: { session: {} }, dispose: async () => { disposed++ } })
  await assert.rejects(withHostSession(host, 'session', () => { throw failure }), error => error === failure)
  assert.equal(disposed, 1)
})

test('concurrent cold-session readers share one writer and keep it until every borrower finishes', async () => {
  let writer = false, resumes = 0, disposed = 0
  let publish, finish
  const publishing = new Promise(resolve => { publish = resolve })
  const finishing = new Promise(resolve => { finish = resolve })
  let loaded
  const session = { id: 'session' }
  const host = { sessions: { get: () => loaded }, agents: { get() {}, async resume() {
    if (writer) throw new Error('session "session" is already owned by an active write handle')
    writer = true; resumes++
    await publishing
    loaded = session
    return { agent: { session }, async dispose() { writer = false; loaded = undefined; disposed++ } }
  } } }
  const first = withHostSession(host, session.id, async () => { await finishing; assert.equal(writer, true) })
  const second = withHostSession(host, session.id, async () => { assert.equal(writer, true) })
  // Attach the rejection handler before allowing the asynchronous resume to publish.
  const both = Promise.all([first, second])
  publish()
  try {
    await second
    assert.equal(disposed, 0)
    await withHostSession(host, session.id, () => assert.equal(writer, true))
    assert.equal(disposed, 0)
  } finally { finish() }
  await both
  assert.equal(resumes, 1)
  assert.equal(disposed, 1)
})

for (const fail of [false, true]) test(`a new borrower waits for writer teardown even if it ${fail ? 'fails' : 'succeeds'}`, async () => {
  let closing = false, resumes = 0
  const started = Promise.withResolvers(), close = Promise.withResolvers()
  const failure = new Error('close failed after releasing writer')
  const session = { id: 'session' }
  const host = { sessions: { get() {} }, agents: { get() {}, async resume() {
    assert.equal(closing, false)
    const attempt = ++resumes
    return { agent: { session }, async dispose() {
      if (attempt !== 1) return
      closing = true
      started.resolve()
      await close.promise
      closing = false
      if (fail) throw failure
    } }
  } } }
  const first = withHostSession(host, session.id, () => {})
  const firstResult = fail ? assert.rejects(first, error => error === failure) : first
  await started.promise
  const second = withHostSession(host, session.id, () => {})
  await Promise.resolve()
  assert.equal(resumes, 1)
  close.resolve()
  await Promise.all([firstResult, second])
  assert.equal(resumes, 2)
})

test('a failed shared acquisition can be retried', async () => {
  let attempts = 0
  const failure = new Error('resume failed')
  const host = { sessions: { get() {} }, agents: { get() {}, async resume() {
    if (++attempts === 1) throw failure
    return { agent: { session: { id: 'session' } }, async dispose() {} }
  } } }
  const results = await Promise.allSettled([withHostSession(host, 'session', () => {}), withHostSession(host, 'session', () => {})])
  assert.ok(results.every(result => result.status === 'rejected' && result.reason === failure))
  assert.equal(await withHostSession(host, 'session', session => session.id), 'session')
  assert.equal(attempts, 2)
})

test('a foreground task can report teardown failures without replacing its outcome', async () => {
  const closeError = new Error('writer close failed'), taskError = new Error('model interrupted')
  const reported = [], options = { onDisposeError: error => reported.push(error) }
  const host = { sessions: new Map(), agents: {
    get() {},
    async resume() { return { agent: { session: { id: 'session' } }, async dispose() { throw closeError } } }
  } }
  assert.equal(await withHostAgent(host, 'session', () => 'saved', options), 'saved')
  await assert.rejects(withHostAgent(host, 'session', () => { throw taskError }, options), error => error === taskError)
  assert.deepEqual(reported, [closeError, closeError])
})

test('releaseHostSessions returns immediately for unleased sessions and empty inputs', async () => {
  const host = { sessions: new Map(), agents: { get() {} } }
  await releaseHostSessions(host, ['never-leased'])
  await releaseHostSessions(host, [])
  await releaseHostSessions(null, ['anything'])
  const releaseEmpty = holdHostSessionStop(host, [])
  releaseEmpty()
  releaseEmpty()
})

test('releaseHostSessions actively cancels and disposes parent, child, and grandchild leases while ignoring forks, cycles, and unrelated sessions', async () => {
  const events = []
  const cancelled = []
  const disposed = []
  const headers = {
    parent: { id: 'parent', origin: 'user' },
    mid: { id: 'mid', origin: 'subagent', parentSession: 'parent' },
    grandchild: { id: 'grandchild', origin: 'subagent', parentSession: 'mid' },
    'fork-1': { id: 'fork-1', origin: 'fork', parentSession: 'parent' },
    'cycle-a': { id: 'cycle-a', origin: 'subagent', parentSession: 'cycle-b' },
    'cycle-b': { id: 'cycle-b', origin: 'subagent', parentSession: 'cycle-a' },
    other: { id: 'other', origin: 'user' },
  }
  const host = {
    sessions: new Map(),
    persistence: {
      async stat(id) {
        if (id === 'mid' || id === 'cycle-a' || id === 'cycle-b') return { header: headers[id] }
        return undefined
      },
    },
    agents: {
      get() {},
      async resume({ resumeSessionId }) {
        const header = headers[resumeSessionId]
        return {
          agent: {
            session: { id: resumeSessionId, header },
            cancel(reason) { cancelled.push([resumeSessionId, reason]) },
          },
          async dispose() {
            events.push(`dispose:${resumeSessionId}`)
            disposed.push(resumeSessionId)
          },
        }
      },
    },
  }

  // Slow borrowers never call lease.dispose() before releaseHostSessions runs.
  const parentLease = await acquireHostSession(host, 'parent')
  const childLease = await acquireHostSession(host, 'child-hint', { parentSessionId: 'parent' })
  const grandchildLease = await acquireHostSession(host, 'grandchild')
  const forkLease = await acquireHostSession(host, 'fork-1')
  const cycleLease = await acquireHostSession(host, 'cycle-a')
  const otherLease = await acquireHostSession(host, 'other')

  await releaseHostSessions(host, ['parent'])

  assert.deepEqual(disposed.sort(), ['child-hint', 'grandchild', 'parent'])
  assert.deepEqual(cancelled.map(([id]) => id).sort(), ['child-hint', 'grandchild', 'parent'])
  assert.ok(cancelled.every(([, reason]) => reason?.kind === 'user'))

  // Subsequent borrower lease.dispose() calls on stopped handles are idempotent no-ops.
  await parentLease.dispose()
  await parentLease.dispose()
  await childLease.dispose()
  await grandchildLease.dispose()
  assert.equal(disposed.length, 3)

  // Unrelated, fork, and cyclic sessions remain alive until their borrowers dispose them.
  await forkLease.dispose()
  await cycleLease.dispose()
  await otherLease.dispose()
  assert.deepEqual(disposed.sort(), ['child-hint', 'cycle-a', 'fork-1', 'grandchild', 'other', 'parent'])
})

test('acquireHostSession rejects parent and subagent borrows with AbortError during ref-counted stops while unrelated borrows succeed', async () => {
  const resumes = []
  const liveSessions = new Map([
    ['live-child', { id: 'live-child', header: { id: 'live-child', origin: 'subagent', parentSession: 'parent' } }],
  ])
  const host = {
    sessions: liveSessions,
    persistence: {
      async stat(id) {
        if (id === 'cold-child') return { header: { id: 'cold-child', origin: 'subagent', parentSession: 'parent' } }
        if (id === 'other') return { header: { id: 'other', origin: 'user' } }
        return undefined
      },
    },
    agents: {
      get() {},
      async resume({ resumeSessionId }) {
        resumes.push(resumeSessionId)
        return { agent: { session: { id: resumeSessionId, header: { id: resumeSessionId, origin: 'user' } } }, async dispose() {} }
      },
    },
  }

  const release1 = holdHostSessionStop(host, ['parent'])
  const release2 = holdHostSessionStop(host, ['parent'])

  const isStopAbort = error => error?.name === 'AbortError' && error?.message === '会话正在停止，无法借用句柄'
  await assert.rejects(acquireHostSession(host, 'parent'), isStopAbort)
  await assert.rejects(acquireHostSession(host, 'hint-child', { parentSessionId: 'parent' }), isStopAbort)
  await assert.rejects(acquireHostSession(host, 'cold-child'), isStopAbort)
  await assert.rejects(acquireHostSession(host, 'live-child'), isStopAbort)
  assert.deepEqual(resumes, [], 'stopped borrows must never call resume()')

  // Unrelated borrow succeeds while stop barrier is active.
  const otherLease = await acquireHostSession(host, 'other')
  await otherLease.dispose()
  assert.deepEqual(resumes, ['other'])

  // Releasing only one ref-counted hold keeps the barrier active.
  release1()
  release1()
  await assert.rejects(acquireHostSession(host, 'parent'), isStopAbort)

  // Releasing the final hold allows borrows again.
  release2()
  const parentLease = await acquireHostSession(host, 'parent')
  await parentLease.dispose()
  assert.deepEqual(resumes, ['other', 'parent'])
})

test('releaseHostSessions disposes in-flight resume handles immediately on completion, even after timeoutMs', async t => {
  const keepAlive = setInterval(() => {}, 1000)
  t.after(() => clearInterval(keepAlive))
  const isStopAbort = error => error?.name === 'AbortError'

  // Case A: resume resolves before timeoutMs.
  const resumeGateA = Promise.withResolvers()
  const disposedA = []
  const cancelledA = []
  const hostA = {
    sessions: new Map(),
    agents: {
      get() {},
      async resume({ resumeSessionId }) {
        await resumeGateA.promise
        return {
          agent: { session: { id: resumeSessionId }, cancel: () => cancelledA.push(resumeSessionId) },
          async dispose() { disposedA.push(resumeSessionId) },
        }
      },
    },
  }
  const borrowA = acquireHostSession(hostA, 'child-a', { parentSessionId: 'parent-a' })
  const stopA = releaseHostSessions(hostA, ['parent-a'])
  await new Promise(resolve => setTimeout(resolve, 10))
  resumeGateA.resolve()
  await assert.rejects(borrowA, isStopAbort)
  await stopA
  assert.deepEqual(cancelledA, ['child-a'])
  assert.deepEqual(disposedA, ['child-a'])

  // Case B: resume resolves AFTER timeoutMs fires — detached cleanup still disposes handle.
  const resumeGateB = Promise.withResolvers()
  const disposedB = Promise.withResolvers()
  let disposeCountB = 0
  const hostB = {
    sessions: new Map(),
    agents: {
      get() {},
      async resume({ resumeSessionId }) {
        await resumeGateB.promise
        return {
          agent: { session: { id: resumeSessionId }, cancel() {} },
          async dispose() { disposeCountB++; disposedB.resolve(resumeSessionId) },
        }
      },
    },
  }
  const borrowB = acquireHostSession(hostB, 'child-b', { parentSessionId: 'parent-b' })
  await assert.rejects(releaseHostSessions(hostB, ['parent-b'], { timeoutMs: 30 }), error => error?.code === 'ETIMEDOUT')
  resumeGateB.resolve()
  await assert.rejects(borrowB, isStopAbort)
  assert.equal(await disposedB.promise, 'child-b')
  assert.equal(disposeCountB, 1)

  // Case C: lineage unknown until resume resolves while stop barrier is held.
  const resumeGateC = Promise.withResolvers()
  let disposedC = 0
  const hostC = {
    sessions: new Map(),
    agents: {
      get() {},
      async resume({ resumeSessionId }) {
        await resumeGateC.promise
        return {
          agent: { session: { id: resumeSessionId, header: { id: resumeSessionId, origin: 'subagent', parentSession: 'parent-c' } }, cancel() {} },
          async dispose() { disposedC++ },
        }
      },
    },
  }
  const borrowC = acquireHostSession(hostC, 'late-child')
  const releaseC = holdHostSessionStop(hostC, ['parent-c'])
  try {
    resumeGateC.resolve()
    await assert.rejects(borrowC, isStopAbort)
  } finally {
    releaseC()
  }
  assert.equal(disposedC, 1)
})

test('releaseHostSessions bounds slow handle.dispose() with timeoutMs without double-disposing', async t => {
  const keepAlive = setInterval(() => {}, 1000)
  t.after(() => clearInterval(keepAlive))
  const disposeStarted = Promise.withResolvers()
  const disposeGate = Promise.withResolvers()
  let disposeCalls = 0
  const host = {
    sessions: new Map(),
    agents: {
      get() {},
      async resume({ resumeSessionId }) {
        return {
          agent: { session: { id: resumeSessionId, header: { id: resumeSessionId, origin: 'user' } }, cancel() {} },
          async dispose() {
            if (resumeSessionId !== 'slow-dispose') return
            disposeCalls++
            disposeStarted.resolve()
            await disposeGate.promise
          },
        }
      },
    },
  }
  const lease = await acquireHostSession(host, 'slow-dispose')
  const firstStop = releaseHostSessions(host, ['slow-dispose'], { timeoutMs: 30 })
  await disposeStarted.promise
  await assert.rejects(firstStop, error => error?.code === 'ETIMEDOUT')

  // An unrelated stop has its own scope, even if an earlier stop timed out.
  const other = await acquireHostSession(host, 'unrelated')
  await releaseHostSessions(host, ['unrelated'], { timeoutMs: 30 })
  await other.dispose()

  // Re-entering releaseHostSessions while closing awaits the same disposal instead of double-disposing.
  await assert.rejects(releaseHostSessions(host, ['slow-dispose'], { timeoutMs: 30 }), error => error?.code === 'ETIMEDOUT')
  assert.equal(disposeCalls, 1)

  disposeGate.resolve()
  await lease.dispose()
  assert.equal(disposeCalls, 1)
})

test('releaseHostSessions retains failed stop-triggered disposals for retry while borrower swallows stop-owned errors', async () => {
  const failure = new Error('transient writer close error')
  let remainingFailures = 3
  let disposeCalls = 0
  const host = {
    sessions: new Map(),
    agents: {
      get() {},
      async resume({ resumeSessionId }) {
        return {
          agent: { session: { id: resumeSessionId, header: { id: resumeSessionId, origin: 'user' } }, cancel() {} },
          async dispose() {
            disposeCalls++
            if (remainingFailures > 0) {
              remainingFailures--
              throw failure
            }
          },
        }
      },
    },
  }

  // First releaseHostSessions (sweep 1 + sweep 2) both hit failure; record stays retained.
  const lease = await acquireHostSession(host, 'flaky')
  await assert.rejects(releaseHostSessions(host, ['flaky']), error => error === failure)
  assert.equal(disposeCalls, 2)
  await assert.rejects(acquireHostSession(host, 'flaky'), { name: 'AbortError' })

  // Borrower lease.dispose() swallows the stop-owned error.
  await lease.dispose()

  // Second releaseHostSessions retries: sweep 1 fails (3rd), sweep 2 succeeds (4th) and clears record.
  await releaseHostSessions(host, ['flaky'])
  assert.equal(disposeCalls, 4)

  // Third releaseHostSessions is a no-op.
  await releaseHostSessions(host, ['flaky'])
  assert.equal(disposeCalls, 4)
})

test('restore retries the stopped descendant without releasing a later lease in the same tree', async () => {
  const disposals = []
  let canClose = false
  const host = {
    sessions: new Map(),
    agents: {
      get() {},
      async resume({ resumeSessionId: id }) {
        return {
          agent: { session: { header: { origin: 'subagent', parentSession: 'parent' } } },
          async dispose() {
            if (id === 'stopped' && !canClose) throw new Error('fixture held writer')
            disposals.push(id)
          },
        }
      },
    },
  }
  const stopped = await acquireHostSession(host, 'stopped')
  await assert.rejects(releaseHostSessions(host, 'parent'), /fixture held writer/)
  const later = await acquireHostSession(host, 'later')
  canClose = true
  await releaseHostSessions(host, 'parent', { pendingOnly: true })
  await stopped.dispose()
  assert.deepEqual(disposals, ['stopped'])
  await later.dispose()
  assert.deepEqual(disposals, ['stopped', 'later'])
})

test('releaseHostSessions runs first drain in parallel with holdUntil and retains mid-close failures on stop', async () => {
  const holdGate = Promise.withResolvers()
  const disposedFirst = Promise.withResolvers()
  const host = {
    sessions: new Map(),
    agents: {
      get() {},
      async resume({ resumeSessionId }) {
        return {
          agent: { session: { id: resumeSessionId, header: { id: resumeSessionId, origin: 'user' } }, cancel() {} },
          async dispose() { disposedFirst.resolve(resumeSessionId) },
        }
      },
    },
  }
  const lease = await acquireHostSession(host, 'parallel-stop')
  const stopPromise = releaseHostSessions(host, ['parallel-stop'], { holdUntil: holdGate.promise })
  assert.equal(await disposedFirst.promise, 'parallel-stop', 'must dispose immediately without waiting for holdUntil')
  holdGate.resolve()
  await stopPromise
  await lease.dispose()

  // Mid-close failure when stop arrives during normal borrower dispose() is retained for retry.
  const closeGate = Promise.withResolvers()
  const closeStarted = Promise.withResolvers()
  const closeError = new Error('mid-close failure')
  let attempts = 0
  const host2 = {
    sessions: new Map(),
    agents: {
      get() {},
      async resume({ resumeSessionId }) {
        return {
          agent: { session: { id: resumeSessionId, header: { id: resumeSessionId, origin: 'user' } } },
          async dispose() {
            attempts++
            if (attempts === 1) {
              closeStarted.resolve()
              await closeGate.promise
              throw closeError
            }
          },
        }
      },
    },
  }
  const lease2 = await acquireHostSession(host2, 'mid-close')
  const borrowerDispose = lease2.dispose()
  await closeStarted.promise
  const midStop = releaseHostSessions(host2, ['mid-close'])
  closeGate.resolve()
  await Promise.all([assert.rejects(borrowerDispose, error => error === closeError), midStop])
  assert.equal(attempts, 2, 'second sweep must retry the failed mid-close disposal')
})
