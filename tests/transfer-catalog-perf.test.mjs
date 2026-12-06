import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createTransferLogs } from '../tavern-plugin/lib/domain/transfer-logs.js'
import { readZipEntries, writeZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'
import { createTransferHandlers } from '../tavern-plugin/lib/rpc/transfer.js'

test('getTransferCatalog 服务端 single-flight 合并并发请求并共享单次 listTavernSessions', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'transfer-catalog-sf-'))
  t.after(() => rm(root, { recursive: true, force: true }))

  let listSessionsCalls = 0
  let summaryCalls = 0

  const handlers = createTransferHandlers({
    dataRoot: root,
    TAVERN_PACKAGE_VERSION: '3.3.0',
    fileResources: {
      absolute: rel => path.join(root, rel),
      async list() { return [] },
      async readText() { return undefined }
    },
    worldBooks: { async catalog() { return { standalone: [] } } },
    presetLibrary: { async catalog() { return { presets: [] } } },
    promptDocuments: { export: () => ({ name: '默认', prompts: {} }) },
    userPreferenceProfile: { async read() { return { profiles: [] } } },
    regexManager: { async read() { return { global: [] } } },
    async readTavernSettings() { return {} },
    async listTavernSessions() {
      listSessionsCalls += 1
      await new Promise(resolve => setTimeout(resolve, 25))
      return [
        { id: 'chat-1', sessionId: 'sess-1', title: '测试局', cardName: '示范卡', mode: 'story', requestMode: 'tavern' }
      ]
    },
    chatPersistence: {
      async readRecentSummaries() {
        summaryCalls += 1
        return { revision: 2, from: 0, messageCount: 2, messages: [{ role: 'user' }, { role: 'assistant' }] }
      },
      async readSlice(chatId) {
        return { chat: { id: chatId }, messageCount: 2 }
      }
    },
    async readChat() {
      throw new Error('getTransferCatalog 不应调用全量 readChat')
    },
    userPluginInstaller: { pluginsDir: path.join(root, 'plugins'), async list() { return [] } },
    pluginDataStore: {},
    tavernSkills: { async list() { return [] } },
    async exportTavernLogs() { return { filename: 'diag.zip', base64: '' } }
  })

  const [first, second] = await Promise.all([
    handlers.getTransferCatalog(),
    handlers.getTransferCatalog()
  ])

  assert.equal(listSessionsCalls, 1, 'chats/logs 并行拉取及双发 getTransferCatalog 应共享同一次 listTavernSessions')
  assert.equal(summaryCalls, 1)
  const chatPart = first.parts.find(part => part.kind === 'chats')
  assert.deepEqual(chatPart.items, [{ key: 'chat-1', title: '测试局', meta: '1 轮 · 示范卡', bytes: 0 }])
  assert.deepEqual(second, first)
})

test('transfer-logs 多会话导出时对相同的全局 update/diagnostics.json 自动去重，单会话导出保持原样', async () => {
  const repeatedUpdateJson = JSON.stringify({
    version: 1,
    records: Array.from({ length: 80 }, (_, idx) => ({ seq: idx, message: 'update-record-payload-' + idx }))
  })
  function makeDiagZip(sessionName) {
    return writeZipEntries([
      { path: 'session.jsonl', content: `{"session":"${sessionName}"}\n` },
      { path: 'update/diagnostics.json', content: repeatedUpdateJson }
    ])
  }

  const logs = createTransferLogs({
    async listSessions() {
      return [
        { sessionId: 'sess-1', title: '对话一', mode: 'story', requestMode: 'tavern' },
        { sessionId: 'sess-2', title: '对话二', mode: 'story', requestMode: 'tavern' },
        { sessionId: 'sess-3', title: '对话三', mode: 'story', requestMode: 'tavern' }
      ]
    },
    async exportLogs(sessionId) {
      const zip = makeDiagZip(sessionId)
      return { filename: `diag-${sessionId}.zip`, base64: zip.toString('base64') }
    }
  })

  // 单会话导出：完整保留
  const single = await logs.collect(['sess-1'])
  const singleEntries = readZipEntries(single[0].content)
  assert.equal(singleEntries.get('update/diagnostics.json').toString('utf8'), repeatedUpdateJson)

  // 多会话导出：第 1 份完整保留，第 2、3 份替换为合法精简 JSON Stub
  const multi = await logs.collect(['sess-1', 'sess-2', 'sess-3'])
  const firstEntries = readZipEntries(multi[0].content)
  const secondEntries = readZipEntries(multi[1].content)
  const thirdEntries = readZipEntries(multi[2].content)

  assert.equal(firstEntries.get('update/diagnostics.json').toString('utf8'), repeatedUpdateJson)
  assert.equal(secondEntries.get('session.jsonl').toString('utf8'), '{"session":"sess-2"}\n')
  const secondStub = JSON.parse(secondEntries.get('update/diagnostics.json').toString('utf8'))
  assert.equal(secondStub.version, 1)
  assert.equal(secondStub.deduplicatedFrom, 'diag-sess-1.zip')
  assert.deepEqual(secondStub.records, [])
  assert.ok(multi[1].content.length < multi[0].content.length)
  assert.ok(multi[2].content.length < multi[0].content.length)
  assert.equal(thirdEntries.get('session.jsonl').toString('utf8'), '{"session":"sess-3"}\n')
})

test('开启「对话按最新回复排序」时，导出列表（诊断日志、对话与存档、游玩记忆）按最近对话/活跃时间降序排列', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'transfer-catalog-order-'))
  t.after(() => rm(root, { recursive: true, force: true }))

  let recentReplyFirst = false
  // 模拟 conversationRegistry.list() 默认按 createdAt 降序返回的列表
  const sessions = [
    { id: 'chat-newest-created', chatId: 'chat-newest-created', sessionId: 'sess-newest-created', title: '12/3 分支', cardName: '示范卡', mode: 'story', requestMode: 'dsh', createdAt: 3000, updatedAt: 4000, lastOpenedAt: 4500 },
    { id: 'chat-old-opened', chatId: 'chat-old-opened', sessionId: 'sess-old-opened', title: '11/22 同更晚开', cardName: '示范卡', mode: 'story', requestMode: 'dsh', createdAt: 2000, updatedAt: 6000, lastOpenedAt: 7000 },
    { id: 'chat-old-replied', chatId: 'chat-old-replied', sessionId: 'sess-old-replied', title: '11/22 同更早开', cardName: '示范卡', mode: 'story', requestMode: 'dsh', createdAt: 1000, updatedAt: 6000, lastOpenedAt: 6500 },
    { id: 'chat-most-recent', chatId: 'chat-most-recent', sessionId: 'sess-most-recent', title: '11/22 刚回复', cardName: '示范卡', mode: 'story', requestMode: 'dsh', createdAt: 500, updatedAt: 9000, lastOpenedAt: 9000 }
  ]

  const handlers = createTransferHandlers({
    dataRoot: root,
    TAVERN_PACKAGE_VERSION: '3.5.0',
    fileResources: {
      absolute: rel => path.join(root, rel),
      async list() { return [] },
      async readText() { return undefined }
    },
    worldBooks: { async catalog() { return { standalone: [] } } },
    presetLibrary: { async catalog() { return { presets: [] } } },
    promptDocuments: { export: () => ({ name: '默认', prompts: {} }) },
    userPreferenceProfile: { async read() { return { profiles: [] } } },
    regexManager: { async read() { return { global: [] } } },
    async readTavernSettings() { return { recentReplyFirst } },
    async listTavernSessions() { return sessions },
    chatPersistence: {
      async readRecentSummaries() {
        return { revision: 1, from: 0, messageCount: 2, messages: [{ role: 'user' }, { role: 'assistant' }] }
      },
      async readSlice(chatId) {
        return { chat: { id: chatId }, messageCount: 2 }
      }
    },
    profileData: {
      async readJson(rel) {
        const match = /^worldbook-recalls\/([^/]+)\/index\.json$/.exec(rel)
        if (!match) return null
        return { version: 1, records: [{ operationId: 'op1', turn: 1, path: `worldbook-recalls/${match[1]}/op1.json` }] }
      },
      async size() { return 128 }
    },
    async readChat() { throw new Error('不应调用全量 readChat') },
    userPluginInstaller: { pluginsDir: path.join(root, 'plugins'), async list() { return [] } },
    pluginDataStore: {},
    tavernSkills: { async list() { return [] } },
    async exportTavernLogs() { return { filename: 'diag.zip', base64: '' } }
  })

  // 关闭时保持创建时间顺序
  const createdCatalog = await handlers.getTransferCatalog()
  const createdExpected = ['12/3 分支', '11/22 同更晚开', '11/22 同更早开', '11/22 刚回复']
  assert.deepEqual(createdCatalog.parts.find(p => p.kind === 'logs').items.map(i => i.title), createdExpected)
  assert.deepEqual(createdCatalog.parts.find(p => p.kind === 'chats').items.map(i => i.title), createdExpected)
  assert.deepEqual(createdCatalog.parts.find(p => p.kind === 'memory').items.map(i => i.title), createdExpected)

  // 开启后按 updatedAt 降序，同 updatedAt 按 lastOpenedAt 降序，再按 createdAt 降序
  recentReplyFirst = true
  const recentCatalog = await handlers.getTransferCatalog()
  const recentExpected = ['11/22 刚回复', '11/22 同更晚开', '11/22 同更早开', '12/3 分支']
  assert.deepEqual(recentCatalog.parts.find(p => p.kind === 'logs').items.map(i => i.title), recentExpected)
  assert.deepEqual(recentCatalog.parts.find(p => p.kind === 'chats').items.map(i => i.title), recentExpected)
  assert.deepEqual(recentCatalog.parts.find(p => p.kind === 'memory').items.map(i => i.title), recentExpected)
})
