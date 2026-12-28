import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createDirectorGuideQueues, inspectGuideQueue } from '../tavern-plugin/lib/domain/director-guide-queue.js'
import { createPluginData } from '../tavern-plugin/lib/domain/plugin-data.js'
import { createPluginTurnReader } from '../tavern-plugin/lib/domain/plugin-turns.js'
import { registerRunningUserPlugin } from '../tavern-plugin/lib/domain/user-plugins.js'
import { createPluginApiBridge } from '../tavern-plugin/lib/host/plugin-api-bridge.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { registerDirectorGuideTools } from '../tavern-plugin/lib/tools/director-guide.js'
import { apply, name } from '../tavern-plugin/packages/dsh-tavern-story-director/lib/index.js'

async function fixture(t) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'tavern-shared-guides-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const open = () => createChatPersistence({ store: createChatJournalStore({ dataRoot }) })
  const persistence = open()
  const game = { chatId: 'chat', sessionId: 'game' }
  const initial = await persistence.write({ id: game.chatId, sessionId: game.sessionId,
    messages: [{ role: 'assistant', turn: 1, text: '开场', greeting: true }] })
  const data = createPluginData({ store: createProfileDataStore({ dataRoot }) })
  await data.saveGame({ chatId: game.chatId, owner: name, data: {
    model: { provider: 'test', model: 'director' }, queue: { afterTurn: 1, items: ['旧条目'] }
  } })
  let beforeWrite
  const queues = createDirectorGuideQueues({
    headerForSession: async id => id === game.sessionId ? initial : null,
    pluginData: data, isGenerating: () => false,
    async updateChat(...args) {
      const interleave = beforeWrite
      beforeWrite = null
      await interleave?.()
      return persistence.update(...args)
    }
  })
  async function getGuideQueue() {
    const chat = await persistence.readReadOnly(game.chatId)
    return inspectGuideQueue(chat, await queues.read(chat))
  }
  const tools = new Map()
  registerDirectorGuideTools({
    chatForSession: async () => ({ mode: 'card' }), resolveLinkedPlayChat: async () => game,
    getGuideQueue, editGuideQueue: queues.edit, tools: { register: tool => tools.set(tool.name, tool) }
  })
  async function workbench(args) {
    const result = await tools.get('tavern_set_guide').execute(args, {})
    assert.equal(result.ok, true, result.text)
  }
  t.after(registerRunningUserPlugin(name, { runtimeName: name, origin: 'global' }))
  const { pluginApi } = createPluginApiBridge({
    ctx: { get() {} }, dataRoot, backgroundTools: [], presetLibrary: {}, playWorldbooks: {},
    pluginTurns: createPluginTurnReader({
      sessionState: id => id === game.sessionId ? persistence.readSessionState(game.chatId) : null,
      header: () => persistence.readReadOnly(game.chatId),
      sceneState: (_id, turns) => persistence.readSceneImageState(game.chatId, { turns })
    }),
    taskStateReader: { forSession: async () => null }, agentRegistry: new Map(),
    pluginData: data, getGuideQueue, setGuideQueue: queues.set, editGuideQueue: queues.edit
  })
  function director(runTask) {
    const handlers = new Map()
    const tavern = Object.assign(Object.create(pluginApi.service), {
      ctx: { fiber: { name } }, handle: (key, handler) => handlers.set(key, handler),
      member() {}, guideSource() {}, onTimelineChanged() {}, async publishState() {},
      async getHistory() { return [{ turn: 1, text: '开场' }] },
      runTask
    })
    apply({ tavern, effect() {} })
    return (action, args) => handlers.get(name + '/' + action)({ gameId: game.sessionId, ...args })
  }
  return {
    director, workbench, beforeNextWrite(fn) { beforeWrite = fn },
    updateStory: mutate => persistence.update(game.chatId, mutate, { source: 'story' }),
    reopen: () => open().read(game.chatId)
  }
}

test('侧边导演读取后、写入前工作台追加 Guide，两边的追加和旧条目都保留', async t => {
  const f = await fixture(t)
  const call = f.director(async ({ tools }) => {
    const tool = name => tools.find(item => item.name === name)
    const before = await tool('get_guide').execute()
    assert.deepEqual(before.pending.map(row => row.text), ['旧条目'])
    // Pause just before entering the journal, after any reads performed by the tool.
    f.beforeNextWrite(() => f.workbench({ action: 'append', text: '工作台' }))
    const result = await tool('set_guide').execute({ action: 'append', items: ['侧边导演'] })
    assert.equal(result.ok, true)
    assert.deepEqual(result.queue.map(row => row.text), ['旧条目', '工作台', '侧边导演'])
    return { text: '已安排' }
  })
  const state = await call('send', { requestId: 'append', question: '追加一条指引' })
  const saved = await f.reopen()
  assert.deepEqual(saved.directorGuideQueue.pending, ['旧条目', '工作台', '侧边导演'])
  assert.deepEqual(state.guideQueue.pending, saved.directorGuideQueue.pending)
  assert.deepEqual(state.turns.at(-1).appliedQueue, saved.directorGuideQueue.pending)
})

async function removeDuringStoryChange(t, changeStory) {
  const f = await fixture(t)
  await f.workbench({ action: 'replace', items: ['A', 'B'] })
  let result, storyRevision
  const call = f.director(async ({ tools }) => {
    const edit = tools.find(tool => tool.name === 'set_guide')
    // Commit the story after the director's check, before the queue update enters the journal.
    f.beforeNextWrite(async () => {
      const saved = await f.updateStory(chat => {
        changeStory(chat)
        return chat
      })
      storyRevision = saved._storageRevision
    })
    result = await edit.execute({ action: 'remove', position: 1 })
    return { text: '已处理' }
  })
  await assert.rejects(call('send', { requestId: 'remove', question: '删除第一条' }), /剧情已推进/)
  const saved = await f.reopen()
  assert.equal(result.ok, false)
  assert.match(result.error, /剧情已推进/)
  assert.equal(saved._storageRevision, storyRevision)
  return inspectGuideQueue(saved)
}

test('侧边导演删除前正文推进并消费 A，过期删除不会误删 B 或增加存档版本', async t => {
  const queue = await removeDuringStoryChange(t, chat => {
    chat.messages.push({ role: 'user', text: '继续' }, { role: 'assistant', turn: 2, text: '下一轮' })
  })
  assert.deepEqual(queue.used, [{ turn: 2, text: 'A' }])
  assert.deepEqual(queue.pending, ['B'])
})

test('侧边导演删除前同一轮正文被改写，过期删除不会改变队列或增加存档版本', async t => {
  const queue = await removeDuringStoryChange(t, chat => {
    chat.messages[0].text = '另一个开场'
  })
  assert.equal(queue.currentTurn, 1)
  assert.deepEqual(queue.used, [])
  assert.deepEqual(queue.pending, ['A', 'B'])
})

test('工作台清空旧版 Guide 后，重新打开侧边导演不会写回旧队列', async t => {
  const f = await fixture(t)
  await f.workbench({ action: 'replace', items: [] })
  const cleared = await f.reopen()
  assert.deepEqual(cleared.directorGuideQueue.pending, [])
  for (let i = 0; i < 2; i++) {
    const state = await f.director()('state')
    assert.deepEqual(state.guideQueue.pending, [])
    assert.deepEqual(state.guideQueue.used, [])
  }
  const saved = await f.reopen()
  assert.deepEqual(saved.directorGuideQueue, cleared.directorGuideQueue)
  assert.equal(saved._storageRevision, cleared._storageRevision)
})

test('侧边导演的插入、修改、删除和替换与工作台共享同一份 Guide 队列', async t => {
  const f = await fixture(t)
  const call = f.director(async ({ tools }) => {
    const edit = tools.find(tool => tool.name === 'set_guide')
    const invalid = await edit.execute({ action: 'remove', position: 2 })
    assert.equal(invalid.ok, false)
    assert.equal(Object.hasOwn(await f.reopen(), 'directorGuideQueue'), false)
    for (const [args, expected] of [
      [{ action: 'insert', position: 1, items: ['先走访'] }, ['先走访', '旧条目']],
      [{ action: 'update', position: 2, text: '再回家' }, ['先走访', '再回家']],
      [{ action: 'remove', position: 1 }, ['再回家']],
      [{ action: 'replace', items: [] }, []]
    ]) {
      const result = await edit.execute(args)
      assert.equal(result.ok, true)
      assert.deepEqual(result.queue.map(row => row.text), expected)
      assert.deepEqual((await f.reopen()).directorGuideQueue.pending, expected)
    }
    return { text: '已清空' }
  })
  const state = await call('send', { requestId: 'edit', question: '调整指引' })
  assert.deepEqual(state.guideQueue.pending, [])
})
