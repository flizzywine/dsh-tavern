import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createConversationDeletion, createConversationDeletionWorkflow } from '../tavern-plugin/lib/domain/conversation-deletion.js'
import { createGameFootprint } from '../tavern-plugin/lib/domain/game-footprint.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { createTavernConversationRegistry } from '../tavern-plugin/lib/domain/tavern-conversation-registry.js'

async function temporaryStore(t) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'tavern-chat-deletion-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  return createProfileDataStore({ dataRoot })
}

async function setup(t, { projection = true } = {}) {
  const events = []
  const store = await temporaryStore(t)
  const deletedChatIds = new Set()
  const workers = new Map(['a', 'background'].map(id => [id, { cancel: () => events.push('cancel:' + id), whenIdle: async () => events.push('idle:' + id) }]))
  const gameFootprint = {
    async describeMany(chats, { ownsSession }) {
      events.push('describe:' + chats.map(chat => chat.id).join(','))
      const chat = chats[0]
      assert.equal(await ownsSession('borrowed', chat), false)
      assert.equal(await ownsSession('owned', chat), true)
      assert.equal(await ownsSession('owned-retired', chat), projection)
      return chats.map(chat => ({ foregroundSessionId: chat.sessionId, items: [
        { category: 'log', path: 'log-' + chat.id },
        { category: 'subsession', sessionId: 'background', path: 'live' },
        { category: 'subsession', sessionId: 'gone', path: 'gone-' + chat.id },
      ] }))
    },
    removeLeftovers: async footprint => { events.push('cleanup:' + footprint.items.map(item => item.path).join(',')); return { failures: [] } },
    deferSessionDeletion: async items => { events.push('defer:' + items.map(item => item.path).join(',')) }
  }
  const backgroundAgentRunner = { releaseFor: async id => { events.push('release:' + id) } }
  // Deletion reads a header projection, not the whole save: a play save's preset
  // snapshot and foreground frames must never be materialized just to stop a session.
  const api = createConversationDeletionWorkflow({
    store, deletedChatIds, gameFootprint,
    removeCore: async id => {
      events.push('remove:' + id)
      if (id === 'bad') throw new Error('disk error')
      return { deleted: true }
    },
    chats: {
      async read(id) { events.push('whole:' + id); return { id, sessionId: id } },
      async readIndex() { events.push('index'); return { chats: [{ id: 'another-game', backgroundSessionId: 'borrowed' }] } },
      async readSlice(id, indices, fields) {
        assert.deepEqual(indices, [])
        events.push('project:' + id + ':' + fields.join(','))
        if (!projection) return { chat: { id, sessionId: id, messages: [] } }
        return { chat: { id, sessionId: id, backgroundConfigVersion: 1, conversationFeaturesVersion: 1,
          retiredForegroundSessionIds: [id + '-old'], messages: [] } }
      },
      inspect: () => ({ participants: { worker: { sessionId: 'background' } } }),
    },
    sessions: {
      agents: workers,
      async open(id) {
        assert.ok(['owned', 'owned-retired'].includes(id))
        return { header: { parentSession: id === 'owned' ? 'a' : 'a-old' }, close: async () => { events.push('closed:' + id) } }
      },
      async cancelSettlement(id) { events.push('settlement:' + id) },
      notifyRemoved: id => events.push('removed:' + id),
      async release(id) {
        events.push('forget:' + id)
        await backgroundAgentRunner.releaseFor(id)
        events.push('profile-remove:writing-preparation/' + id)
      },
    },
    cleanupChatRecords: [async id => { events.push('media:' + id) }],
  })
  return { ...api, events }
}
test('batch deletion stops foreground and background before removing, deduplicates, and continues after a failure', async t => {
  const api = await setup(t)
  const result = await api.deleteChats(['a', 'bad', 'a', 'c'])
  assert.deepEqual(result.results, [{ chatId: 'a', ok: true }, { chatId: 'bad', ok: false, error: 'disk error' }, { chatId: 'c', ok: true }])
  assert.ok(api.events.indexOf('idle:a') < api.events.indexOf('remove:a'))
  assert.ok(api.events.indexOf('idle:background') < api.events.indexOf('remove:a'))
  assert.ok(api.events.indexOf('idle:background') < api.events.indexOf('describe:a,bad,c'))
  assert.equal(api.events.filter(event => event === 'index').length, 1)
  assert.ok(api.events.includes('closed:owned'))
  assert.deepEqual(await api.loadPending(), ['bad'])
  assert.ok(!api.events.some(event => event.startsWith('whole:')), 'current saves only read the deletion header')
  // Leftovers go only after the save is removed; a session DSH still holds live stays archived.
  assert.ok(api.events.indexOf('remove:a') < api.events.indexOf('release:a'))
  assert.ok(api.events.includes('cleanup:log-a,gone-a'))
  assert.ok(api.events.includes('defer:live'), '仍被 DSH 持有的会话下次启动时再删')
  assert.ok(api.events.includes('forget:a'), '已删局的调用诊断不再写回')
  assert.ok(api.events.includes('profile-remove:writing-preparation/a'), '清理写作准备绑定')
  assert.ok(api.events.includes('media:a') && api.events.includes('removed:a'), '清理插件媒体并通知插件')
  assert.ok(!api.events.includes('removed:bad'), '删除失败的局不通知')
  assert.equal(api.isSessionDeleted('a'), true)
  assert.equal(api.isSessionDeleted('bad'), false)
  assert.ok(!api.events.some(event => event.startsWith('cleanup:log-bad')))
})

test('prepare-only stops workers on legacy saves and leaves the deletion journal empty', async t => {
  const api = await setup(t, { projection: false })
  assert.deepEqual(await api.deleteChats(['a', 'a'], true), { results: [{ chatId: 'a', ok: true }] })
  assert.equal(api.events.filter(event => event === 'whole:a').length, 1)
  assert.ok(api.events.includes('idle:a'))
  assert.ok(!api.events.includes('remove:a'))
  assert.deepEqual(await api.loadPending(), [])
})

test('索引写入在删档后失败，重启后仍能清理映射和原存档的残留', async t => {
  const store = await temporaryStore(t)
  const chat = { id: 'chat-a', sessionId: 'session-a', cardName: '测试卡', messages: [] }
  await store.writeJson('save.json', chat)
  await store.writeJson('index.json', { chats: [chat] })
  await store.writeJson('links.json', { 'session-a': chat.id })
  await store.writeJson('leftover.json', { sessionId: chat.sessionId })
  let failIndex = true
  const footprint = { chatId: chat.id, foregroundSessionId: chat.sessionId, items: [{ path: 'leftover.json' }] }
  function reopen() {
    const deletedChatIds = new Set()
    const registry = createTavernConversationRegistry({
      isDeleted: id => deletedChatIds.has(id),
      store: {
        readLinks: () => store.readJson('links.json'),
        updateLinks: update => store.updateJson('links.json', update),
        readIndex: () => store.readJson('index.json'),
        updateIndex: async update => {
          if (failIndex) throw new Error('index write failed')
          return await store.updateJson('index.json', update)
        },
        readChat: () => store.readJson('save.json'),
        writeChat: value => store.writeJson('save.json', value),
        removeChat: () => store.remove('save.json')
      }
    })
    const deletion = createConversationDeletion({
      store, deletedChatIds, removeCore: registry.remove,
      cleanup: async (id, plan) => {
        assert.equal(id, chat.id)
        assert.deepEqual(plan, footprint)
        await store.remove(plan.items[0].path)
      }
    })
    return { deletion, registry, deletedChatIds }
  }
  const first = reopen()
  await assert.rejects(first.deletion.remove(chat.id, footprint), /index write failed/)
  assert.equal(await store.readJson('save.json'), undefined)
  assert.deepEqual(await first.registry.links(), { 'session-a': chat.id })
  assert.deepEqual(await first.deletion.pendingIds(), [chat.id])

  failIndex = false
  const restarted = reopen()
  const pending = await restarted.deletion.pendingIds()
  for (const id of pending) restarted.deletedChatIds.add(id)
  await restarted.deletion.resumePending(pending)
  assert.deepEqual(await restarted.registry.links(), {})
  assert.deepEqual(await restarted.registry.list(), [])
  assert.equal(await store.readJson('leftover.json'), undefined)
  assert.deepEqual(await restarted.deletion.pendingIds(), [])
  await restarted.registry.sync(chat)
  assert.deepEqual((await store.readJson('index.json')).chats, [])
})

test('主存档删除后残留清理失败，保留清理计划供重试', async t => {
  const store = await temporaryStore(t)
  const deletedChatIds = new Set()
  const footprint = { foregroundSessionId: 'session-a', items: [{ path: 'leftover.json' }] }
  const warnings = []
  let failCleanup = true
  const deletion = createConversationDeletion({
    store, deletedChatIds, removeCore: async () => ({ deleted: true }),
    cleanup: async (_id, plan) => {
      assert.deepEqual(plan, footprint)
      if (failCleanup) throw new Error('cleanup failed')
    },
    logger: { warn: (...args) => warnings.push(args.join(' ')) }
  })
  assert.deepEqual(await deletion.remove('chat-a', footprint), { deleted: true })
  assert.deepEqual(await deletion.pendingIds(), ['chat-a'])
  assert.match(warnings[0], /cleanup failed/)
  failCleanup = false
  await deletion.remove('chat-a')
  assert.deepEqual(await deletion.pendingIds(), [])
})

test('清理计划写入失败时保留存档，并发重试只删除一次', async t => {
  const store = await temporaryStore(t)
  const deletedChatIds = new Set()
  let canWrite = false
  let removals = 0
  const deletion = createConversationDeletion({
    store: {
      ...store,
      updateJson: async (...args) => {
        if (!canWrite) throw new Error('journal write failed')
        return await store.updateJson(...args)
      }
    },
    deletedChatIds,
    removeCore: async () => { removals++; return { deleted: true } },
    cleanup: async () => {}
  })
  await assert.rejects(deletion.remove('chat-a'), /journal write failed/)
  assert.equal(removals, 0)
  assert.equal(deletedChatIds.has('chat-a'), false)
  canWrite = true
  await Promise.all([deletion.remove('chat-a'), deletion.remove('chat-a')])
  assert.equal(removals, 1)
  assert.deepEqual(await deletion.pendingIds(), [])
})

const sha = value => createHash('sha256').update(value).digest('hex')
const exists = target => access(target).then(() => true, () => false)

async function createNativeDeleteFixture(t, { failSaveReads = false } = {}) {
  const profile = await mkdtemp(join(tmpdir(), 'tavern-native-session-deleted-'))
  t.after(() => rm(profile, { recursive: true, force: true }))
  const dataRoot = join(profile, 'data')
  const sessionsRoot = join(profile, 'sessions')
  await mkdir(dataRoot, { recursive: true })
  const store = createProfileDataStore({ dataRoot })
  const deletedChatIds = new Set()
  const warnings = []
  const events = []
  const registry = createTavernConversationRegistry({
    isDeleted: id => deletedChatIds.has(id),
    store: {
      readLinks: () => store.readJson('sessions.json'),
      updateLinks: update => store.updateJson('sessions.json', update),
      readIndex: () => store.readJson('chats.json'),
      updateIndex: update => store.updateJson('chats.json', update),
      readChat: id => store.readJson('chats/' + id + '.json'),
      readChatSlice: async id => {
        const chat = await store.readJson('chats/' + id + '.json')
        return chat ? { chat } : undefined
      },
      writeChat: value => store.writeJson('chats/' + value.id + '.json', value),
      removeChat: id => store.remove('chats/' + id + '.json'),
    },
  })
  const gameFootprint = createGameFootprint({
    dataRoot,
    sessionsRoot,
    getSessionPersistence: () => ({
      capabilities: () => ({ delete: true }),
      reserveDeletion: async () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) },
      stat: async () => undefined,
    }),
  })
  const workflow = createConversationDeletionWorkflow({
    store,
    deletedChatIds,
    removeCore: async id => {
      events.push('removeCore:' + id)
      return await registry.remove(id)
    },
    gameFootprint,
    chats: {
      read: id => {
        if (failSaveReads) throw new Error('save read failed')
        return store.readJson('chats/' + id + '.json')
      },
      readSlice: async id => {
        if (failSaveReads) throw new Error('header read failed')
        const chat = await store.readJson('chats/' + id + '.json')
        return chat ? { chat } : undefined
      },
      readIndex: async () => (await store.readJson('chats.json')) || { chats: [] },
      readLinks: () => registry.links(),
      inspect: ({ chat }) => ({ participants: chat?.timeline?.participants || {} }),
    },
    sessions: {
      // Simulate DSH already releasing agents and deleting native session logs before workspace/session-deleted fires.
      agents: new Map(),
      open: async id => { throw Object.assign(new Error('ENOENT: ' + id), { code: 'ENOENT' }) },
      cancelBackgroundWork: id => { events.push('cancelBackgroundWork:' + id) },
      cancelSettlement: async id => { events.push('cancelSettlement:' + id) },
      releaseSessions: async ids => { events.push('releaseSessions:' + ids.join(',')) },
      notifyRemoved: id => { events.push('notifyRemoved:' + id) },
      release: async id => { events.push('release:' + id) },
    },
    cleanupChatRecords: [
      async id => { events.push('pluginMedia:' + id); await store.remove('plugin-media/' + id + '.json') },
      async id => { events.push('pluginData:' + id); await store.remove('plugin-data/' + id + '.json') },
    ],
    logger: { warn: (...args) => warnings.push(args.join(' ')) },
  })
  const putFile = async (relative, content = '{}') => {
    const full = join(dataRoot, relative)
    await mkdir(dirname(full), { recursive: true })
    await writeFile(full, content)
    return full
  }
  return { profile, dataRoot, sessionsRoot, store, registry, workflow, deletedChatIds, warnings, events, putFile }
}

test('native delete notifications preserve a Tavern save until it is deleted in Tavern', async t => {
  const fx = await createNativeDeleteFixture(t)
  const chat = { id: 'chat-alpha', sessionId: 'sess-alpha', backgroundConfigVersion: 1, conversationFeaturesVersion: 1 }
  await fx.registry.publish(chat)
  const media = await fx.putFile('plugin-media/chat-alpha.json')
  const data = await fx.putFile('plugin-data/chat-alpha.json')
  const scene = await fx.putFile('scene-images/' + sha(chat.id) + '/plans.json')
  const event = { sessionIds: ['sess-alpha', 'sess-alpha-bg'] }
  await fx.workflow.handleWorkspaceSessionDeleted(event)
  assert.deepEqual(await fx.store.readJson('chats/chat-alpha.json'), chat)
  assert.equal(fx.workflow.isSessionDeleted('sess-alpha'), false)
  assert.equal(fx.events.length, 0)
  for (const file of [media, data, scene]) assert.equal(await exists(file), true)

  // A late duplicate for the original session has no authority over a new binding.
  const rebound = { ...chat, sessionId: 'sess-new' }
  await fx.registry.publish(rebound)
  await Promise.all([fx.workflow.handleWorkspaceSessionDeleted(event), fx.workflow.handleWorkspaceSessionDeleted(event)])
  assert.deepEqual(await fx.store.readJson('chats/chat-alpha.json'), rebound)
  assert.deepEqual(await fx.workflow.loadPending(), [])

  // The normal Tavern path remains available even after the native log is gone.
  assert.deepEqual(await fx.workflow.deleteChat(chat.id), { deleted: true })
  assert.equal(fx.workflow.isSessionDeleted('sess-new'), true)
  assert.equal(await fx.store.readJson('chats/chat-alpha.json'), undefined)
  for (const file of [media, data, scene]) assert.equal(await exists(file), false)
  await fx.workflow.handleWorkspaceSessionDeleted({ sessionIds: ['sess-new'] })
  assert.deepEqual(fx.events.filter(event => event.startsWith('removeCore:')), ['removeCore:chat-alpha'])
})

test('Tavern deletion preserves a save when its header and full read fail', async t => {
  const { workflow, store, registry } = await createNativeDeleteFixture(t, { failSaveReads: true })
  const chat = { id: 'chat-err', sessionId: 'sess-err', backgroundConfigVersion: 1, conversationFeaturesVersion: 1 }
  await registry.publish(chat)
  await workflow.handleWorkspaceSessionDeleted({ sessionIds: ['sess-err'] })
  await assert.rejects(workflow.deleteChat(chat.id), /save read failed/)
  assert.deepEqual(await store.readJson('chats/chat-err.json'), chat)
  assert.deepEqual(await workflow.loadPending(), [])
})

test('workspace/session-stop cancels active work and releases handles without deleting Tavern chat data (archive-with-stop and delete prelude)', async t => {
  const fx = await createNativeDeleteFixture(t)
  const chatA = {
    id: 'chat-stop-a',
    sessionId: 'sess-stop-a',
    cardName: 'StopA',
    backgroundConfigVersion: 1,
    conversationFeaturesVersion: 1,
    timeline: { participants: { background: { sessionId: 'sess-stop-a-bg' } } },
    messages: [],
  }
  await fx.registry.publish(chatA)
  await fx.store.writeJson('plugin-data/chat-stop-a.json', { keep: true })

  // 1. Archive-with-stop emits workspace/session-stop([foregroundId]) without workspace/session-deleted.
  const archiveStop = await fx.workflow.handleWorkspaceSessionStop({ sessionId: 'sess-stop-a' })
  assert.deepEqual(archiveStop, { stoppedChatIds: ['chat-stop-a'] })
  assert.equal(fx.warnings.length, 0)
  assert.ok(fx.events.includes('cancelBackgroundWork:sess-stop-a'))
  assert.ok(fx.events.includes('cancelSettlement:chat-stop-a'))
  assert.ok(fx.events.includes('releaseSessions:sess-stop-a'))
  // Crucially, NOTHING is deleted and session is NOT marked deleted!
  assert.equal(fx.workflow.isSessionDeleted('sess-stop-a'), false)
  assert.ok(await fx.store.readJson('chats/chat-stop-a.json'), 'archive stop must keep Tavern chat intact')
  assert.ok(await fx.store.readJson('plugin-data/chat-stop-a.json'), 'archive stop must keep plugin data intact')
  assert.equal(fx.events.some(e => e.startsWith('removeCore:') || e.startsWith('notifyRemoved:') || e.startsWith('release:')), false)

  // 2. Stopping only a background subagent id releases that handle without cancelling foreground settlement.
  fx.events.length = 0
  const subStop = await fx.workflow.handleWorkspaceSessionStop({ sessionIds: ['sess-stop-a-bg'] })
  assert.deepEqual(subStop, { stoppedChatIds: [] })
  assert.deepEqual(fx.events, ['releaseSessions:sess-stop-a-bg'])

  // 3. Subsequent deleteSession sequence (session-stop -> session-deleted) cleans up cleanly.
  fx.events.length = 0
  await fx.workflow.handleWorkspaceSessionStop({ sessionIds: ['sess-stop-a', 'sess-stop-a-bg'] })
  assert.ok(fx.events.includes('releaseSessions:sess-stop-a,sess-stop-a-bg'))
  await fx.workflow.handleWorkspaceSessionDeleted({ sessionIds: ['sess-stop-a', 'sess-stop-a-bg'] })
  assert.equal(fx.workflow.isSessionDeleted('sess-stop-a'), false)
  assert.deepEqual(await fx.store.readJson('chats/chat-stop-a.json'), chatA)
})

test('workspace/session-stop catches and logs errors without rejecting and still releases handles', async t => {
  const store = await temporaryStore(t)
  const warnings = []
  const released = []
  const workflow = createConversationDeletionWorkflow({
    store,
    deletedChatIds: new Set(),
    removeCore: async () => ({ deleted: true }),
    gameFootprint: { describeMany: async () => [], removeLeftovers: async () => ({ failures: [] }), deferSessionDeletion: async () => {} },
    chats: {
      readLinks: async () => { throw new Error('stop links boom') },
      readIndex: async () => ({ chats: [] }),
      readSlice: async () => undefined,
      read: async () => undefined,
      inspect: () => ({ participants: {} }),
    },
    sessions: {
      agents: new Map(),
      open: async () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) },
      cancelSettlement: async () => {},
      releaseSessions: async ids => { released.push(...ids) },
      notifyRemoved: () => {},
      release: async () => {},
    },
    cleanupChatRecords: [],
    logger: { warn: (...args) => warnings.push(args.join(' ')) },
  })

  assert.deepEqual(await workflow.handleWorkspaceSessionStop(null), { stoppedChatIds: [] })
  assert.deepEqual(await workflow.handleWorkspaceSessionStop({ sessionIds: ['sess-1', 'bg-1'] }), { stoppedChatIds: [] })
  assert.ok(warnings.some(msg => /stop links boom/.test(msg)))
  assert.deepEqual(released, ['sess-1', 'bg-1'], 'releaseSessions still runs even if reading chat links fails')
})
