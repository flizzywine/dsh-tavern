import test from 'node:test'
import assert from 'node:assert/strict'

import { createWholeReadGuard } from '../tavern-plugin/lib/domain/whole-read-guard.js'

test('storage reports whole copies and whole rebuilds, not narrow reads of a cached native save', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createChatJournalStore } = await import('../tavern-plugin/lib/domain/chat-journal-store.js')
  const { createChatPersistence } = await import('../tavern-plugin/lib/domain/chat-persistence.js')
  const root = await mkdtemp(join(tmpdir(), 'whole-read-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const reported = []
  const guard = createWholeReadGuard({ mode: 'warn', minFloors: 0, logger: { warn: message => reported.push(message) } })
  const p = createChatPersistence({ store: createChatJournalStore({ dataRoot: root, newConversations: true, wholeReadGuard: guard }) })
  await p.write({ id: 'c', sessionId: 's', mode: 'story', messages: [{ role: 'user', text: 'u' }, { role: 'assistant', text: 'a' }] }, { source: 'create' })
  await p.read('c')
  await guard.scope('结算', async () => {
    await p.readSlice('c', [1], ['mode'])
    await p.readBackgroundConfig('c')
    const revision = (await p.readSlice('c', [])).chat._storageRevision
    await p.patch('c', revision, [{ op: 'set', path: ['messages', 1, 'text'], value: 'b' }], { source: 'test' })
  })
  assert.deepEqual(reported, [])
  await guard.scope('结算', () => p.read('c'))
  assert.equal(reported.length, 1)
})

test('原生尾部追加、整行占位替换与插件任务开关不触发整档物化', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { createChatJournalStore } = await import('../tavern-plugin/lib/domain/chat-journal-store.js')
  const { createChatPersistence } = await import('../tavern-plugin/lib/domain/chat-persistence.js')
  const { createStoryTimeline } = await import('../tavern-plugin/lib/domain/story-timeline.js')
  const { createBackgroundTaskCoordinator } = await import('../tavern-plugin/lib/domain/background-task-coordinator.js')
  const { createTaskStateReader } = await import('../tavern-plugin/lib/domain/task-state-reader.js')
  const root = await mkdtemp(join(tmpdir(), 'whole-read-fast-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const guard = createWholeReadGuard({ mode: 'throw', minFloors: 0 })
  const store = createChatJournalStore({ dataRoot: root, newConversations: true, wholeReadGuard: guard })
  const p = createChatPersistence({ store })
  let ids = 0
  const timeline = createStoryTimeline({ id: prefix => prefix + '-' + (++ids), now: () => 1000 + ids })
  const initial = timeline.apply({
    chat: {
      id: 'c', sessionId: 's', mode: 'story', backgroundConfigVersion: 1, conversationFeaturesVersion: 1,
      messages: [
        { role: 'user', text: '开场', turn: 1 },
        { role: 'assistant', text: '首段', turn: 1, variables: [{ stat_data: { hp: 10 }, schema: { type: 'object' } }] }
      ]
    },
    intent: { kind: 'ensure' }
  }).chat
  await p.write(initial, { source: 'create' })

  // 先预热一次冷读（模拟正常会话已缓存），再验证每轮路径不触发整档物化。
  await p.read('c')

  await guard.scope('agent/turn-stopping', async () => {
    const rev1 = (await p.readSlice('c', [], ['id', '_storageRevision'])).chat._storageRevision
    // 尾部 splice 追加（模拟 finalizeAppend）
    const appended = await p.patch('c', rev1, [
      { op: 'splice', path: ['messages'], index: 2, deleteCount: 0, items: [
        { role: 'user', text: '第二轮行动', turn: 2 },
        { role: 'assistant', text: '第二轮正文', turn: 2, variables: [{ stat_data: { hp: 12 }, schema: { type: 'object' } }] }
      ] }
    ], { source: 'turn.finalize', returnProjection: ['id', '_storageRevision'] })
    assert.equal(appended._storageRevision, rev1 + 1)

    // 整行 set 替换（模拟占位行回填）
    const replaced = await p.patch('c', appended._storageRevision, [
      { op: 'set', path: ['messages', 3], value: { role: 'assistant', text: '第二轮修订', turn: 2, variables: [{ stat_data: { hp: 15 }, schema: { type: 'object' } }] } }
    ], { source: 'turn.placeholder', returnProjection: ['id', '_storageRevision'] })
    assert.equal(replaced._storageRevision, rev1 + 2)
  })

  // 验证插件后台任务（inPluginTaskOperation 同款）只走头部快路径，不触发整档读取或更新。
  const coordinator = createBackgroundTaskCoordinator({
    timeline,
    store: {
      readChat: p.read, writeChat: p.write, readState: p.readSessionState,
      readSlice: p.readSlice, updateChat: p.update, patchChat: p.patch
    }
  })
  const taskStateReader = createTaskStateReader({
    readSlice: p.readSlice, readState: p.readSessionState,
    headerForSession: async () => undefined, stateForSession: async () => undefined
  })
  await guard.scope('session/event', async () => {
    const taskRun = await coordinator.begin(await taskStateReader.read('c'), 'plugin-task', { queue: true, reuseSnapshot: true })
    const committed = await taskRun.commit({ stateChanged: false, headerFields: [] })
    assert.equal(committed.status, 'committed')
  })

  // 核对最终落盘内容与世界变量快照完全正确。
  const finalChat = await p.read('c')
  assert.equal(finalChat.messages.length, 4)
  assert.equal(finalChat.messages[3].text, '第二轮修订')
  const world = await store.readWorldSnapshot('c')
  assert.equal(world.position, 3)
  assert.equal(world.world.variables.stat_data.hp, 15)
})
