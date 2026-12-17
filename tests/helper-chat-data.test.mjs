import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHelperChatDataHost } from './fixtures/helper-chat-data-host.mjs'
import { helperHostHarness } from './fixtures/helper-host-harness.mjs'
import { readRowsAt } from '../tavern-plugin/lib/domain/bounded-history.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createHelperHistoryAccess } from '../tavern-plugin/lib/domain/helper-history-access.js'
import { createTavernScriptHostAdapter } from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'

const tick = () => new Promise(resolve => setImmediate(resolve))
async function fixture(t) { const host = await createHelperChatDataHost(); t.after(host.cleanup); return host }

test('独立插件并发合并，同一字段冲突时消息和元数据一起回滚', async t => {
  const host = await fixture(t), a = await host.connect(), b = await host.connect()
  a.api.chat[0].database = { n: 1 }; a.api.chatMetadata.database = { n: 1 }
  b.api.chat[0].phone = { n: 2 }; b.api.chatMetadata.phone = { n: 2 }
  await Promise.all([a.api.saveChat(), b.api.saveChat()])
  const saved = await host.persistence.read('audit')
  assert.deepEqual(saved.messages[0].tavernPluginData, { database: { n: 1 }, phone: { n: 2 } })
  assert.deepEqual(saved.tavernPluginMetadata, { database: { n: 1 }, phone: { n: 2 } })
  const old = await host.connect(), winner = await host.connect()
  winner.api.chat[0].phone.n = 3
  await winner.api.saveChat()
  old.api.chat[0].phone.n = 4; old.api.chatMetadata.mustNotSave = 1
  await assert.rejects(old.api.saveChat(), /其他操作修改/)
  assert.equal(old.api.chat[0].phone.n, 4, '失败保留本地编辑')
  const actual = await host.persistence.read('audit')
  assert.equal(actual.messages[0].tavernPluginData.phone.n, 3)
  assert.equal(actual.tavernPluginMetadata.mustNotSave, undefined)
})

test('旧式变量保存拒绝并发冲突和已推进的历史，元数据也不部分保存', async t => {
  const host = await fixture(t), stale = await host.connect()
  stale.api.chat[0].variables[0].hp = 8
  stale.api.chatMetadata.marker = true
  await host.persistence.update('audit', chat => { chat.messages[0].variables[0].hp=9; return chat })
  await assert.rejects(stale.api.saveChat(), /其他操作修改/)
  const newer = await host.connect()
  newer.api.chat[0].variables[0].hp=10
  await host.persistence.update('audit', chat => { chat.messages.push({...chat.messages[0],id:'next',turn:2});return chat })
  await assert.rejects(newer.api.saveChat(), /历史|版本/)
  const saved=await host.open().read('audit')
  assert.equal(saved.messages[0].variables[0].hp,9)
  assert.equal(saved.tavernPluginMetadata,undefined)
})

test('windowed history evicts read-only floors, with writable ordinary chat references on demand', () => {
  const count = 120, reads = []
  const floor = id => ({message_id: id, role: 'assistant', message: 'm' + id, swipes_data: [{hp: id}], variables: {hp: id}})
  const context = (chatId, revision) => ({
    chatId, lifecycleRevision: 1, stateRevision: revision, messageWindowLength: count,
    messages: [floor(count - 1)], historyAccess: {token: chatId + revision, revision, messageCount: count}
  })
  const run = helperHostHarness(context('a', 1), {XMLHttpRequest: class {
    open(_method, url) { this.url = new URL(url) }
    send() {
      const id = Number(this.url.searchParams.get('from')), token = this.url.searchParams.get('cap')
      reads.push([token, id])
      this.status = 200
      this.responseText = JSON.stringify({revision: Number(token.at(-1)), messages: [floor(id)]})
    }
  }})
  const {window} = run
  const api = window.SillyTavern.getContext()
  assert.equal(window.getChatMessages(-1)[0].message, 'm119')
  for (let id = 0; id <= 32; id++) assert.equal(window.getChatMessages(id)[0].message, 'm' + id)
  assert.equal(window.getVariables({type: 'message', message_id: 32}).hp, 32)
  assert.equal(reads.length, 33)
  assert.equal(window.getChatMessages(0)[0].message, 'm0')
  assert.equal(reads.length, 34)
  const chat = api.chat
  assert.ok(Array.isArray(chat))
  assert.equal(chat.length, count)
  assert.equal(Object.keys(chat).length, count)
  assert.equal(Reflect.ownKeys(chat).at(-1), 'length')
  assert.equal(typeof Object.getOwnPropertyDescriptor(chat, '0').set, 'function')
  assert.equal(reads.length, 34, 'array reflection does not read message bodies')
  chat[12] = undefined
  assert.equal(chat[12], undefined)
  const source = api.chat[13]
  chat[13] = undefined
  chat[13] = source
  assert.equal(chat[13], source)
  const row = chat[0]
  row.plugin = {saved: false}
  assert.equal(chat.at(0), row)
  assert.equal(chat.slice(0, 1)[0], row)
  assert.deepEqual(structuredClone(chat)[0].plugin, {saved: false})
  const afterClone = reads.slice(34).map(([, id]) => id)
  assert.deepEqual(afterClone.filter(id => id >= 33), Array.from({length: count - 34}, (_, i) => i + 33))
  assert.equal(afterClone.includes(12), false, 'cloning a replaced entry does not fetch its stored row')
  run.receive({type: 'dsh-tavern-helper-context', context: context('a', 2)})
  assert.equal(chat[0], row)
  assert.equal(row.plugin.saved, false)
  assert.equal(window.getChatMessages(0)[0].message, 'm0')
  assert.deepEqual(reads.at(-1), ['a2', 0])
  run.receive({type: 'dsh-tavern-helper-context', context: context('b', 2)})
  assert.equal(chat[0], row)
  assert.notEqual(api.chat, chat)
  assert.equal(api.chat[0].plugin, undefined)
  assert.deepEqual(reads.at(-1), ['b2', 0])
})

test('a native point save retries CAS using just its floor and rejects competing edits to the same field', async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'chat-point-save-'))
  const store = createChatJournalStore({ dataRoot, newConversations: true, conversationFormat: 3 })
  t.after(async () => { await store.closeAll(); await rm(dataRoot, {recursive: true, force: true}) })
  const persistence = createChatPersistence({store}), id = 'chat', floor = 3
  const initial = await persistence.write({
    id, sessionId: id, mode: 'story', tavernHelperLifecycleRevision: 2,
    messages: Array.from({length: 120}, (_, i) => ({role: 'assistant', turn: i + 1, text: 'body'}))
  })
  const base = initial._storageRevision
  const access = createHelperHistoryAccess({})
  const reads = [], attempts = []
  const adapter = createTavernScriptHostAdapter({
    resolveChat() { assert.fail('a native point save must not resolve a full Chat') },
    writeChat() { assert.fail('a native point save must use a CAS patch') },
    readCard: async () => ({}),
    resolveChatSlice(sessionId, indices, fields) {
      reads.push(['head', indices])
      return persistence.readSlice(sessionId, indices, fields)
    },
    resolveChatSliceAt(sessionId, revision, indices, fields) {
      reads.push([revision, indices])
      return readRowsAt(persistence.readWindow, sessionId, revision, indices, fields)
    },
    async patchChat(chatId, revision, changes, metadata) {
      attempts.push(revision)
      if (attempts.length === 1) await persistence.patch(chatId, revision, [
        {op: 'set', path: ['messages', floor, 'tavernPluginData'], value: {concurrent: 1}}
      ], {returnProjection: ['_storageRevision']})
      return persistence.patch(chatId, revision, changes, metadata)
    },
    issueHelperHistoryAccess: access.issue, hasScripts: async () => true, worldBooks: {}, scriptDispatch: {}
  })
  const request = data => ({chatId: id, lifecycleRevision: 2, messages: [{message_id: floor, stateRevision: base, data}]})
  const result = await adapter.saveChatData(id, request({ours: 2}), 1)
  assert.deepEqual(attempts, [base, base + 1])
  assert.deepEqual(reads, [['head', [floor]], ['head', [floor]], [base, [floor]]])
  assert.deepEqual(result.contextDelta.message.pluginData, {concurrent: 1, ours: 2})
  assert.equal(result.contextDelta.historyAccess.messageCount, 120)
  await assert.rejects(adapter.saveChatData(id, request({ours: 3}), 1), /其他操作修改/)
  assert.equal(attempts.length, 2)
  const saved = await persistence.readSlice(id, [floor], ['_storageRevision'])
  assert.deepEqual(saved.chat.messages[0].tavernPluginData, {concurrent: 1, ours: 2})
})
