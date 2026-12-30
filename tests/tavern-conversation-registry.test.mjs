import assert from 'node:assert/strict'
import test from 'node:test'
import { createTavernConversationRegistry } from '../tavern-plugin/lib/domain/tavern-conversation-registry.js'
import { createConversationIndexStore } from '../tavern-plugin/lib/domain/conversation-index.js'
import { bindPlayerInbox } from '../tavern-plugin/lib/hooks/turn-lifecycle.js'

function memoryStore(seed = {}) {
  let links = structuredClone(seed.links || {})
  let index = structuredClone(seed.index || { chats: [] })
  const chats = new Map(Object.entries(structuredClone(seed.chats || {})))
  const failures = seed.failures || {}
  let chatReads = 0
  let linkUpdates = 0
  return {
    adapter: {
      async readLinks() { return structuredClone(links) },
      async updateLinks(updater) {
        linkUpdates += 1
        const result = await updater(structuredClone(links))
        if (result !== undefined) links = structuredClone(result)
      },
      async readIndex() { return structuredClone(index) },
      async updateIndex(updater) { const next = await updater(await this.readIndex()); if (next !== undefined) await this.writeIndex(next); return next },
      async writeIndex(value) {
        if (failures.writeIndex) throw new Error(failures.writeIndex)
        index = structuredClone(value)
      },
      async readChat(id) {
        chatReads += 1
        if (failures.readChat) throw new Error(failures.readChat)
        return chats.has(id) ? structuredClone(chats.get(id)) : undefined
      },
      async writeChat(chat) { chats.set(chat.id, structuredClone(chat)) },
      async removeChat(id) { chats.delete(id) }
    },
    snapshot() { return { links: structuredClone(links), index: structuredClone(index), chats: Object.fromEntries(chats), chatReads } },
    counts() { return { linkUpdates } }
  }
}

test('发布、换绑完成即保护已有游玩 Agent 的队列，无需等首次输入或提示词组装', async () => {
  const store = memoryStore()
  const agents = new Map(['first', 'next', 'card', 'worker'].map(id => [
    id, { inbox: { hasPending: false }, cancel: (_, options) => options },
  ]))
  const registry = createTavernConversationRegistry({
    store: store.adapter,
    onSessionBound: chat => bindPlayerInbox(chat, agents, id => id === 'worker'),
  })
  const dispose = id => agents.get(id).cancel({ kind: 'disposed' }, { keepInbox: false }).keepInbox
  const game = { id: 'game', sessionId: 'first', mode: 'story', messages: [] }
  await registry.publish(game)
  assert.equal(dispose('first'), true)
  assert.equal(agents.get('first').cancel({ kind: 'user' }), undefined)
  assert.equal(dispose('next'), false)
  const next = { ...game, sessionId: 'next', mode: 'script' }
  await store.adapter.writeChat(next)
  await registry.rebindSession(next, 'first', 'next')
  assert.equal(dispose('next'), true)
  await registry.publish({ ...game, id: 'card', sessionId: 'card', mode: 'card' })
  await registry.publish({ ...game, id: 'worker', sessionId: 'worker' })
  assert.equal(dispose('card'), false)
  assert.equal(dispose('worker'), false)
})

test('canonical recovery requires a live Chat and a proven retired link when the Chat is already linked', async () => {
  const rotated = { id: 'game', sessionId: 'next', retiredForegroundOwner: 'game', retiredForegroundSessionIds: ['retired'], messages: [] }
  const other = { id: 'other', sessionId: 'other-live', messages: [] }
  const store = memoryStore({ links: { retired: 'game', gameAlias: 'game', otherAlias: 'other', 'other-live': 'other' },
    index: { chats: [{ id: 'game', sessionId: 'before-index-sync' }] }, chats: { game: rotated, other } })
  const registry = createTavernConversationRegistry({ store: store.adapter })
  assert.equal(await registry.resolve('next'), undefined)
  await registry.sync(rotated)
  assert.equal(await registry.resolve('retired'), undefined)
  assert.equal((await registry.resolve('next'))?.id, 'game', 'a previously cached miss must notice the canonical session in the updated index')
  assert.equal((await registry.resolve('gameAlias'))?.id, 'game')
  assert.equal((await registry.resolve('other-live'))?.id, 'other')
  assert.deepEqual(store.snapshot().links, { next: 'game', gameAlias: 'game', otherAlias: 'other', 'other-live': 'other' })

  for (const id of ['other-live', 'otherAlias']) {
    const changedGame = { ...rotated, sessionId: id }
    await store.adapter.writeChat(changedGame)
    await registry.sync(changedGame)
    assert.equal((await registry.resolve(id))?.id, 'other')
    await assert.rejects(registry.rebindSession(changedGame, 'next', id), /已绑定其他对话/)
    assert.equal(store.snapshot().links[id], 'other')
  }
  await registry.sync({ ...rotated, sessionId: 'bogus-index-target' })
  assert.equal(await registry.resolve('bogus-index-target'), undefined)
  assert.equal(store.snapshot().links['bogus-index-target'], undefined)
})

test('rebind keeps the title synchronized by another registry with the same on-disk index', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createProfileDataStore } = await import('../tavern-plugin/lib/profile-data-store.js')
  const dataRoot = await mkdtemp(join(tmpdir(), 'tavern-rebind-index-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const data = createProfileDataStore({ dataRoot })
  const diskIndex = createConversationIndexStore({ dataRoot, store: data })
  const chat = { id: 'game', sessionId: 'previous', title: 'old title', _storageRevision: 1, updatedAt: 1, messages: [],
    timeline: { participants: { background: { sessionId: 'historic-worker' } } } }
  const store = {
    ...diskIndex,
    readChat: id => data.readJson(`chats/${id}.json`),
    writeChat: value => data.writeJson(`chats/${value.id}.json`, value),
    removeChat: id => data.remove(`chats/${id}.json`)
  }
  const other = createTavernConversationRegistry({ store })
  await other.publish(chat)
  const rotated = { ...chat, sessionId: 'next', _storageRevision: 2, timeline: { participants: {} } }
  await store.writeChat(rotated)
  const reachedIndex = Promise.withResolvers(), continueRebind = Promise.withResolvers()
  const registry = createTavernConversationRegistry({ store: { ...store, async updateIndex(mutate) {
    reachedIndex.resolve()
    await continueRebind.promise
    return diskIndex.updateIndex(mutate)
  } } })
  const rebinding = registry.rebindSession(rotated, 'previous', 'next')
  await reachedIndex.promise
  try {
    const renamed = { ...rotated, title: 'new title', _storageRevision: 3 }
    await store.writeChat(renamed)
    await other.sync(renamed)
  } finally { continueRebind.resolve() }
  await rebinding
  const [row] = await registry.list()
  assert.equal(row.title, 'new title')
  assert.deepEqual(row.backgroundHistoryIds, ['historic-worker'])
  assert.equal((await diskIndex.readIndex()).chats[0].sessionId, 'next')
})

test('后台轮换写入轻量索引，恢复旧后台后重新成为当前，列表不加载历史', async () => {
  const store = memoryStore({ links: { front: 'game' } })
  const registry = createTavernConversationRegistry({ store: store.adapter })
  const chat = { id: 'game', messages: [], timeline: { participants: { background: { sessionId: 'old' } } } }
  await registry.sync(chat)
  chat.timeline.participants.background.sessionId = 'new'
  await registry.sync(chat)
  assert.deepEqual((await registry.list())[0].backgroundHistoryIds, ['old'])
  chat.timeline.participants.background.sessionId = 'old'
  await registry.sync(chat)
  const row = (await registry.list())[0]
  assert.equal(row.backgroundSessionId, 'old')
  assert.deepEqual(row.backgroundHistoryIds, ['new'])
  assert.equal(store.snapshot().chatReads, 0)
})

test('会话索引复用磁盘快照，调用方修改和其他写入都能正确隔离', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createProfileDataStore } = await import('../tavern-plugin/lib/profile-data-store.js')
  const dataRoot = await mkdtemp(join(tmpdir(), 'tavern-conversation-index-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const data = createProfileDataStore({ dataRoot })
  const reads = []
  const indexStore = createConversationIndexStore({ dataRoot, store: {
    ...data, async readJson(file) { reads.push(file); return data.readJson(file) },
  } })

  assert.deepEqual(await indexStore.readIndex(), { cards: [], chats: [] })
  await indexStore.writeIndex({ legacy: true, cards: [{ id: 'card' }], chats: [{ id: 'a' }] })
  const view = await indexStore.readIndex()
  view.cards.length = 0
  view.chats.push({ id: 'temporary' })
  view.legacy = false
  assert.deepEqual(await indexStore.readIndex(), { legacy: true, cards: [{ id: 'card' }], chats: [{ id: 'a' }] })
  await indexStore.updateIndex(current => ({ ...current, chats: [{ id: 'b' }] }))
  assert.deepEqual((await indexStore.readIndex()).chats, [{ id: 'b' }])
  assert.deepEqual(reads, ['index.json'])
  await data.updateJson('index.json', current => ({ ...current, chats: [{ id: 'external' }] }))
  assert.deepEqual((await indexStore.readIndex()).chats, [{ id: 'external' }])

  await data.writeJson('sessions.json', { front: 'a' })
  const links = await indexStore.readLinks()
  links.front = 'temporary'
  assert.deepEqual(await indexStore.readLinks(), { front: 'a' })
  await indexStore.updateLinks(current => ({ ...current, other: 'b' }))
  assert.deepEqual(await indexStore.readLinks(), { front: 'a', other: 'b' })
  assert.deepEqual(reads, ['index.json', 'index.json', 'sessions.json'])
  await data.remove('sessions.json')
  assert.equal(await indexStore.readLinks(), undefined)
})

test('共享磁盘索引的并发发布、同步、打开和删除保留各自改动', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createProfileDataStore } = await import('../tavern-plugin/lib/profile-data-store.js')
  const root = await mkdtemp(join(tmpdir(), 'tavern-registry-race-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const data = createProfileDataStore({ dataRoot: root })
  let racing = true, reads = 0, release
  const readBarrier = new Promise(resolve => { release = resolve })
  const store = {
    readLinks: () => data.readJson('sessions.json'),
    updateLinks: fn => data.updateJson('sessions.json', fn),
    async readIndex() {
      const value = await data.readJson('index.json') || { chats: [] }
      // The old read/overwrite implementation deterministically loses a row.
      if (racing) { if (++reads === 2) release(); await readBarrier }
      return value
    },
    writeIndex: value => data.writeJson('index.json', value),
    updateIndex: fn => data.updateJson('index.json', fn),
    readChat: id => data.readJson('chats/' + id + '.json'),
    writeChat: chat => data.writeJson('chats/' + chat.id + '.json', chat),
    removeChat: id => data.remove('chats/' + id + '.json')
  }
  // Two instances must share the storage transaction, not just an instance lock.
  const first = createTavernConversationRegistry({ store })
  const second = createTavernConversationRegistry({ store })
  const chat = id => ({ id, sessionId: 'session-' + id, title: id, createdAt: 1, updatedAt: 1 })
  await data.writeJson('index.json', { cards: ['kept'], custom: true, chats: [] })
  await Promise.all([first.publish(chat('a')), second.publish(chat('b'))])
  racing = false
  assert.deepEqual((await first.list()).map(row => row.chatId).sort(), ['a', 'b'])
  await first.publish(chat('removed'))
  await Promise.all([
    first.sync({ ...chat('a'), title: 'updated', updatedAt: 2 }),
    second.touch('session-b', 100),
    first.remove('removed'),
    second.publish(chat('c'))
  ])
  const index = await data.readJson('index.json')
  assert.deepEqual(index.chats.map(row => row.id).sort(), ['a', 'b', 'c'])
  assert.equal(index.chats.find(row => row.id === 'a').title, 'updated')
  assert.equal(index.chats.find(row => row.id === 'b').lastOpenedAt, 100)
  assert.deepEqual(index.cards, ['kept'])
  assert.equal(index.custom, true)
  assert.equal(await store.readChat('removed'), undefined)
  assert.deepEqual(Object.keys(await store.readLinks()).sort(), ['session-a', 'session-b', 'session-c'])
})

test('磁盘上有、索引里没有的存档会重新登记，已登记和已关联的不受影响（#251）', async function () {
  const store = memoryStore({
    index: { schemaVersion: 2, cards: [], chats: [{ id: 'chat-new', cardName: '新', mode: 'story' }] },
    links: { 'session-new': 'chat-new', 'session-taken': 'chat-new' },
    chats: {
      'chat-new': { id: 'chat-new', sessionId: 'session-new', cardName: '新', updatedAt: 30 },
      'chat-lost': { id: 'chat-lost', sessionId: 'session-lost', cardName: '旧', title: '旧存档', mode: 'story', createdAt: 10, updatedAt: 20 },
      'chat-taken': { id: 'chat-taken', sessionId: 'session-taken', cardName: '别名', updatedAt: 5 },
    }
  })
  const registry = createTavernConversationRegistry({ store: store.adapter })
  assert.deepEqual(await registry.recoverUnlisted(['chat-new', 'chat-lost', 'chat-taken', 'chat-gone']), ['chat-lost', 'chat-taken'])
  const { index, links } = store.snapshot()
  assert.deepEqual(index.chats.map(row => row.id), ['chat-new', 'chat-lost', 'chat-taken'])
  assert.equal(index.schemaVersion, 2)
  assert.equal(index.chats[1].title, '旧存档')
  assert.equal(links['session-lost'], 'chat-lost')
  assert.equal(links['session-taken'], 'chat-new', 'an existing link is never overwritten')
  assert.deepEqual(await registry.recoverUnlisted(['chat-new', 'chat-lost']), [], 'a second pass changes nothing')
})

test('unchanged sync hits read-only fast path without acquiring updateIndex lock', async () => {
  let index = { cards: [], chats: [] }
  let updateCalls = 0
  const chat = { id: 'c1', sessionId: 's1', cardPath: 'cards/a.png', cardName: 'A', title: 'Game', mode: 'story', createdAt: 10, updatedAt: 20 }
  const registry = createTavernConversationRegistry({
    store: {
      readLinks: async () => ({ s1: 'c1' }),
      updateLinks: async () => {},
      readIndex: async () => structuredClone(index),
      updateIndex: async fn => {
        updateCalls += 1
        const next = await fn(structuredClone(index))
        if (next) index = next
        return index
      },
      readChat: async () => chat,
      writeChat: async () => {},
      removeChat: async () => {}
    }
  })
  await registry.sync(chat)
  assert.equal(updateCalls, 1)
  await registry.sync(chat, { metadataOnly: true })
  assert.equal(updateCalls, 1, 'unchanged metadataOnly sync must skip updateIndex')
  await registry.sync({ ...chat, title: 'Renamed', updatedAt: 30 }, { metadataOnly: true })
  assert.equal(updateCalls, 2, 'changed summary still writes through updateIndex')
  assert.equal(index.chats[0].title, 'Renamed')
})

test('metadataOnly sync with knownIndex avoids re-reading index from disk when summary is unchanged', async () => {
  let readIndexCalls = 0
  let updateCalls = 0
  const chat = { id: 'c1', sessionId: 's1', cardPath: 'cards/a.png', cardName: 'A', title: 'Game', mode: 'story', createdAt: 10, updatedAt: 20 }
  let index = { chats: [] }
  const registry = createTavernConversationRegistry({
    store: {
      readLinks: async () => ({ s1: 'c1' }),
      updateLinks: async () => {},
      readIndex: async () => { readIndexCalls += 1; return structuredClone(index) },
      updateIndex: async fn => {
        updateCalls += 1
        const next = await fn(structuredClone(index))
        if (next) index = next
        return index
      },
      readChat: async () => chat,
      writeChat: async () => {},
      removeChat: async () => {}
    }
  })
  await registry.sync(chat)
  readIndexCalls = 0
  await registry.sync(chat, { metadataOnly: true, knownIndex: index })
  assert.equal(readIndexCalls, 0, 'knownIndex fast path must not re-read index')
  assert.equal(updateCalls, 1, 'unchanged summary must not acquire updateIndex')
})
