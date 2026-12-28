import test from 'node:test'
import assert from 'node:assert/strict'
import { createConversationHandlers } from '../tavern-plugin/lib/rpc/conversations.js'
import { createTavernConversationRegistry } from '../tavern-plugin/lib/domain/tavern-conversation-registry.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createChatWrites } from '../tavern-plugin/lib/domain/chat-writes.js'

function createFixture(initialChat = {}) {
  const chats = new Map()
  const seed = {
    id: 'chat-1',
    sessionId: 'session-1',
    cardPath: 'cards/hero.png',
    cardName: '示例角色',
    title: '初始标题',
    mode: 'story',
    messages: [{ role: 'assistant', text: '开场白', greeting: true }],
    createdAt: 1000,
    updatedAt: 2000,
    lastOpenedAt: 2000,
    ...initialChat,
  }
  chats.set(seed.id, structuredClone(seed))
  let index = { chats: [{ id: seed.id, sessionId: seed.sessionId, cardPath: seed.cardPath, cardName: seed.cardName, title: seed.title, mode: seed.mode, createdAt: seed.createdAt, updatedAt: seed.updatedAt, lastOpenedAt: seed.lastOpenedAt }] }
  const links = { [seed.sessionId]: seed.id }
  let clock = 5000
  const templateSyncCalls = []
  const compactionCalls = []

  const persistence = createChatPersistence({
    now: () => ++clock,
    store: {
      read: async id => structuredClone(chats.get(id)),
      update: async (id, mutate) => {
        const next = await mutate(chats.has(id) ? structuredClone(chats.get(id)) : undefined)
        if (next !== undefined) chats.set(id, structuredClone(next))
        return structuredClone(chats.get(id))
      },
      remove: async id => { chats.delete(id) },
    },
  })

  const store = {
    readLinks: async () => structuredClone(links),
    updateLinks: async () => {},
    readIndex: async () => structuredClone(index),
    updateIndex: async updater => {
      const next = await updater(structuredClone(index))
      if (next !== undefined) index = structuredClone(next)
      return next
    },
    readChat: id => persistence.read(id),
    writeChat: (chat, meta) => persistence.write(chat, meta),
    removeChat: id => persistence.remove(id),
  }

  const registry = createTavernConversationRegistry({ store })
  const writes = createChatWrites({
    persistence,
    isDeleted: () => false,
    candidatesChanged: () => {},
    syncSummary: async (chat, options) => { await registry.sync(chat, options) },
    publish: () => {},
    syncTemplates: (chat, metadata) => { templateSyncCalls.push({ id: chat.id, source: metadata?.source }) },
    queueCompaction: sessionId => { compactionCalls.push(sessionId) },
  })

  const handlers = createConversationHandlers({
    chatForSession: id => registry.resolve(id),
    updateChat: writes.update,
    conversationRegistry: registry,
    str: value => String(value ?? ''),
  })

  return {
    handlers,
    registry,
    persistence,
    writes,
    store,
    chat: (id = seed.id) => structuredClone(chats.get(id)),
    index: () => structuredClone(index),
    templateSyncCalls,
    compactionCalls,
  }
}

test('旧会话默认未收藏，收藏与取消收藏持久化到存档和索引且不改 updatedAt', async () => {
  const f = createFixture()

  // 旧数据无 favorite 字段，向后兼容默认为未收藏
  const before = await f.registry.list()
  assert.equal(before.length, 1)
  assert.equal(before[0].favorite, undefined)
  assert.equal(before[0].updatedAt, 2000)

  // 收藏
  const fav = await f.handlers.setConversationFavorite({ sessionId: 'session-1', favorite: true })
  assert.deepEqual(fav, { favorite: true })
  assert.equal(f.chat().favorite, true)
  assert.equal(f.chat().updatedAt, 2000)
  assert.equal(f.templateSyncCalls.length, 0)
  assert.equal(f.compactionCalls.length, 0)

  const listedFav = await f.registry.list()
  assert.equal(listedFav[0].favorite, true)
  assert.equal(listedFav[0].updatedAt, 2000)

  // 重命名保留收藏状态
  await f.handlers.renameConversation({ sessionId: 'session-1', title: '重命名后' })
  assert.equal(f.chat().title, '重命名后')
  assert.equal(f.chat().favorite, true)
  assert.equal((await f.registry.list())[0].favorite, true)

  // 取消收藏
  const unfav = await f.handlers.setConversationFavorite({ sessionId: 'session-1', favorite: false })
  assert.deepEqual(unfav, { favorite: false })
  assert.equal(Object.hasOwn(f.chat(), 'favorite'), false)
  assert.equal((await f.registry.list())[0].favorite, undefined)
})

test('收藏和取消收藏只更新摘要元数据，不扫描正文生成缺失的预览', async () => {
  const f = createFixture()
  for (const favorite of [true, false]) {
    await f.handlers.setConversationFavorite({ sessionId: 'session-1', favorite })
    const [summary] = f.index().chats
    assert.equal(Boolean(summary.favorite), favorite)
    assert.equal(summary.preview, undefined)
  }
})

test('收藏状态在重新加载、未登记恢复与头部投影更新后保持不丢失', async () => {
  const f = createFixture({ favorite: true })
  await f.registry.sync(f.chat())
  assert.equal((await f.registry.list())[0].favorite, true)

  // 模拟索引丢失后从磁盘重新登记
  await f.store.updateIndex(() => ({ chats: [] }))
  const recovered = await f.registry.recoverUnlisted(['chat-1'])
  assert.deepEqual(recovered, ['chat-1'])
  assert.equal((await f.registry.list())[0].favorite, true)

  // 模拟并发正文写入（patch / update）后收藏状态不丢失
  await f.writes.update('chat-1', current => ({
    ...current,
    messages: [...current.messages, { role: 'user', text: '继续对话' }],
  }), { source: 'test.reply' })
  assert.equal(f.chat().favorite, true)
  assert.equal((await f.registry.list())[0].favorite, true)
})

test('未绑定 Tavern 对话的会话切换收藏状态时报错', async () => {
  const f = createFixture()
  await assert.rejects(
    () => f.handlers.setConversationFavorite({ sessionId: 'missing-session', favorite: true }),
    /当前会话没有绑定 Tavern 对话/
  )
})
