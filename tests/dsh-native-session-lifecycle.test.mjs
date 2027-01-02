import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { createConversationDeletionWorkflow } from '../tavern-plugin/lib/domain/conversation-deletion.js'
import { createGameFootprint } from '../tavern-plugin/lib/domain/game-footprint.js'
import { installHostSessionPatch } from '../tavern-plugin/lib/domain/host-session-patch.js'
import { acquireHostSession, holdHostSessionStop, releaseHostSessions } from '../tavern-plugin/lib/host/sessions.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { createBackgroundNativeRuntime } from './fixtures/background-native-runtime.mjs'

const bootModule = process.env.DSH_BOOT_MODULE
const version = bootModule && createRequire(bootModule)('@deepseek-ai/dsh-app-boot/package.json').version
const supported = /^0\.4\.1-alpha\.[12]$/.test(version)
const options = { skip: !supported, timeout: 30000 }
const sessionId = 'scene-parent'
const input = {
  sessionId, task: 'candidate', persistent: true,
  selection: { provider: 'scene-fixture', model: 'fixture-text' }, tools: [],
}
const message = text => [{ role: 'user', content: [{ type: 'text', text }] }]

async function fixture(t, { hostStopTimeoutMs, wrapHostAgents, ...runtimeOptions } = {}) {
  const runtime = await createBackgroundNativeRuntime(bootModule, {
    workspace: true,
    async setupHost(ctx) {
      const patch = await installHostSessionPatch({
        hostRequire: createRequire(bootModule), persistence: ctx.get('sessionPersistence'),
        query: ctx.get('sessionQuery'), sessionData: ctx.get('sessionData'),
      })
      assert.equal(patch.status, 'ready', patch.reason)
      return () => patch.dispose()
    },
    ...runtimeOptions,
  })
  t.after(() => runtime.dispose())
  const { ctx, root } = runtime
  const registry = ctx.get('workspaceRegistry')
  const persistence = ctx.get('sessionPersistence')
  const sessionHost = {
    sessions: ctx.sessions,
    agents: wrapHostAgents ? wrapHostAgents(ctx.agents) : ctx.agents,
    persistence,
  }
  const warnings = []
  const dataRoot = join(root, 'tavern')
  const store = createProfileDataStore({ dataRoot })
  const chat = { id: 'chat-lifecycle', sessionId, backgroundConfigVersion: 1, conversationFeaturesVersion: 1 }
  await store.writeJson('save.json', chat)
  await store.writeJson('plugin.json', { memory: true })
  await store.writeJson('media.json', { illustration: true })
  const deleted = Promise.withResolvers()
  deleted.promise.catch(() => {})
  let failChildCleanup = false
  const gameFootprint = createGameFootprint({
    dataRoot, sessionsRoot: join(root, 'sessions'),
    getSessionPersistence: () => ({
      stat: id => persistence.stat(id),
      capabilities: () => persistence.capabilities(),
      reserveDeletion: id => {
        if (failChildCleanup) throw new Error('fixture native cleanup failure')
        return persistence.reserveDeletion(id)
      },
    }),
  })
  const workflow = createConversationDeletionWorkflow({
    store, deletedChatIds: new Set(), gameFootprint,
    logger: { warn: (...args) => warnings.push(args.join(' ')) },
    removeCore: () => store.remove('save.json'),
    chats: {
      readLinks: async () => ({ [sessionId]: chat.id }),
      readIndex: async () => ({ chats: [chat] }),
      readSlice: async () => ({ chat: await store.readJson('save.json') }),
      read: () => store.readJson('save.json'),
      inspect: () => ({}),
    },
    sessions: {
      agents: ctx.agents, cancelSettlement: async () => {}, open: (...args) => persistence.open(...args),
      release: async () => {}, notifyRemoved() {},
      async releaseSessions(sessionIds, options) {
        const releaseStop = holdHostSessionStop(sessionHost, sessionIds)
        try {
          const settled = await Promise.allSettled([
            runtime.releaseSessions(sessionIds, options),
            releaseHostSessions(sessionHost, sessionIds, {
              holdUntil: options?.holdUntil,
              ...(hostStopTimeoutMs === undefined ? {} : { timeoutMs: hostStopTimeoutMs }),
            }),
          ])
          const skipFinalSweep = settled[1].status === 'rejected' && settled[1].reason?.code === 'ETIMEDOUT'
          const finalSweep = skipFinalSweep ? [] : await Promise.allSettled([
            releaseHostSessions(
              sessionHost,
              sessionIds,
              hostStopTimeoutMs === undefined ? undefined : { timeoutMs: hostStopTimeoutMs },
            ),
          ])
          const failures = [...settled, ...finalSweep]
            .filter(result => result.status === 'rejected')
            .map(result => result.reason)
          if (failures.length === 1) throw failures[0]
          if (failures.length > 1) throw new AggregateError(failures, '释放已停止会话的句柄失败')
        } finally {
          releaseStop()
        }
      },
      cataloguedChildrenOf: runtime.cataloguedChildrenOf, forgetNativeChildren: runtime.forgetNativeChildren,
    },
    cleanupChatRecords: [() => store.remove('plugin.json'), () => store.remove('media.json')],
  })
  ctx.on('workspace/session-stop', workflow.handleWorkspaceSessionStop)
  ctx.on('workspace/session-unarchiving', ({ sessionId }) =>
    releaseHostSessions(sessionHost, sessionId, { pendingOnly: true, timeoutMs: hostStopTimeoutMs }))
  ctx.on('workspace/session-deleted', async payload => {
    try { await workflow.handleWorkspaceSessionDeleted(payload); deleted.resolve(payload.sessionIds) }
    catch (error) { deleted.reject(error) }
  })
  async function assertSaved() {
    assert.deepEqual(await store.readJson('save.json'), chat)
    assert.deepEqual(await store.readJson('plugin.json'), { memory: true })
    assert.deepEqual(await store.readJson('media.json'), { illustration: true })
  }
  return { runtime, registry, persistence, sessionHost, gameFootprint, assertSaved, deleted: deleted.promise, workflow, store, chat, warnings,
    failCleanup: value => { failChildCleanup = value } }
}

test('native archive drains an active Tavern task and resumes its last completed turn', options, async t => {
  let requestGate
  const started = Promise.withResolvers()
  t.after(() => requestGate?.resolve())
  const fx = await fixture(t, {
    beforeModelRequest: async () => {
      if (requestGate) { started.resolve(); await requestGate.promise }
    },
  })
  const first = await fx.runtime.runBackground({ ...input, messages: message('completed history') })
  requestGate = Promise.withResolvers()
  const interrupted = fx.runtime.runBackground({ ...input, messages: message('interrupted history') })
  const rejection = assert.rejects(interrupted, /后台会话已停止/)
  await started.promise
  const stopping = Promise.withResolvers()
  fx.runtime.ctx.on('workspace/session-stop', () => stopping.resolve())
  const archived = fx.registry.archiveSession(sessionId, { stopActivity: true })
  await stopping.promise
  requestGate.resolve()
  requestGate = null
  await Promise.all([rejection, archived])
  assert.deepEqual(fx.runtime.backgroundLoaded(first.traceSessionId), { agent: false, session: false })
  await fx.assertSaved()

  await fx.registry.unarchiveSession(sessionId)
  const next = await fx.runtime.runBackground({ ...input, messages: message('resumed history') })
  assert.equal(next.traceSessionId, first.traceSessionId)
  const messages = JSON.stringify(fx.runtime.requests.at(-1).messages)
  assert.match(messages, /completed history/)
  assert.match(messages, /resumed history/)
  assert.doesNotMatch(messages, /interrupted history/)
})

test('alpha.2 deletion precondition can decline without authorizing Tavern cleanup', {
  ...options, skip: version !== '0.4.1-alpha.2',
}, async t => {
  const fx = await fixture(t)
  const child = await fx.runtime.runBackground({ ...input, messages: message('keep this game') })
  await fx.runtime.releaseParent()
  let notifications = 0
  fx.runtime.ctx.on('workspace/session-deleted', () => { notifications++ })
  assert.deepEqual(await fx.registry.deleteSession(sessionId, { precondition: async () => false }), [])
  assert.equal(notifications, 0)
  assert.ok(await fx.persistence.stat(sessionId))
  assert.ok(await fx.persistence.stat(child.traceSessionId))
  await fx.assertSaved()
})

test('native permanent deletion waits for a concurrent conversation close and preserves Tavern data', options, async t => {
  const closing = Promise.withResolvers()
  const release = Promise.withResolvers()
  t.after(() => release.resolve())
  let fail = true
  const fx = await fixture(t, {
    wrapAgents: agents => ({
      get: id => agents.get(id),
      async create(args) {
        const handle = await agents.create(args)
        return { agent: handle.agent, async dispose() {
          closing.resolve()
          await release.promise
          if (fail) throw new Error('fixture close failed')
          await handle.dispose()
        } }
      },
    }),
  })
  const conversation = fx.runtime.conversation()
  const child = await fx.runtime.runBackground({ ...input, persistent: false, conversation, messages: message('conversation') })
  const close = assert.rejects(conversation.close(), /fixture close failed/)
  await closing.promise
  await fx.runtime.releaseParent()
  const stopping = Promise.withResolvers()
  fx.runtime.ctx.on('workspace/session-stop', () => stopping.resolve())
  const deletion = fx.registry.deleteSession(sessionId)
  const rejected = assert.rejects(deletion, error => error.name === 'SessionAlreadyOwnedError')
  await stopping.promise
  assert.equal(await Promise.race([
    deletion.then(() => 'finished', () => 'failed'),
    new Promise(resolve => setTimeout(resolve, 30, 'waiting')),
  ]), 'waiting')
  assert.ok(await fx.persistence.stat(sessionId))
  release.resolve()
  await Promise.all([rejected, close])
  await fx.assertSaved()
  assert.ok(await fx.persistence.stat(child.traceSessionId))

  fail = false
  assert.deepEqual(await fx.registry.deleteSession(sessionId), [sessionId, child.traceSessionId])
  await fx.deleted
  await fx.assertSaved()
  await fx.workflow.deleteChat(fx.chat.id)
  for (const key of ['save.json', 'plugin.json', 'media.json']) assert.equal(await fx.store.readJson(key), undefined)
})

test('native deletion queues a late background child and retries a failed cleanup', options, async t => {
  const creating = Promise.withResolvers()
  const create = Promise.withResolvers()
  t.after(() => create.resolve())
  let delayCreation = false
  const fx = await fixture(t, {
    wrapAgents: agents => ({
      get: id => agents.get(id),
      async create(args) {
        if (delayCreation) {
          creating.resolve(args.sessionId)
          await create.promise
        }
        return agents.create(args)
      },
    }),
  })
  const existing = await fx.runtime.runBackground({ ...input, messages: message('existing child') })
  delayCreation = true
  const task = fx.runtime.runBackground({ ...input, persistent: false, messages: message('waiting to create') })
  const stopped = assert.rejects(task, /后台会话已停止/)
  const childId = await creating.promise
  await fx.runtime.releaseParent()
  const stopping = Promise.withResolvers()
  fx.runtime.ctx.on('workspace/session-stop', () => stopping.resolve())
  fx.failCleanup(true)
  const deleting = fx.registry.deleteSession(sessionId)
  await stopping.promise
  create.resolve()
  await stopped
  const removed = [sessionId, existing.traceSessionId]
  assert.deepEqual(await deleting, removed, 'the host froze its set before the child was created')
  assert.deepEqual(await fx.deleted, removed)
  assert.ok(await fx.persistence.stat(childId))
  await fx.assertSaved()

  fx.failCleanup(false)
  assert.equal(await fx.gameFootprint.processDeferredDeletions(), 1)
  assert.equal(await fx.gameFootprint.processDeferredDeletions(), 0)
  assert.equal(await fx.persistence.stat(childId), undefined)
  await fx.assertSaved()
})

test('native deletion removes a child that finishes before the stop dispatch', options, async t => {
  const fx = await fixture(t)
  const existing = await fx.runtime.runBackground({ ...input, messages: message('existing child') })
  const list = fx.persistence.list
  let late
  fx.persistence.list = async function (...args) {
    const snapshot = await list.apply(this, args)
    fx.persistence.list = list
    late = await fx.runtime.runBackground({ ...input, persistent: false, messages: message('late child') })
    await fx.runtime.releaseParent()
    return snapshot
  }
  t.after(() => { fx.persistence.list = list })
  assert.deepEqual(await fx.registry.deleteSession(sessionId), [sessionId, existing.traceSessionId])
  await fx.deleted
  assert.ok(late?.traceSessionId)
  assert.equal(await fx.persistence.stat(late.traceSessionId), undefined)
  await fx.assertSaved()
})

test('native archive actively releases parent and child host leases without blocking unrelated registry writes', options, async t => {
  const otherId = 'other-unrelated-session'
  let childId = ''
  let disposeGate = null
  t.after(() => disposeGate?.resolve())
  const parentDisposeStarted = Promise.withResolvers()
  const childDisposeStarted = Promise.withResolvers()
  const fx = await fixture(t, {
    wrapHostAgents: agents => ({
      get: id => agents.get(id),
      create: (...args) => agents.create(...args),
      async resume(args) {
        const id = args.resumeSessionId
        const handle = await agents.resume(args)
        return {
          agent: handle.agent,
          async dispose() {
            if (id === sessionId) parentDisposeStarted.resolve()
            if (childId && id === childId) childDisposeStarted.resolve()
            if (disposeGate && (id === sessionId || (childId && id === childId))) {
              await disposeGate.promise
            }
            return await handle.dispose()
          },
        }
      },
    }),
  })
  const child = await fx.runtime.runBackground({ ...input, messages: message('child history') })
  childId = child.traceSessionId
  await fx.runtime.releaseParent()
  await fx.runtime.releaseSessions([sessionId])

  const otherHandle = await fx.runtime.ctx.agents.create({
    sessionId: otherId,
    agentOptions: { provider: 'scene-fixture', model: 'fixture-text' },
  })
  await fx.runtime.ctx.sessions.flush(otherHandle.agent.session)
  await otherHandle.dispose()

  // Borrow independent write leases on parent and child without calling lease.dispose().
  const parentLease = await acquireHostSession(fx.sessionHost, sessionId)
  const childLease = await acquireHostSession(fx.sessionHost, childId)
  assert.equal(childLease.agent.session.header?.origin, 'subagent')
  assert.equal(childLease.agent.session.header?.parentSession, sessionId)

  disposeGate = Promise.withResolvers()
  const archived = fx.registry.archiveSession(sessionId, { stopActivity: true })
  await Promise.all([parentDisposeStarted.promise, childDisposeStarted.promise])

  // New borrows of parent and child reject with AbortError during active stop; unrelated borrow succeeds.
  const isStopAbort = error => error?.name === 'AbortError'
  await assert.rejects(acquireHostSession(fx.sessionHost, sessionId), isStopAbort)
  await assert.rejects(acquireHostSession(fx.sessionHost, childId), isStopAbort)
  const otherLease = await acquireHostSession(fx.sessionHost, otherId)
  await otherLease.dispose()

  disposeGate.resolve()
  disposeGate = null
  const otherArchived = fx.registry.archiveSession(otherId)
  await Promise.all([archived, otherArchived])

  // Borrower lease.dispose() calls are idempotent no-ops after stop already disposed the handles.
  await parentLease.dispose()
  await childLease.dispose()

  // Both real JSONL write locks are released immediately after archiveSession resolves.
  for (const id of [sessionId, childId]) {
    const writer = await fx.persistence.open(id, 'write')
    await writer.close()
  }

  // Post-unarchive borrows succeed again, and deleting parent succeeds with zero SessionAlreadyOwnedError.
  await fx.registry.unarchiveSession(sessionId)
  const reopenedParent = await acquireHostSession(fx.sessionHost, sessionId)
  const reopenedChild = await acquireHostSession(fx.sessionHost, childId)
  await reopenedParent.dispose()
  await reopenedChild.dispose()
  assert.deepEqual(await fx.registry.deleteSession(sessionId), [sessionId, childId])
  await fx.deleted
  await fx.assertSaved()
})

test('after a stop timeout unrelated forced archive continues and restore waits for the old writer', options, async t => {
  const otherId = 'other-timeout-session'
  let disposeGate = null
  t.after(() => disposeGate?.resolve())
  const disposeStarted = Promise.withResolvers()
  const disposeFinished = Promise.withResolvers()
  const fx = await fixture(t, {
    hostStopTimeoutMs: 100,
    wrapHostAgents: agents => ({
      get: id => agents.get(id),
      create: (...args) => agents.create(...args),
      async resume(args) {
        const id = args.resumeSessionId
        const handle = await agents.resume(args)
        return {
          agent: handle.agent,
          async dispose() {
            if (id === sessionId) {
              disposeStarted.resolve()
              if (disposeGate) await disposeGate.promise
              try { return await handle.dispose() }
              finally { disposeFinished.resolve() }
            }
            return await handle.dispose()
          },
        }
      },
    }),
  })
  await fx.runtime.ctx.sessions.flush(fx.runtime.ctx.sessions.get(sessionId))
  await fx.runtime.releaseParent()
  assert.ok(await fx.persistence.stat(sessionId))

  const otherHandle = await fx.runtime.ctx.agents.create({
    sessionId: otherId,
    agentOptions: { provider: 'scene-fixture', model: 'fixture-text' },
  })
  await fx.runtime.ctx.sessions.flush(otherHandle.agent.session)
  await otherHandle.dispose()

  const parentLease = await acquireHostSession(fx.sessionHost, sessionId)
  disposeGate = Promise.withResolvers()
  const archived = fx.registry.archiveSession(sessionId, { stopActivity: true })
  await disposeStarted.promise

  // archiveSession resolves after timeoutMs without waiting for the hung handle.dispose().
  await archived
  assert.ok(fx.registry.archivedSessionIds.includes(sessionId))
  assert.equal(fx.warnings.filter(line => line.includes(sessionId) && line.includes('超时')).length, 1)
  await assert.rejects(fx.persistence.open(sessionId, 'write'), { name: 'SessionAlreadyOwnedError' })
  // The host treats a repeated archive as a no-op. Restore is the retry boundary.
  await fx.registry.archiveSession(sessionId, { stopActivity: true })
  const otherLease = await acquireHostSession(fx.sessionHost, otherId)
  await Promise.all([
    fx.registry.archiveSession(otherId, { stopActivity: true }),
    fx.registry.unarchiveSession(otherId),
  ])
  assert.ok(!fx.warnings.some(line => line.includes(otherId)))
  assert.ok(!fx.registry.archivedSessionIds.includes(otherId))
  await otherLease.dispose()
  const otherWriter = await fx.persistence.open(otherId, 'write')
  await otherWriter.close()

  await assert.rejects(fx.registry.unarchiveSession(sessionId), error =>
    error instanceof AggregateError && error.errors.some(cause => cause?.code === 'ETIMEDOUT'))
  assert.ok(fx.registry.archivedSessionIds.includes(sessionId))
  await assert.rejects(acquireHostSession(fx.sessionHost, sessionId), { name: 'AbortError' })

  // Once the slow dispose() settles, the real JSONL write lock is released.
  disposeGate.resolve()
  disposeGate = null
  await disposeFinished.promise
  await fx.registry.unarchiveSession(sessionId)
  assert.ok(!fx.registry.archivedSessionIds.includes(sessionId))
  const reopened = await acquireHostSession(fx.sessionHost, sessionId)
  assert.notEqual(reopened.agent, parentLease.agent)
  await parentLease.dispose()
  await assert.rejects(fx.persistence.open(sessionId, 'write'), { name: 'SessionAlreadyOwnedError' })
  await reopened.dispose()
  const writer = await fx.persistence.open(sessionId, 'write')
  await writer.close()
  await fx.assertSaved()
})

for (const closeWriterBeforeError of [false, true]) {
  test(`restore recovers a late disposal failure with native writer ${closeWriterBeforeError ? 'already closed' : 'still held'}`, options, async t => {
    const firstClose = Promise.withResolvers()
    const closeStarted = Promise.withResolvers()
    const failure = new Error('fixture late close failure')
    let attempts = 0
    let canClose = false
    t.after(() => firstClose.resolve())
    const fx = await fixture(t, {
      hostStopTimeoutMs: 100,
      wrapHostAgents: agents => ({
        get: id => agents.get(id),
        async resume(args) {
          const handle = await agents.resume(args)
          return { agent: handle.agent, async dispose() {
            if (args.resumeSessionId !== sessionId || handle.agent !== oldAgent) return handle.dispose()
            attempts++
            if (attempts === 1) {
              closeStarted.resolve()
              await firstClose.promise
              if (closeWriterBeforeError) await handle.dispose()
              throw failure
            }
            // The native teardown can cache its original rejection even if the
            // writer was successfully released.
            if (closeWriterBeforeError || !canClose) throw failure
            await handle.dispose()
          } }
        },
      }),
    })
    await fx.runtime.ctx.sessions.flush(fx.runtime.ctx.sessions.get(sessionId))
    await fx.runtime.releaseParent()
    const oldLease = await acquireHostSession(fx.sessionHost, sessionId)
    const oldAgent = oldLease.agent
    const archive = fx.registry.archiveSession(sessionId, { stopActivity: true })
    await closeStarted.promise
    await archive
    const oldBorrowerDone = oldLease.dispose()
    firstClose.resolve()
    await oldBorrowerDone
    await assert.rejects(acquireHostSession(fx.sessionHost, sessionId), { name: 'AbortError' })

    if (!closeWriterBeforeError) {
      await assert.rejects(fx.registry.unarchiveSession(sessionId), error =>
        error instanceof AggregateError && error.errors.includes(failure))
      assert.ok(fx.registry.archivedSessionIds.includes(sessionId))
      await assert.rejects(fx.persistence.open(sessionId, 'write'), { name: 'SessionAlreadyOwnedError' })
      canClose = true
    }
    await fx.registry.unarchiveSession(sessionId)
    assert.ok(!fx.registry.archivedSessionIds.includes(sessionId))
    assert.ok(attempts >= 2)
    const fresh = await acquireHostSession(fx.sessionHost, sessionId)
    assert.notEqual(fresh.agent, oldAgent)
    await fresh.dispose()
    const writer = await fx.persistence.open(sessionId, 'write')
    await writer.close()
    await fx.assertSaved()
  })
}
