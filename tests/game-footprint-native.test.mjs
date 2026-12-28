import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { createGameFootprint } from '../tavern-plugin/lib/domain/game-footprint.js'
import { createConversationDeletionWorkflow } from '../tavern-plugin/lib/domain/conversation-deletion.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'

test('real JSONL protects a write handle outside the Agent registry across every deletion path', {
  skip: !process.env.DSH_BOOT_MODULE, timeout: 30000,
}, async t => {
  const bootUrl = pathToFileURL(process.env.DSH_BOOT_MODULE)
  const { boot } = await import(bootUrl.href)
  const hostPackage = name => new URL('../../' + name + '/lib/index.js', bootUrl)
  const { buildSessionHeader } = await import(hostPackage('dsh-session'))
  const root = await mkdtemp(path.join(tmpdir(), 'tavern-delete-native-'))
  const sessionsRoot = path.join(root, 'sessions')
  const dataRoot = path.join(root, 'data')
  const config = path.join(root, 'host.yml')
  await mkdir(dataRoot)
  await writeFile(config, JSON.stringify([
    { id: 'dsh-fs-local', name: hostPackage('dsh-fs-local').href },
    { id: 'jsonl', name: hostPackage('dsh-session-persistence-jsonl').href, config: { root: sessionsRoot, compression: 'none' } },
  ]))
  const ctx = await boot('tavern-delete-native', config)
  try {
    const persistence = ctx.get('sessionPersistence')
    assert.ok(persistence)
    const modern = typeof persistence.reserveDeletion === 'function'
    const footprint = () => createGameFootprint({
      dataRoot, sessionsRoot, getSessionPersistence: () => persistence, allowLegacySessionDeletion: !modern,
    })
    async function stored(id) {
      const header = buildSessionHeader(id, { cwd: root })
      const writer = await persistence.create(header)
      await writer.append([
        { seq: 0, time: Date.now(), type: 'turn/start', data: { turn: 1 } },
        { seq: 1, time: Date.now(), type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
      ])
      await writer.flush()
      const { path: sessionLog } = (await persistence.stat(id)).location ?? persistence.locate(header)
      await access(sessionLog)
      return { writer, sessionLog }
    }
    const store = createProfileDataStore({ dataRoot })
    const agents = new Map()
    const chat = { id: 'chat-permanent', sessionId: 'permanent' }
    let coreRemoved = false
    const permanent = createConversationDeletionWorkflow({
      store, deletedChatIds: new Set(), removeCore: async () => { coreRemoved = true },
      chats: { readSlice: async () => null, read: async () => chat, inspect: () => ({}), readIndex: async () => ({}) },
      sessions: { agents, cancelSettlement: async () => {}, notifyRemoved() {}, release: async () => {} },
      gameFootprint: footprint(), cleanupChatRecords: [], logger: { warn() {} },
    })
    const permanentSession = await stored(chat.sessionId)
    const retired = await stored('retired')
    const deferred = await stored('deferred')
    try {
      const deferredPlan = await footprint().describe({ id: 'chat-deferred', sessionId: 'deferred' })
      await footprint().deferSessionDeletion(deferredPlan.items.filter(item => item.category === 'subsession'))
      if (modern) {
        assert.equal(agents.size, 0)
        assert.deepEqual(persistence.capabilities(), { delete: true })
        await assert.rejects(persistence.reserveDeletion(chat.sessionId))
        assert.deepEqual(await permanent.deleteChat(chat.id), { deleted: true })
        assert.equal(coreRemoved, true)
        await access(permanentSession.sessionLog)
        assert.deepEqual(await footprint().purgeRetiredSessions(['retired']), { removed: [], deferred: ['retired'], missing: [] })
        assert.equal(await footprint().processDeferredDeletions(), 0)
        await access(retired.sessionLog)
        await access(deferred.sessionLog)
      }
    } finally {
      await Promise.all([permanentSession.writer.close(), retired.writer.close(), deferred.writer.close()])
    }
    if (modern) await permanent.resumePending([chat.id])
    else {
      await permanent.deleteChat(chat.id)
      assert.deepEqual(await footprint().purgeRetiredSessions(['retired']), { removed: ['retired'], deferred: [], missing: [] })
    }
    assert.equal(await footprint().processDeferredDeletions(), modern ? 2 : 1)
    for (const id of [chat.sessionId, 'retired', 'deferred']) assert.equal(await persistence.stat(id), undefined)
    assert.deepEqual(await permanent.loadPending(), [])
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

test('real SQLite capability refuses cleanup even when a matching JSONL directory exists', {
  skip: !process.env.DSH_BOOT_MODULE, timeout: 30000,
}, async t => {
  const bootUrl = pathToFileURL(process.env.DSH_BOOT_MODULE)
  const { boot } = await import(bootUrl.href)
  const sqlite = new URL('../../dsh-session-persistence-sqlite/lib/index.js', bootUrl)
  try { await access(sqlite) } catch { t.skip('host lacks SQLite Session persistence'); return }
  const root = await mkdtemp(path.join(tmpdir(), 'tavern-delete-sqlite-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const sessionsRoot = path.join(root, 'sessions')
  const dataRoot = path.join(root, 'data')
  const directory = path.join(sessionsRoot, 'project', 'session-a')
  await mkdir(directory, { recursive: true })
  const log = path.join(directory, 'session.v4.jsonl')
  await writeFile(log, 'existing, preserved JSONL artifact')
  const config = path.join(root, 'host.yml')
  await writeFile(config, JSON.stringify([
    { id: 'sqlite', name: sqlite.href, config: { root: sessionsRoot, compression: 'none' } },
  ]))
  const ctx = await boot('tavern-delete-sqlite', config)
  try {
    const persistence = ctx.get('sessionPersistence')
    assert.ok(persistence)
    const modern = typeof persistence.capabilities === 'function'
    if (modern) {
      assert.deepEqual(persistence.capabilities(), { delete: false })
      await assert.rejects(persistence.reserveDeletion('session-a'), error => error.code === 'SESSION_DELETE_UNSUPPORTED')
    } else {
      assert.equal(typeof persistence.locate, 'undefined')
    }
    const footprint = createGameFootprint({
      dataRoot, sessionsRoot, getSessionPersistence: () => persistence, allowLegacySessionDeletion: !modern,
    })
    const plan = await footprint.describe({ id: 'chat-a', sessionId: 'session-a' })
    assert.match((await footprint.removeLeftovers(plan)).failures[0].error, modern ? /不支持删除/ : /不提供会话删除预约/)
    assert.deepEqual(await footprint.purgeRetiredSessions(['session-a']), { removed: [], deferred: ['session-a'], missing: [] })
    assert.equal(await footprint.processDeferredDeletions(), 0)
    await access(log)
  } finally {
    await ctx.fiber.dispose()
  }
})
