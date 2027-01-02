import assert from 'node:assert/strict'
import test from 'node:test'
import { createBackgroundAgentSessions } from '../tavern-plugin/lib/background-agent-sessions.js'
import { acquireHostSession, waitForHostSessionRelease } from '../tavern-plugin/lib/host/sessions.js'

// Runs that wait until their agent is cancelled; `cancelled` lists the tasks whose agent was.
function harness(t) {
  let sequence = 0
  const agents = new Map(), cancelled = [], started = new Map()
  const runner = createBackgroundAgentSessions({
    id: () => `child-${++sequence}`,
    agents: {
      get: id => id === 'game' ? { id, session: { header: {} } } : agents.get(id),
      create: async ({ sessionId }) => {
        let stop
        const stopped = new Promise(resolve => { stop = resolve })
        const agent = { session: { id: sessionId, header: {}, events: [], append(type, data) { this.events.push({ type, data }) } }, stopped, stop,
          cancel() { cancelled.push(agent.task); stop() } }
        agents.set(sessionId, agent)
        return { agent, async dispose() { agents.delete(sessionId) } }
      }
    }
  }, {
    setup: () => () => {},
    execute: async ({ agent }, input) => {
      agent.task = input.task
      started.get(input.task)?.(agent)
      await agent.stopped
      return input.task
    }
  })
  t.after(() => runner.dispose())
  // Resolves once the run is inside its model turn, with its agent and the run itself.
  async function start(task) {
    const ready = new Promise(resolve => started.set(task, resolve))
    const run = runner.run({ sessionId: 'game', task, persistent: false, selection: { provider: 'test', model: 'test' } })
    run.catch(() => {})
    return { agent: await ready, run }
  }
  return { runner, cancelled, start }
}

test('停止选项与打断回合只停自己的任务；不带任务时停掉其余全部', async t => {
  const h = harness(t)
  const runs = []
  for (const task of ['candidate', 'stage-director', 'polish']) runs.push(await h.start(task))
  assert.equal(h.runner.cancel('game', { task: 'candidate' }), 1)
  assert.deepEqual(h.cancelled, ['candidate'])
  assert.equal(h.runner.cancel('game', { task: 'stage-director' }), 1)
  assert.deepEqual(h.cancelled, ['candidate', 'stage-director'])
  // Stopped runs end first; then the rest of the game.
  await Promise.allSettled([runs[0].run, runs[1].run])
  assert.equal(h.runner.cancel('game'), 1)
  assert.deepEqual(h.cancelled, ['candidate', 'stage-director', 'polish'])
  await Promise.allSettled(runs.map(item => item.run))
})

test('releaseSessions releases idle residents by parent or direct child id without losing continuation identity', async t => {
  let seq = 0
  const live = new Map()
  const disposed = []
  const resumed = []
  const runner = createBackgroundAgentSessions({
    id: () => `bg-${++seq}`,
    agents: {
      get: id => (id === 'game-a' || id === 'game-b') ? { id, session: { header: {} } } : live.get(id),
      create: async ({ sessionId, meta }) => {
        const agent = {
          id: sessionId,
          session: { id: sessionId, header: { id: sessionId, parentSession: meta?.parentSession }, events: [], append(type, data) { this.events.push({ type, data }) } },
          cancel() {},
        }
        live.set(sessionId, agent)
        return { agent, async dispose() { disposed.push(sessionId); live.delete(sessionId) } }
      },
      resume: async ({ resumeSessionId }) => {
        resumed.push(resumeSessionId)
        const agent = {
          id: resumeSessionId,
          session: { id: resumeSessionId, header: { id: resumeSessionId, parentSession: 'game-a' }, events: [], append(type, data) { this.events.push({ type, data }) } },
          cancel() {},
        }
        live.set(resumeSessionId, agent)
        return { agent, async dispose() { disposed.push(resumeSessionId); live.delete(resumeSessionId) } }
      },
    },
  }, {
    setup: () => () => {},
    execute: async ({ traceSessionId }) => traceSessionId,
  })
  t.after(() => runner.dispose())

  const bgA = await runner.run({ sessionId: 'game-a', task: 'settlement', persistent: true, selection: { provider: 'test', model: 'test' } })
  const bgB = await runner.run({ sessionId: 'game-b', task: 'settlement', persistent: true, selection: { provider: 'test', model: 'test' } })
  assert.equal(live.has(bgA), true)
  assert.equal(live.has(bgB), true)

  // Stop by parent sessionId (e.g. archiveSession with stopActivity or deleteSession): disposes bgA, leaves bgB intact.
  await runner.releaseSessions(['game-a'])
  assert.equal(live.has(bgA), false)
  assert.equal(live.has(bgB), true)
  assert.deepEqual(disposed, [bgA])

  // Subsequent run on game-a (e.g. after unarchive) still resumes bgA instead of losing continuation identity.
  const resumedId = await runner.run({ sessionId: 'game-a', task: 'settlement', persistent: true, selection: { provider: 'test', model: 'test' } })
  assert.equal(resumedId, bgA)
  assert.deepEqual(resumed, [bgA])

  // Stop directly by child sessionId (without parentSessionId): releases only that resident.
  await runner.releaseSessions([bgB])
  assert.equal(live.has(bgB), false)
  assert.equal(live.has(bgA), true)
  assert.deepEqual(disposed, [bgA, bgB])
})

test('releaseSessions aborts preparing, parallelTasks, and active/idle conversations and awaits handle disposal', async t => {
  let seq = 0
  const live = new Map()
  const disposed = []
  let preparingStarted
  const preparingReady = new Promise(resolve => { preparingStarted = resolve })
  let directorStarted
  const directorReady = new Promise(resolve => { directorStarted = resolve })
  let residentStarted
  const residentReady = new Promise(resolve => { residentStarted = resolve })

  const runner = createBackgroundAgentSessions({
    id: () => `bg-${++seq}`,
    parallelTasks: ['stage-director'],
    prepareSharedContext: async ({ task, signal }) => {
      if (task !== 'prep-task') return
      preparingStarted()
      await new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason || new Error('aborted')), { once: true })
      })
    },
    agents: {
      get: id => id === 'game-x' ? { id, session: { header: {} } } : live.get(id),
      create: async ({ sessionId }) => {
        let stop
        const stopped = new Promise(resolve => { stop = resolve })
        const agent = {
          id: sessionId,
          session: { id: sessionId, header: { id: sessionId, parentSession: 'game-x' }, events: [], append(type, data) { this.events.push({ type, data }) } },
          stopped,
          cancel() { stop() },
        }
        live.set(sessionId, agent)
        return {
          agent,
          async dispose() {
            await new Promise(resolve => setTimeout(resolve, 20))
            disposed.push(sessionId)
            live.delete(sessionId)
          },
        }
      },
    },
  }, {
    setup: () => () => {},
    execute: async ({ agent }, input) => {
      if (input.task === 'stage-director') {
        directorStarted()
        await agent.stopped
      } else if (input.task === 'settlement') {
        residentStarted()
        await agent.stopped
      }
      return input.task
    },
  })
  t.after(() => runner.dispose())

  // 1. Idle conversation handle held by stage-director
  const idleConv = runner.conversation()
  await runner.run({ sessionId: 'game-x', task: 'idle-conv', persistent: false, conversation: idleConv, selection: { provider: 'test', model: 'test' } })
  assert.equal(live.size, 1)

  // 2. Active parallelTask conversation handle
  const activeConv = runner.conversation()
  const activeDirectorRun = runner.run({ sessionId: 'game-x', task: 'stage-director', persistent: false, conversation: activeConv, selection: { provider: 'test', model: 'test' } })
  activeDirectorRun.catch(() => {})
  await directorReady

  // 3. Active persistent resident
  const activeResidentRun = runner.run({ sessionId: 'game-x', task: 'settlement', persistent: true, selection: { provider: 'test', model: 'test' } })
  activeResidentRun.catch(() => {})
  await residentReady

  // 4. Task waiting inside prepareSharedContext
  const prepRun = runner.run({ sessionId: 'game-x', task: 'prep-task', persistent: false, selection: { provider: 'test', model: 'test' } })
  prepRun.catch(() => {})
  await preparingReady

  assert.equal(live.size, 3)

  // releaseSessions must abort preparing, cancel parallelTask + resident, close idle & active conversations, and await all disposals!
  await runner.releaseSessions(['game-x'])
  assert.equal(live.size, 0, 'all background write handles must be disposed before releaseSessions resolves')
  assert.equal(disposed.length, 3)
  await Promise.allSettled([activeDirectorRun, activeResidentRun, prepRun])
})

test('waitForHostSessionRelease awaits ready, active, and closing acquireHostSession leases without blocking unleased sessions', async () => {
  // 1. Unleased session returns immediately.
  const emptyHost = { sessions: new Map(), agents: { get() {} } }
  await waitForHostSessionRelease(emptyHost, ['never-leased'])

  // 2. Closing lease: waitForHostSessionRelease blocks until handle.dispose() resolves.
  const closeStarted = Promise.withResolvers()
  const closeGate = Promise.withResolvers()
  const host = {
    sessions: new Map(),
    agents: {
      get() {},
      async resume({ resumeSessionId }) {
        return {
          agent: { session: { id: resumeSessionId } },
          async dispose() {
            closeStarted.resolve()
            await closeGate.promise
          },
        }
      },
    },
  }
  const lease1 = await acquireHostSession(host, 'sess-closing')
  const disposing1 = lease1.dispose()
  await closeStarted.promise

  let wait1Done = false
  const wait1 = waitForHostSessionRelease(host, ['sess-closing', 'other-unleased']).then(() => { wait1Done = true })
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(wait1Done, false, 'waitForHostSessionRelease must wait for in-flight closing lease')

  closeGate.resolve()
  await Promise.all([disposing1, wait1])
  assert.equal(wait1Done, true)

  // 3. Ready + active + closing lease lifecycle.
  const resumeGate = Promise.withResolvers()
  const closeGate2 = Promise.withResolvers()
  const host2 = {
    sessions: new Map(),
    agents: {
      get() {},
      async resume({ resumeSessionId }) {
        await resumeGate.promise
        return {
          agent: { session: { id: resumeSessionId } },
          async dispose() {
            await closeGate2.promise
          },
        }
      },
    },
  }
  const acquiring2 = acquireHostSession(host2, 'sess-ready')
  let wait2Done = false
  const wait2 = waitForHostSessionRelease(host2, ['sess-ready']).then(() => { wait2Done = true })

  await new Promise(resolve => setTimeout(resolve, 15))
  assert.equal(wait2Done, false, 'must wait while lease is still resuming (ready)')

  resumeGate.resolve()
  const lease2 = await acquiring2
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.equal(wait2Done, false, 'must wait while lease is actively borrowed')

  const disposing2 = lease2.dispose()
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.equal(wait2Done, false, 'must wait while lease is closing')

  closeGate2.resolve()
  await Promise.all([disposing2, wait2])
  assert.equal(wait2Done, true)
})
