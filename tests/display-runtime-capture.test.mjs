import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createDisplayRuntimeCapture } from '../tavern-plugin/lib/domain/display-runtime-capture.js'
import { createDisplayRuntimeStore } from '../tavern-plugin/lib/domain/display-runtime-store.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'

async function harness(t) {
  const root = await mkdtemp(join(tmpdir(), 'display-capture-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const records = createChatJournalStore({ dataRoot: root })
  const persistence = createChatPersistence({ store: records })
  await persistence.write({ id: 'chat', sessionId: 'session', mode: 'story',
    backgroundConfigVersion: 1, conversationFeaturesVersion: 1, updatedAt: Date.now(),
    messages: Array.from({ length: 459 }, (_, turn) => ({ role: 'assistant', turn: turn + 1,
      text: `story ${turn}`, variables: { stat_data: { gold: 10, payload: 'history'.repeat(1000) } } })) })
  const hooks = { beforePatch: async () => {} }
  const displayRuntimeStore = createDisplayRuntimeStore({ store: createProfileDataStore({ dataRoot: root }) })
  const capture = createDisplayRuntimeCapture({
    chatForSession: () => persistence.read('chat'), readSessionMap: async () => ({ session: 'chat' }),
    chatPersistence: persistence, displayRuntimeStore,
    patchChat: async (...args) => { await hooks.beforePatch(); return persistence.patch(...args) }
  })
  return { records, persistence, capture, hooks, root, displayRuntimeStore }
}

test('concurrent panels survive CAS retries, preserve valid undo and replay from disk', async t => {
  const { capture, persistence, records, root } = await harness(t)
  await persistence.update('chat', chat => {
    chat.rollbackUndo = { ready: true, storageRevision: chat._storageRevision + 1 }
    return chat
  })
  const before = await records.read('chat')
  await Promise.all([
    capture('session', 459, 0, { dom: 'first', panelId: 'one' }),
    capture('session', 459, 1, { dom: 'second', panelId: 'two' })
  ])
  const saved = await createChatJournalStore({ dataRoot: root }).read('chat')
  assert.equal(saved.messages[458].displayRuntime.frames.length, 2)
  assert.equal(saved.rollbackUndo.storageRevision, saved._storageRevision)
  assert.equal(saved.updatedAt, before.updatedAt)
  assert.equal(saved.messages[458].variables.stat_data.gold, 10)
})

test('rollback during capture cannot recreate the removed turn', async t => {
  const { capture, persistence, records, hooks } = await harness(t)
  let raced = false
  hooks.beforePatch = async () => {
    if (raced) return
    raced = true
    await persistence.update('chat', chat => { chat.messages.pop(); return chat })
  }
  await assert.rejects(capture('session', 459, 0, { dom: 'old turn' }), /不存在第 459/)
  const saved = await records.read('chat')
  assert.equal(saved.messages.length, 458)
  assert.equal(saved.messages[457].displayRuntime, undefined)
})

import { createDisplayRuntimeCoalescer } from '../tavern-plugin/lib/domain/display-runtime-coalescer.js'

test('frame runtime reports are coalesced; first capture, errors and layout save at once', async () => {
  let clock = 0
  const timers = []
  const writes = []
  const coalescer = createDisplayRuntimeCoalescer({ intervalMs: 15000, now: () => clock,
    setTimer: (fn, ms) => { timers.push({ fn, at: clock + ms }); return timers.length }, clearTimer: () => {},
    write: async (sessionId, turn, partIndex, runtime) => { writes.push(runtime.dom); return { captured: true } } })
  const report = (dom, extra = {}) => coalescer.capture('s', 3, 0, { panelId: 'status', dom, ...extra })
  assert.equal((await report('a')).captured, true)
  clock = 1000; assert.equal((await report('b')).deferred, true)
  clock = 2000; assert.equal((await report('c')).deferred, true)
  clock = 3000; assert.equal((await report('d', { errors: [{ kind: 'error', message: 'boom' }] })).captured, true)
  clock = 4000; await report('e', { errors: [{ kind: 'error', message: 'boom' }] })
  assert.deepEqual(writes, ['a', 'd'])
  // One trailing write carries only the latest deferred report.
  clock = 18000; for (const timer of timers.splice(0)) timer.fn()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(writes, ['a', 'd', 'e'])
  clock = 40000; assert.equal((await report('f', { errors: [{ kind: 'error', message: 'boom' }] })).captured, true)
})

test('captureDisplayRuntime passes narrow returnProjection to patchChat', async () => {
  const seenMeta = []
  const capture = createDisplayRuntimeCapture({
    readSessionMap: async () => ({ s: 'c' }),
    chatPersistence: {
      readDisplayRuntimeState: async () => ({
        id: 'c',
        sessionId: 's',
        mode: 'story',
        _storageRevision: 3,
        updatedAt: 1000,
        backgroundConfigVersion: 1,
        conversationFeaturesVersion: 1,
        messageIndex: 0,
        displayRuntime: null
      })
    },
    chatForSession: async () => { throw new Error('should not read full chat') },
    displayRuntimeStore: {
      read: async () => ({ frames: [] }),
      mergeFrame: async () => {}
    },
    patchChat: async (_id, _rev, _changes, meta) => {
      seenMeta.push(meta)
      return { id: 'c', _storageRevision: 4 }
    }
  })
  const res = await capture('s', 1, 0, { captureKind: 'status-bar', errors: [] })
  assert.equal(res.captured, true)
  assert.equal(seenMeta.length, 1)
  assert.deepEqual(seenMeta[0].returnProjection, ['id', '_storageRevision'])
})
